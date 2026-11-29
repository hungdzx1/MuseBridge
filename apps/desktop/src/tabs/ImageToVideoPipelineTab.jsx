import React, { useState, useEffect, useMemo } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  Plus,
  Upload,
  ArrowRight,
  Image as ImageIcon,
  Film,
  Sparkles,
  Play,
  RotateCcw,
  Download,
  Trash2,
  Loader2,
  CheckCircle2,
  Clock,
  AlertTriangle,
  X,
  Check,
  Maximize2,
  RefreshCw,
  Eye,
} from 'lucide-react';
import { api } from '../api.js';

const IMG_EXT_RE = /\.(jpg|jpeg|png|webp|gif|heic|heif|avif)$/i;

function makeDraftRow(filePaths = []) {
  return {
    draftId: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    filePaths: filePaths.slice(0, 10),
    imagePrompt:
      'Tạo ảnh sản phẩm chất lượng studio cao cấp, ánh sáng tự nhiên, giữ nguyên chi tiết sản phẩm tham chiếu.',
    imageCount: 2,
    imageProvider: 'muse', // 'muse' | 'flow'
    aspectRatio: '9:16',
    videoPrompt:
      'Chuyển động camera mượt mà, ánh sáng điện ảnh tự nhiên, giữ nguyên chủ thể sắc nét.',
    videoProvider: 'muse', // 'muse' | 'flow'
    videoDuration: 0, // 0 = Linh hoạt (theo yêu cầu đầu vào)
    submitting: false,
    error: '',
  };
}

function shortFileId(fid = '') {
  return fid.slice(0, 8);
}

function isVideoFile(f) {
  return (
    (f?.content_type || '').startsWith('video/') ||
    /\.(mp4|mov|webm|3gp)$/i.test(f?.filename || '')
  );
}

function isImageFile(f) {
  return (
    (f?.content_type || '').startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|heic|avif)$/i.test(f?.filename || '')
  );
}

export default function ImageToVideoPipelineTab({
  commands = [],
  prompts = [],
  onRefresh,
  onToast,
}) {
  const [drafts, setDrafts] = useState([]);
  const [draggingOver, setDraggingOver] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [runningAllStep1, setRunningAllStep1] = useState(false);
  const [runningAllStep2, setRunningAllStep2] = useState(false);
  const [rawPrompt, setRawPrompt] = useState(() => {
    try {
      const saved = localStorage.getItem('muse_raw_prompt');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const toggleRawPrompt = () => {
    setRawPrompt((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('muse_raw_prompt', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Per-server-task editable overrides (strictly keyed by cmd.id)
  const [step1Edits, setStep1Edits] = useState({}); // { [cmdId]: { imagePrompt, imageCount, imageProvider, aspectRatio } }
  const [step2Edits, setStep2Edits] = useState({}); // { [cmdId]: { selectedIds, videoPrompt, videoProvider, duration, aspectRatio } }

  // Per-image detail & regenerate modal (when clicking an image in Column 2)
  const [detailModal, setDetailModal] = useState(null); // { cmd, file, prompt, provider }

  // Only show 2-stage tasks (image_to_video) in this dedicated pipeline tab
  const pipelineTasks = useMemo(
    () => (commands || []).filter((c) => c.task_kind === 'image_to_video'),
    [commands]
  );

  // Native Tauri drag-and-drop: dropping N images creates N draft rows automatically
  useEffect(() => {
    let unlisten = null;
    try {
      getCurrentWebview()
        .onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            setDraggingOver(true);
          } else if (payload.type === 'leave') {
            setDraggingOver(false);
          } else if (payload.type === 'drop') {
            setDraggingOver(false);
            const imgs = (payload.paths || []).filter((p) => IMG_EXT_RE.test(p));
            if (!imgs.length) return;
            const nextDrafts = imgs.map((p) => makeDraftRow([p]));
            setDrafts((prev) => [...nextDrafts, ...prev]);
            onToast?.(`Đã tạo nhanh ${nextDrafts.length} dòng Task từ ảnh kéo thả!`, 'success');
          }
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // outside tauri
    }
    return () => {
      if (typeof unlisten === 'function') unlisten();
    };
  }, [onToast]);

  // Global progress summary stats
  const summary = useMemo(() => {
    const total = drafts.length + pipelineTasks.length;
    const done = pipelineTasks.filter((c) => c.status === 'done').length;
    const generatingImg = pipelineTasks.filter((c) =>
      ['pending_image', 'generating_image'].includes(c.status)
    ).length;
    const awaiting = pipelineTasks.filter((c) => c.status === 'awaiting_review').length;
    const generatingVid = pipelineTasks.filter((c) =>
      ['pending_video', 'generating_video'].includes(c.status)
    ).length;
    const failed = pipelineTasks.filter((c) => c.status === 'failed').length;
    const pct = total > 0 ? Math.round(((done + awaiting * 0.5) / total) * 100) : 0;
    return { total, done, generatingImg, awaiting, generatingVid, failed, pct };
  }, [drafts.length, pipelineTasks]);

  // --- Draft Row Helpers ---
  const patchDraft = (draftId, partial) => {
    setDrafts((prev) => prev.map((d) => (d.draftId === draftId ? { ...d, ...partial } : d)));
  };

  const handleAddEmptyDraft = () => {
    setDrafts((prev) => [makeDraftRow([]), ...prev]);
  };

  const handlePickMultipleToRows = async () => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = (Array.isArray(selected) ? selected : [selected]).filter((p) =>
        IMG_EXT_RE.test(p)
      );
      if (!list.length) {
        onToast?.('Vui lòng chọn file ảnh (JPG, PNG, WEBP...).', 'warn');
        return;
      }
      const rows = list.map((p) => makeDraftRow([p]));
      setDrafts((prev) => [...rows, ...prev]);
      onToast?.(`Đã thêm ${rows.length} dòng Task mới!`, 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handlePickFilesForDraft = async (draftId) => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = Array.isArray(selected) ? selected : [selected];
      setDrafts((prev) =>
        prev.map((d) => {
          if (d.draftId !== draftId) return d;
          const merged = Array.from(new Set([...d.filePaths, ...list])).slice(0, 10);
          return { ...d, filePaths: merged };
        })
      );
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const submitSingleDraft = async (draft) => {
    if (!draft.imagePrompt.trim()) {
      onToast?.('Hãy nhập Prompt Ảnh ở Cột 1 trước khi bấm Tạo.', 'warn');
      return false;
    }
    patchDraft(draft.draftId, { submitting: true, error: '' });
    try {
      const summaryRes = await api.submitBatch([
        {
          client_id: draft.draftId,
          prompt: draft.imagePrompt.trim(),
          file_paths: draft.filePaths,
          execution_mode: 'muse2api',
          task_kind: 'image_to_video',
          image_provider: draft.imageProvider || 'muse',
          video_provider: draft.videoProvider || 'muse',
          raw_prompt: rawPrompt,
          image_prompt: draft.imagePrompt.trim(),
          video_prompt: draft.videoPrompt.trim() || null,
          image_count: Number(draft.imageCount) || 1,
          aspect_ratio: draft.aspectRatio || '9:16',
          video_duration: Number(draft.videoDuration) > 0 ? Number(draft.videoDuration) : null,
        },
      ]);
      if (summaryRes.succeeded > 0) {
        setDrafts((prev) => prev.filter((d) => d.draftId !== draft.draftId));
        await onRefresh?.();
        return true;
      }
      patchDraft(draft.draftId, { submitting: false, error: 'Gửi Task thất bại' });
      return false;
    } catch (err) {
      patchDraft(draft.draftId, { submitting: false, error: String(err) });
      onToast?.(String(err), 'error');
      return false;
    }
  };

  const handleRunAllDrafts = async () => {
    const valid = drafts.filter((d) => d.imagePrompt.trim());
    if (!valid.length) {
      onToast?.('Không có dòng nháp nào sẵn sàng để chạy Bước 1.', 'warn');
      return;
    }
    setRunningAllStep1(true);
    try {
      const payload = valid.map((d) => ({
        client_id: d.draftId,
        prompt: d.imagePrompt.trim(),
        file_paths: d.filePaths,
        execution_mode: 'muse2api',
        task_kind: 'image_to_video',
        image_provider: d.imageProvider || 'muse',
        video_provider: d.videoProvider || 'muse',
        raw_prompt: rawPrompt,
        image_prompt: d.imagePrompt.trim(),
        video_prompt: d.videoPrompt.trim() || null,
        image_count: Number(d.imageCount) || 1,
        aspect_ratio: d.aspectRatio || '9:16',
        video_duration: Number(d.videoDuration) > 0 ? Number(d.videoDuration) : null,
      }));
      const res = await api.submitBatch(payload);
      if (res.succeeded > 0) {
        const submittedIds = new Set(valid.map((d) => d.draftId));
        setDrafts((prev) => prev.filter((d) => !submittedIds.has(d.draftId)));
        onToast?.(`Đã chạy Bước 1 cho ${res.succeeded}/${res.total} Task!`, 'success');
        await onRefresh?.();
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setRunningAllStep1(false);
    }
  };

  // --- Live Task Step 1 & Step 2 Helpers ---
  const getStep1Edit = (cmd) => {
    const e = step1Edits[cmd.id];
    if (e) return e;
    return {
      imagePrompt: cmd.image_prompt || cmd.text || '',
      imageCount: cmd.image_count || 2,
      imageProvider: cmd.image_provider || 'muse',
      aspectRatio: cmd.aspect_ratio || '9:16',
    };
  };

  const patchStep1Edit = (cmd, partial) => {
    const cur = getStep1Edit(cmd);
    setStep1Edits((prev) => ({ ...prev, [cmd.id]: { ...cur, ...partial } }));
  };

  const getStep2Edit = (cmd) => {
    const e = step2Edits[cmd.id];
    const files = cmd.files || [];
    const stage1 = files.filter((f) => f.stage === 'stage1_image');
    const defaultSel =
      cmd.selected_video_refs?.length > 0
        ? cmd.selected_video_refs.filter((fid) => files.some((f) => f.file_id === fid))
        : stage1.length > 0
          ? [stage1[stage1.length - 1].file_id]
          : [];
    if (e) {
      const validIds = e.selectedIds.filter((fid) => files.some((f) => f.file_id === fid));
      return { ...e, selectedIds: validIds };
    }
    return {
      selectedIds: defaultSel,
      videoPrompt: cmd.video_prompt || cmd.text || '',
      videoProvider: cmd.video_provider || 'muse',
      duration: cmd.video_duration || 0,
      aspectRatio: cmd.aspect_ratio || '9:16',
    };
  };

  const patchStep2Edit = (cmd, partial) => {
    const cur = getStep2Edit(cmd);
    setStep2Edits((prev) => ({ ...prev, [cmd.id]: { ...cur, ...partial } }));
  };

  const toggleSelectImage = (cmd, fileId) => {
    const cur = getStep2Edit(cmd);
    const exists = cur.selectedIds.includes(fileId);
    const next = exists
      ? cur.selectedIds.filter((id) => id !== fileId)
      : [...cur.selectedIds, fileId];
    patchStep2Edit(cmd, { selectedIds: next });
  };

  const handleRegenerateStep1 = async (cmd, override = null) => {
    const s1 = override || getStep1Edit(cmd);
    setBusyTaskId(cmd.id);
    try {
      await api.regenerateTaskImages({
        commandId: cmd.id,
        imagePrompt: (s1.imagePrompt || cmd.image_prompt || cmd.text || '').trim(),
        imageCount: Number(s1.imageCount) || 1,
        aspectRatio: s1.aspectRatio || cmd.aspect_ratio || '9:16',
        imageProvider: s1.imageProvider || cmd.image_provider || 'muse',
        rawPrompt,
      });
      onToast?.(
        `Task #${cmd.id}: Đang tạo thêm ${s1.imageCount} ảnh (${s1.imageProvider === 'flow' ? 'Google Flow' : 'Muse AI'})!`,
        'success'
      );
      setDetailModal(null);
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleApproveStep2 = async (cmd) => {
    const s2 = getStep2Edit(cmd);
    if (!s2.selectedIds.length) {
      onToast?.('Hãy chọn ít nhất 1 ảnh ở Cột 2 trước khi bấm Tạo video!', 'warn');
      return;
    }
    if (!s2.videoPrompt.trim()) {
      onToast?.('Hãy nhập Prompt Video ở Cột 2.', 'warn');
      return;
    }
    setBusyTaskId(cmd.id);
    try {
      await api.approveTaskVideo({
        commandId: cmd.id,
        selectedFileIds: s2.selectedIds,
        videoPrompt: s2.videoPrompt.trim(),
        videoDuration: Number(s2.duration) > 0 ? Number(s2.duration) : 0,
        aspectRatio: s2.aspectRatio || cmd.aspect_ratio || '9:16',
        videoProvider: s2.videoProvider || 'muse',
        rawPrompt,
      });
      onToast?.(
        `Task #${cmd.id}: Đang tạo Video bằng ${s2.videoProvider === 'flow' ? 'Google Flow' : 'Muse AI'} (${s2.selectedIds.length} ảnh)!`,
        'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleRunAllStep2 = async () => {
    const awaiting = pipelineTasks.filter((c) => c.status === 'awaiting_review');
    const items = awaiting
      .map((cmd) => {
        const s2 = getStep2Edit(cmd);
        return {
          command_id: cmd.id,
          selected_file_ids: s2.selectedIds,
          video_prompt: s2.videoPrompt.trim() || cmd.text,
          video_duration: Number(s2.duration) > 0 ? Number(s2.duration) : 0,
          aspect_ratio: s2.aspectRatio || cmd.aspect_ratio || '9:16',
          video_provider: s2.videoProvider || 'muse',
          raw_prompt: rawPrompt,
        };
      })
      .filter((it) => it.selected_file_ids.length > 0);

    if (!items.length) {
      onToast?.('Chưa có Task nào sẵn sàng duyệt tạo Video.', 'warn');
      return;
    }
    setRunningAllStep2(true);
    try {
      const res = await api.batchApproveTaskVideos(items);
      onToast?.(
        `Đã gửi tạo Video hàng loạt cho ${res?.approved_count ?? items.length} Task!`,
        res?.error_count ? 'warn' : 'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setRunningAllStep2(false);
    }
  };

  const handleDownloadFile = async (file) => {
    if (!file?.download_url) return;
    setDownloadingId(file.file_id);
    try {
      const saved = await api.downloadOutput(file.download_url, file.filename);
      onToast?.(`Đã tải về: ${saved.split(/[\\/]/).pop()}`, 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setDownloadingId('');
    }
  };

  const handleDeleteFile = async (cmd, file) => {
    setBusyTaskId(cmd.id);
    try {
      await api.deleteTaskFile(cmd.id, file.file_id);
      setDetailModal(null);
      onToast?.(`Đã xóa ảnh #${shortFileId(file.file_id)} khỏi Task #${cmd.id}`, 'info');
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleDeleteTask = async (cmd) => {
    if (!window.confirm(`Xóa Task #${cmd.id}?`)) return;
    setBusyTaskId(cmd.id);
    try {
      await api.deleteTask(cmd.id);
      onToast?.(`Đã xóa Task #${cmd.id}`, 'info');
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  return (
    <div
      className={`h-full flex flex-col gap-3.5 overflow-hidden transition ${
        draggingOver ? 'ring-2 ring-zinc-950 rounded-2xl bg-zinc-50/70' : ''
      }`}
    >
      {/* Top Header + Batch Actions */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950 flex items-center gap-2">
            Tạo Ảnh → Duyệt → Video
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Mỗi dòng là <strong>1 Task độc lập</strong> theo luồng 3 cột trực quan. Hỗ trợ trộn chéo <strong>Muse AI</strong> &amp; <strong>Google Flow</strong> ở từng bước.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={toggleRawPrompt}
            title="Bật để chỉ gửi nguyên văn prompt bạn nhập lên Muse, tắt toàn bộ câu lệnh tự chèn"
            className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
              rawPrompt
                ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white'
                : 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-700'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {rawPrompt ? 'Chỉ gửi prompt gốc: BẬT' : 'Chỉ gửi prompt gốc: TẮT'}
          </button>
          <button
            type="button"
            onClick={handleAddEmptyDraft}
            className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Thêm Task
          </button>
          <button
            type="button"
            onClick={handlePickMultipleToRows}
            className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Chọn nhiều ảnh → nhiều Task
          </button>
          {drafts.length > 0 && (
            <button
              type="button"
              onClick={handleRunAllDrafts}
              disabled={runningAllStep1}
              className="px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {runningAllStep1 ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Chạy tất cả Bước 1 ({drafts.length})
            </button>
          )}
          {summary.awaiting > 0 && (
            <button
              type="button"
              onClick={handleRunAllStep2}
              disabled={runningAllStep2}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {runningAllStep2 ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              Tạo Video hàng loạt ({summary.awaiting})
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="p-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
            title="Làm mới"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Global Progress Bar */}
      <div className="shrink-0 rounded-2xl border border-zinc-200 bg-[#FAFAFA] px-4 py-2.5 flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2 min-w-[200px] flex-1">
          <span className="text-xs font-bold text-zinc-900 shrink-0">Tiến độ tổng:</span>
          <div className="flex-1 h-2 rounded-full bg-zinc-200 overflow-hidden">
            <div
              className="h-full bg-zinc-950 rounded-full transition-all duration-500"
              style={{ width: `${summary.pct}%` }}
            />
          </div>
          <span className="text-xs font-extrabold text-zinc-950 w-10 text-right">
            {summary.pct}%
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold">
          <span className="text-zinc-600">
            Tổng: <strong className="text-zinc-950">{summary.total}</strong>
          </span>
          <span className="text-sky-700">Đang tạo Ảnh: {summary.generatingImg}</span>
          <span className="text-amber-700">Chờ duyệt: {summary.awaiting}</span>
          <span className="text-indigo-700">Đang tạo Video: {summary.generatingVid}</span>
          <span className="text-emerald-700">Hoàn thành: {summary.done}</span>
          {summary.failed > 0 && <span className="text-rose-600">Lỗi: {summary.failed}</span>}
        </div>
      </div>

      {/* Scrollable Pipeline Rows */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-4 pb-6">
        {drafts.length === 0 && pipelineTasks.length === 0 && (
          <div className="border-2 border-dashed border-zinc-300 rounded-2xl p-12 flex flex-col items-center justify-center text-center gap-3 bg-zinc-50/60">
            <Upload className="w-8 h-8 text-zinc-500" />
            <div className="text-sm font-bold text-zinc-900">
              Kéo thả ảnh tham chiếu vào đây hoặc bấm "+ Thêm Task" để bắt đầu
            </div>
            <div className="text-xs text-zinc-500">
              Mỗi ảnh thả vào sẽ tự động tạo 1 dòng Task 3 cột: <strong>Tải ảnh lên → Duyệt ảnh trả về → Video trả về</strong>.
            </div>
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                onClick={handleAddEmptyDraft}
                className="px-4 py-2 rounded-xl bg-zinc-950 text-white text-xs font-bold cursor-pointer"
              >
                + Thêm Task đầu tiên
              </button>
              <button
                type="button"
                onClick={handlePickMultipleToRows}
                className="px-4 py-2 rounded-xl bg-white border border-zinc-300 text-zinc-900 text-xs font-bold cursor-pointer"
              >
                Chọn nhiều ảnh cùng lúc
              </button>
            </div>
          </div>
        )}

        {/* 1. LOCAL DRAFT ROWS (Ready to click "Tạo" for Step 1) */}
        {drafts.map((draft, idx) => (
          <div
            key={draft.draftId}
            className="rounded-2xl border-2 border-dashed border-zinc-300 bg-white p-4 flex flex-col gap-3"
          >
            {/* Draft Row Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-extrabold text-zinc-950">
                  #Nháp {idx + 1}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700 text-[10px] font-bold">
                  Chưa gửi Bước 1
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrafts((prev) => prev.filter((d) => d.draftId !== draft.draftId))}
                className="p-1.5 rounded-lg hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
                title="Xóa dòng nháp"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 3-Column Pipeline Row */}
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_28px_1fr_28px_1fr] gap-2.5 items-stretch">
              {/* COL 1: Tải ảnh lên */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 overflow-hidden flex flex-col">
                <div className="px-3 py-1.5 bg-zinc-100/80 border-b border-zinc-200 text-[11px] font-bold text-zinc-800 flex items-center justify-between">
                  <span>1. Tải ảnh lên ({draft.filePaths.length})</span>
                  <button
                    type="button"
                    onClick={() => handlePickFilesForDraft(draft.draftId)}
                    className="text-zinc-900 hover:underline cursor-pointer"
                  >
                    + Chọn ảnh
                  </button>
                </div>

                {/* + ảnh Preview Box */}
                <div className="p-2.5 flex-1 min-h-[170px] flex items-center justify-center">
                  {draft.filePaths.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => handlePickFilesForDraft(draft.draftId)}
                      className="w-full h-40 rounded-xl border-2 border-dashed border-zinc-300 hover:border-zinc-900 flex flex-col items-center justify-center gap-1.5 text-zinc-500 hover:text-zinc-900 cursor-pointer transition"
                    >
                      <Plus className="w-6 h-6" />
                      <span className="text-xs font-bold">+ ảnh tham chiếu</span>
                    </button>
                  ) : draft.filePaths.length === 1 ? (
                    <div className="relative w-32 aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900">
                      <img
                        src={api.toAssetUrl(draft.filePaths[0])}
                        alt="ref"
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => patchDraft(draft.draftId, { filePaths: [] })}
                        className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/70 text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5 w-full">
                      {draft.filePaths.map((fp) => (
                        <div
                          key={fp}
                          className="relative aspect-square rounded-lg overflow-hidden border border-zinc-200 bg-zinc-900"
                        >
                          <img
                            src={api.toAssetUrl(fp)}
                            alt="ref"
                            className="w-full h-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              patchDraft(draft.draftId, {
                                filePaths: draft.filePaths.filter((x) => x !== fp),
                              })
                            }
                            className="absolute top-1 right-1 p-0.5 rounded-full bg-black/70 text-white cursor-pointer"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Prompt Ảnh + SL + Model + Tạo */}
                <div className="border-t border-zinc-200 bg-white p-2.5 flex flex-col gap-2">
                  <textarea
                    rows={2}
                    value={draft.imagePrompt}
                    onChange={(e) => patchDraft(draft.draftId, { imagePrompt: e.target.value })}
                    placeholder="Nhập prompt tạo ảnh..."
                    className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs outline-none resize-none"
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      value={draft.imageCount}
                      onChange={(e) =>
                        patchDraft(draft.draftId, { imageCount: Number(e.target.value) })
                      }
                      className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                    >
                      <option value={1}>SL: 1 ảnh</option>
                      <option value={2}>SL: 2 ảnh</option>
                      <option value={3}>SL: 3 ảnh</option>
                      <option value={4}>SL: 4 ảnh</option>
                    </select>
                    <select
                      value={draft.imageProvider}
                      onChange={(e) =>
                        patchDraft(draft.draftId, { imageProvider: e.target.value })
                      }
                      className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                    >
                      <option value="muse">Muse AI</option>
                      <option value="flow">Google Flow</option>
                    </select>
                    <select
                      value={draft.aspectRatio}
                      onChange={(e) => patchDraft(draft.draftId, { aspectRatio: e.target.value })}
                      className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                    >
                      <option value="9:16">9:16</option>
                      <option value="16:9">16:9</option>
                      <option value="1:1">1:1</option>
                      <option value="4:3">4:3</option>
                      <option value="3:4">3:4</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => submitSingleDraft(draft)}
                    disabled={draft.submitting}
                    className="w-full py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {draft.submitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Tạo Ảnh
                  </button>
                </div>
              </div>

              {/* Arrow 1 -> 2 */}
              <div className="hidden lg:flex items-center justify-center text-zinc-300">
                <ArrowRight className="w-5 h-5" />
              </div>

              {/* COL 2: Placeholder */}
              <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/40 flex flex-col items-center justify-center p-4 text-center text-xs text-zinc-400">
                <ImageIcon className="w-6 h-6 mb-1.5 text-zinc-300" />
                <div>2. Kết quả ảnh trả về</div>
                <div className="text-[11px] mt-0.5">Bấm "Tạo Ảnh" ở Cột 1 để bắt đầu</div>
              </div>

              {/* Arrow 2 -> 3 */}
              <div className="hidden lg:flex items-center justify-center text-zinc-300">
                <ArrowRight className="w-5 h-5" />
              </div>

              {/* COL 3: Placeholder */}
              <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/40 flex flex-col items-center justify-center p-4 text-center text-xs text-zinc-400">
                <Film className="w-6 h-6 mb-1.5 text-zinc-300" />
                <div>3. Kết quả video trả về</div>
                <div className="text-[11px] mt-0.5">Chờ duyệt ảnh ở Cột 2</div>
              </div>
            </div>
          </div>
        ))}

        {/* 2. LIVE SERVER PIPELINE TASK ROWS */}
        {pipelineTasks.map((cmd) => {
          const files = cmd.files || [];
          const inputFiles = files.filter((f) => f.stage === 'input' || f.direction === 'input');
          const stage1Images = files.filter(
            (f) => f.stage === 'stage1_image' || (f.direction === 'output' && isImageFile(f))
          );
          const outputVideos = files.filter(
            (f) => f.stage === 'output_video' || (f.direction === 'output' && isVideoFile(f))
          );
          const latestVideo = outputVideos[outputVideos.length - 1] || null;

          const s1 = getStep1Edit(cmd);
          const s2 = getStep2Edit(cmd);

          const isGenImg = ['pending_image', 'generating_image'].includes(cmd.status);
          const isGenVid = ['pending_video', 'generating_video'].includes(cmd.status);
          const isBusy = busyTaskId === cmd.id || isGenImg || isGenVid;

          // Per-row 3-stage progress bar calculation
          const step1Pct = isGenImg
            ? Math.max(10, cmd.progress || 15)
            : stage1Images.length > 0 || ['awaiting_review', 'pending_video', 'generating_video', 'done'].includes(cmd.status)
              ? 100
              : 0;
          const step2Ready = stage1Images.length > 0;
          const step3Pct =
            cmd.status === 'done'
              ? 100
              : isGenVid
                ? Math.max(10, cmd.progress || 15)
                : 0;

          return (
            <div
              key={cmd.id}
              className={`rounded-2xl border bg-white p-4 flex flex-col gap-3 shadow-2xs ${
                cmd.status === 'awaiting_review'
                  ? 'border-amber-300'
                  : cmd.status === 'failed'
                    ? 'border-rose-300'
                    : 'border-zinc-200'
              }`}
            >
              {/* Task Header + Inline 3-Stage Progress Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-extrabold text-zinc-950">
                    #task_{cmd.id}
                  </span>
                  {cmd.status === 'awaiting_review' && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold flex items-center gap-1">
                      <Eye className="w-3 h-3" /> Chờ duyệt ảnh
                    </span>
                  )}
                  {cmd.status === 'done' && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Hoàn thành
                    </span>
                  )}
                  {cmd.status === 'failed' && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> Lỗi ({cmd.failed_stage || 'task'})
                    </span>
                  )}
                </div>

                {/* Per-Task 3-Stage Visual Progress Bar */}
                <div className="flex items-center gap-2 text-[11px] font-semibold flex-1 max-w-md">
                  <div className="flex-1 flex flex-col gap-0.5">
                    <div className="flex justify-between text-[10px] text-zinc-500">
                      <span>B1: Ảnh</span>
                      <span>{step1Pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isGenImg ? 'bg-sky-500' : 'bg-zinc-950'
                        }`}
                        style={{ width: `${step1Pct}%` }}
                      />
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      cmd.status === 'awaiting_review'
                        ? 'bg-amber-400 text-zinc-950'
                        : step2Ready
                          ? 'bg-zinc-900 text-white'
                          : 'bg-zinc-100 text-zinc-400'
                    }`}
                  >
                    B2: Duyệt
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <div className="flex-1 flex flex-col gap-0.5">
                    <div className="flex justify-between text-[10px] text-zinc-500">
                      <span>B3: Video</span>
                      <span>{step3Pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isGenVid ? 'bg-indigo-500' : 'bg-emerald-600'
                        }`}
                        style={{ width: `${step3Pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  {cmd.status === 'failed' && (
                    <button
                      type="button"
                      onClick={() => api.retryTask(cmd.id).then(onRefresh)}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> Thử lại
                    </button>
                  )}
                  {!isGenImg && !isGenVid && (
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(cmd)}
                      className="p-1.5 rounded-lg hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
                      title="Xóa Task này"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {cmd.status === 'failed' && (cmd.error_detail || cmd.result) && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
                  <strong>Chi tiết lỗi: </strong>
                  {cmd.error_detail || cmd.result}
                </div>
              )}

              {/* 3-COLUMN HORIZONTAL PIPELINE (Exact Sketch Match) */}
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_28px_1fr_28px_1fr] gap-2.5 items-stretch">
                {/* ========== COLUMN 1: Tải ảnh lên & Tạo Ảnh ========== */}
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 overflow-hidden flex flex-col">
                  <div className="px-3 py-1.5 bg-zinc-100/80 border-b border-zinc-200 text-[11px] font-bold text-zinc-800 flex items-center justify-between">
                    <span>1. Ảnh tham chiếu ({inputFiles.length})</span>
                    <span className="text-[10px] font-semibold text-zinc-500">
                      {s1.imageProvider === 'flow' ? 'Google Flow' : 'Muse AI'}
                    </span>
                  </div>

                  <div className="p-2.5 flex-1 min-h-[180px] flex items-center justify-center">
                    {inputFiles.length === 0 ? (
                      <div className="text-xs text-zinc-400 text-center">
                        Không có ảnh tham chiếu (Text-to-Image)
                      </div>
                    ) : inputFiles.length === 1 ? (
                      <div className="w-32 aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900">
                        <img
                          src={inputFiles[0].download_url}
                          alt={inputFiles[0].filename}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5 w-full">
                        {inputFiles.map((inp) => (
                          <div
                            key={inp.file_id}
                            className="aspect-square rounded-lg overflow-hidden border border-zinc-200 bg-zinc-900"
                          >
                            <img
                              src={inp.download_url}
                              alt={inp.filename}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-zinc-200 bg-white p-2.5 flex flex-col gap-2">
                    <textarea
                      rows={2}
                      value={s1.imagePrompt}
                      onChange={(e) => patchStep1Edit(cmd, { imagePrompt: e.target.value })}
                      placeholder="Nhập prompt tạo ảnh..."
                      className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs outline-none resize-none"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      <select
                        value={s1.imageCount}
                        onChange={(e) =>
                          patchStep1Edit(cmd, { imageCount: Number(e.target.value) })
                        }
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value={1}>SL: 1 ảnh</option>
                        <option value={2}>SL: 2 ảnh</option>
                        <option value={3}>SL: 3 ảnh</option>
                        <option value={4}>SL: 4 ảnh</option>
                      </select>
                      <select
                        value={s1.imageProvider}
                        onChange={(e) => patchStep1Edit(cmd, { imageProvider: e.target.value })}
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value="muse">Muse AI</option>
                        <option value="flow">Google Flow</option>
                      </select>
                      <select
                        value={s1.aspectRatio}
                        onChange={(e) => patchStep1Edit(cmd, { aspectRatio: e.target.value })}
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value="9:16">9:16</option>
                        <option value="16:9">16:9</option>
                        <option value="1:1">1:1</option>
                        <option value="4:3">4:3</option>
                        <option value="3:4">3:4</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRegenerateStep1(cmd)}
                      disabled={isBusy}
                      className="w-full py-2 rounded-xl bg-white hover:bg-zinc-950 hover:text-white disabled:opacity-40 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                    >
                      {isGenImg ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      {isGenImg ? `Đang tạo Ảnh (${cmd.progress || 10}%)` : 'Tạo thêm / Tạo lại Ảnh'}
                    </button>
                  </div>
                </div>

                {/* Arrow 1 -> 2 */}
                <div className="hidden lg:flex items-center justify-center">
                  <ArrowRight
                    className={`w-5 h-5 ${
                      isGenImg ? 'text-sky-500 animate-pulse' : 'text-zinc-400'
                    }`}
                  />
                </div>

                {/* ========== COLUMN 2: Kết quả ảnh trả về (1 ảnh hoặc nhiều ảnh có ID) & Tạo Video ========== */}
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 overflow-hidden flex flex-col">
                  <div className="px-3 py-1.5 bg-zinc-100/80 border-b border-zinc-200 text-[11px] font-bold text-zinc-800 flex items-center justify-between">
                    <span>2. Kết quả ảnh trả về ({stage1Images.length})</span>
                    <span className="text-[10px] font-semibold text-amber-700">
                      Đã chọn {s2.selectedIds.length} ảnh
                    </span>
                  </div>

                  {/* Single Image vs Multi-Image Grid with per-image ID & click-to-inspect/regen */}
                  <div className="p-2.5 flex-1 min-h-[180px] flex flex-col items-center justify-center gap-2">
                    {isGenImg && stage1Images.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 text-xs text-sky-700 font-semibold">
                        <Loader2 className="w-7 h-7 animate-spin" />
                        <span>Đang tạo ảnh Bước 1 ({cmd.progress || 10}%)...</span>
                      </div>
                    ) : stage1Images.length === 0 ? (
                      <div className="text-xs text-zinc-400">Chưa có ảnh trả về</div>
                    ) : stage1Images.length === 1 ? (
                      (() => {
                        const img = stage1Images[0];
                        const selIdx = s2.selectedIds.indexOf(img.file_id);
                        return (
                          <div className="relative w-32 aspect-[9/16] rounded-xl overflow-hidden border-2 border-zinc-950 bg-zinc-900 group">
                            <img
                              src={img.download_url}
                              alt={img.filename}
                              onClick={() =>
                                setDetailModal({
                                  cmd,
                                  file: img,
                                  prompt: s1.imagePrompt,
                                  provider: s1.imageProvider,
                                })
                              }
                              className="w-full h-full object-cover cursor-pointer"
                            />
                            <button
                              type="button"
                              onClick={() => toggleSelectImage(cmd, img.file_id)}
                              className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                                selIdx >= 0
                                  ? 'bg-zinc-950 text-white'
                                  : 'bg-white/90 text-zinc-700'
                              }`}
                            >
                              {selIdx >= 0 ? '✓ #1' : '+ Chọn'}
                            </button>
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono">
                              ID:{shortFileId(img.file_id)}
                            </span>
                          </div>
                        );
                      })()
                    ) : (
                      <div className="w-full flex flex-col gap-1.5">
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 w-full">
                          {stage1Images.map((img) => {
                            const selIdx = s2.selectedIds.indexOf(img.file_id);
                            const selected = selIdx !== -1;
                            return (
                              <div
                                key={img.file_id}
                                className={`relative rounded-xl overflow-hidden border-2 bg-zinc-900 transition ${
                                  selected ? 'border-zinc-950 shadow-sm' : 'border-zinc-200'
                                }`}
                              >
                                <img
                                  src={img.download_url}
                                  alt={img.filename}
                                  onClick={() =>
                                    setDetailModal({
                                      cmd,
                                      file: img,
                                      prompt: s1.imagePrompt,
                                      provider: s1.imageProvider,
                                    })
                                  }
                                  className="w-full aspect-[4/5] object-cover cursor-pointer"
                                  title="Bấm xem chi tiết & tạo lại riêng ảnh này"
                                />
                                <button
                                  type="button"
                                  onClick={() => toggleSelectImage(cmd, img.file_id)}
                                  className={`absolute top-1 left-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold cursor-pointer ${
                                    selected
                                      ? 'bg-zinc-950 text-white'
                                      : 'bg-white/90 text-zinc-700'
                                  }`}
                                >
                                  {selected ? `#${selIdx + 1}` : '+'}
                                </button>
                                <span className="absolute bottom-1 left-1 px-1 py-0.2 rounded bg-black/75 text-white text-[9px] font-mono">
                                  {shortFileId(img.file_id)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="text-[10px] text-zinc-500 text-center">
                          Bấm vào từng ảnh để xem chi tiết, sửa prompt &amp; tạo lại riêng theo ID
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Prompt Video + Chọn Model + Tạo Video */}
                  <div className="border-t border-zinc-200 bg-white p-2.5 flex flex-col gap-2">
                    <textarea
                      rows={2}
                      value={s2.videoPrompt}
                      onChange={(e) => patchStep2Edit(cmd, { videoPrompt: e.target.value })}
                      placeholder="Nhập prompt tạo video..."
                      className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs outline-none resize-none"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={s2.videoProvider}
                        onChange={(e) => patchStep2Edit(cmd, { videoProvider: e.target.value })}
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value="muse">Model: Muse AI</option>
                        <option value="flow">Model: Google Flow</option>
                      </select>
                      <select
                        value={s2.duration}
                        onChange={(e) =>
                          patchStep2Edit(cmd, { duration: Number(e.target.value) })
                        }
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value={0}>Thời lượng: Linh hoạt</option>
                        <option value={5}>Thời lượng: 5s</option>
                        <option value={6}>Thời lượng: 6s</option>
                        <option value={8}>Thời lượng: 8s</option>
                        <option value={10}>Thời lượng: 10s</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleApproveStep2(cmd)}
                      disabled={isBusy || s2.selectedIds.length === 0}
                      className="w-full py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                    >
                      {isGenVid ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current" />
                      )}
                      {isGenVid
                        ? `Đang tạo Video (${cmd.progress || 15}%)`
                        : `Tạo Video (${s2.selectedIds.length} ảnh)`}
                    </button>
                  </div>
                </div>

                {/* Arrow 2 -> 3 */}
                <div className="hidden lg:flex items-center justify-center">
                  <ArrowRight
                    className={`w-5 h-5 ${
                      isGenVid ? 'text-indigo-500 animate-pulse' : 'text-zinc-400'
                    }`}
                  />
                </div>

                {/* ========== COLUMN 3: Kết quả video trả về ========== */}
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 overflow-hidden flex flex-col">
                  <div className="px-3 py-1.5 bg-zinc-100/80 border-b border-zinc-200 text-[11px] font-bold text-zinc-800 flex items-center justify-between">
                    <span>3. Kết quả video trả về</span>
                    {latestVideo && (
                      <span className="text-[10px] font-semibold text-emerald-700">Sẵn sàng</span>
                    )}
                  </div>

                  <div className="p-2.5 flex-1 min-h-[180px] flex items-center justify-center">
                    {isGenVid ? (
                      <div className="flex flex-col items-center gap-2 text-xs text-indigo-700 font-semibold">
                        <Loader2 className="w-7 h-7 animate-spin" />
                        <span>Đang render Video ({cmd.progress || 15}%)...</span>
                      </div>
                    ) : latestVideo ? (
                      <div className="w-36 aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-black">
                        <video
                          key={latestVideo.file_id}
                          src={latestVideo.download_url}
                          controls
                          preload="metadata"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="text-xs text-zinc-400 text-center">
                        Chờ bấm "Tạo Video" ở Cột 2
                      </div>
                    )}
                  </div>

                  <div className="border-t border-zinc-200 bg-white p-2.5 flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleApproveStep2(cmd)}
                      disabled={isBusy || s2.selectedIds.length === 0}
                      className="w-full py-2 rounded-xl bg-white hover:bg-zinc-100 disabled:opacity-40 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Tạo lại Video
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadFile(latestVideo)}
                      disabled={!latestVideo || downloadingId === latestVideo?.file_id}
                      className="w-full py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {downloadingId === latestVideo?.file_id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      Tải về
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* PER-IMAGE DETAIL & REGENERATE MODAL (Click any image in Column 2) */}
      {detailModal && (
        <div
          onClick={() => setDetailModal(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl bg-white border border-zinc-200 p-5 grid grid-cols-1 md:grid-cols-12 gap-4 shadow-2xl"
          >
            {/* Left: Full Image */}
            <div className="md:col-span-6 flex flex-col gap-2">
              <div className="w-full aspect-[9/16] max-h-[460px] rounded-xl overflow-hidden bg-black border border-zinc-200">
                <img
                  src={detailModal.file.download_url}
                  alt={detailModal.file.filename}
                  className="w-full h-full object-contain"
                />
              </div>
            </div>

            {/* Right: ID, Prompt Edit & Regenerate 1 New Image */}
            <div className="md:col-span-6 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-extrabold text-zinc-950">
                    Chi tiết ảnh · ID: <span className="font-mono">{shortFileId(detailModal.file.file_id)}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Thuộc Task #{detailModal.cmd.id}
                    {detailModal.file.round ? ` · Lượt ${detailModal.file.round}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailModal(null)}
                  className="p-1 text-zinc-400 hover:text-zinc-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-zinc-800">
                  Sửa Prompt để tạo lại 1 ảnh mới (vẫn dùng ảnh tham chiếu gốc ở Cột 1)
                </label>
                <textarea
                  rows={4}
                  value={detailModal.prompt}
                  onChange={(e) =>
                    setDetailModal((prev) => ({ ...prev, prompt: e.target.value }))
                  }
                  className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-xl p-2.5 text-xs outline-none resize-none leading-relaxed"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-xs font-bold text-zinc-800">Chọn Model tạo lại</label>
                <select
                  value={detailModal.provider}
                  onChange={(e) =>
                    setDetailModal((prev) => ({ ...prev, provider: e.target.value }))
                  }
                  className="bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-xs font-bold outline-none cursor-pointer"
                >
                  <option value="muse">Muse AI</option>
                  <option value="flow">Google Flow</option>
                </select>
              </div>

              <div className="mt-auto flex flex-col gap-2 pt-2 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() =>
                    handleRegenerateStep1(detailModal.cmd, {
                      imagePrompt: detailModal.prompt,
                      imageCount: 1,
                      imageProvider: detailModal.provider,
                      aspectRatio: detailModal.cmd.aspect_ratio || '9:16',
                    })
                  }
                  disabled={busyTaskId === detailModal.cmd.id}
                  className="w-full py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Tạo lại 1 ảnh mới cho Task này
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadFile(detailModal.file)}
                    className="py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Tải ảnh này
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteFile(detailModal.cmd, detailModal.file)}
                    className="py-2 rounded-xl bg-white hover:bg-rose-50 border border-zinc-200 hover:border-rose-200 text-rose-600 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Xóa ảnh này
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
