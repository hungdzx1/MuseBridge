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
  AlertTriangle,
  X,
  RefreshCw,
  Video,
  Music,
  FileText,
} from 'lucide-react';
import { api } from '../api.js';

const ALL_MEDIA_RE =
  /\.(jpg|jpeg|png|webp|gif|heic|heif|avif|mp4|mov|webm|3gp|mkv|mp3|wav|m4a|ogg|flac|aac|opus|pdf|doc|docx)$/i;

function classifyKind(name = '') {
  const lower = name.toLowerCase();
  if (/\.(mp4|mov|webm|3gp|mkv)$/.test(lower)) return 'video';
  if (/\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(lower)) return 'audio';
  if (/\.(pdf|doc|docx)$/.test(lower)) return 'doc';
  return 'image';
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

function shortId(s = '') {
  return s.slice(0, 8);
}

function makeDraft(mode, filePaths = []) {
  return {
    draftId: `draft_${mode}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    filePaths: filePaths.slice(0, 10),
    prompt:
      mode === 'image'
        ? 'Tạo ảnh sản phẩm chất lượng studio cao cấp, ánh sáng tự nhiên, bố cục đẹp, giữ nguyên chi tiết tham chiếu.'
        : 'Chuyển động camera mượt mà, ánh sáng điện ảnh tự nhiên, giữ nguyên chủ thể sắc nét.',
    provider: 'muse', // 'muse' | 'flow'
    imageCount: 1,
    videoDuration: 0, // 0 = Linh hoạt (theo yêu cầu đầu vào)
    aspectRatio: '9:16',
    submitting: false,
    error: '',
  };
}

function LocalVideoThumb({ filePath, name }) {
  const [thumbPath, setThumbPath] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setThumbPath(null);
    setFailed(false);
    api
      .prepareLocalVideoThumb(filePath)
      .then((jpg) => {
        if (alive && jpg) setThumbPath(jpg);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [filePath]);

  return (
    <div className="relative w-full h-full bg-zinc-900 flex items-center justify-center overflow-hidden">
      {thumbPath ? (
        <img
          src={api.toAssetUrl(thumbPath)}
          alt={name}
          className="w-full h-full object-cover"
        />
      ) : failed ? (
        <div className="flex flex-col items-center justify-center text-zinc-300 gap-1 p-2 text-center">
          <Film className="w-6 h-6 text-zinc-400" />
          <span className="text-[10px] truncate w-full">{name}</span>
        </div>
      ) : (
        <Loader2 className="w-5 h-5 text-zinc-400 animate-spin" />
      )}
      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-bold flex items-center gap-0.5">
        <Play className="w-2.5 h-2.5 fill-current" /> VIDEO
      </span>
    </div>
  );
}

export default function SingleStagePipelineTab({
  mode = 'video', // 'image' | 'video'
  commands = [],
  prompts = [],
  onRefresh,
  onToast,
}) {
  const isImageMode = mode === 'image';
  const targetTaskKind = isImageMode ? 'image_only' : 'video_only';

  const [drafts, setDrafts] = useState([]);
  const [draggingOver, setDraggingOver] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [runningAll, setRunningAll] = useState(false);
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

  // Per-live-task editable overrides: { [cmdId]: { prompt, provider, imageCount, duration, aspectRatio } }
  const [edits, setEdits] = useState({});
  // Per-image detail & regenerate modal (for image mode)
  const [detailModal, setDetailModal] = useState(null);

  const serverTasks = useMemo(() => {
    return (commands || []).filter((c) => {
      if (isImageMode) return c.task_kind === 'image_only';
      return c.task_kind === 'video_only' || c.task_kind === 'legacy_poll';
    });
  }, [commands, isImageMode]);

  // Native drag & drop: dropping N files creates N Task rows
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
            const valid = (payload.paths || []).filter((p) => ALL_MEDIA_RE.test(p));
            if (!valid.length) return;
            const rows = valid.map((p) => makeDraft(mode, [p]));
            setDrafts((prev) => [...rows, ...prev]);
            onToast?.(`Đã tạo nhanh ${rows.length} dòng Task từ file kéo thả!`, 'success');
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
  }, [mode, onToast]);

  // Global progress summary
  const summary = useMemo(() => {
    const total = drafts.length + serverTasks.length;
    const done = serverTasks.filter((c) => c.status === 'done').length;
    const running = serverTasks.filter((c) =>
      ['pending', 'processing', 'pending_image', 'generating_image', 'pending_video', 'generating_video'].includes(
        c.status
      )
    ).length;
    const failed = serverTasks.filter((c) => c.status === 'failed').length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, running, failed, pct };
  }, [drafts.length, serverTasks]);

  const patchDraft = (draftId, partial) => {
    setDrafts((prev) => prev.map((d) => (d.draftId === draftId ? { ...d, ...partial } : d)));
  };

  const handleAddEmpty = () => {
    setDrafts((prev) => [makeDraft(mode, []), ...prev]);
  };

  const handlePickMultipleToRows = async () => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = Array.isArray(selected) ? selected : [selected];
      if (!list.length) return;
      const rows = list.map((p) => makeDraft(mode, [p]));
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

  const buildSubmitItem = (draft) => ({
    client_id: draft.draftId,
    prompt: draft.prompt.trim(),
    file_paths: draft.filePaths,
    execution_mode: 'muse2api',
    task_kind: targetTaskKind,
    image_provider: isImageMode ? draft.provider : 'muse',
    video_provider: !isImageMode ? draft.provider : 'muse',
    raw_prompt: rawPrompt,
    image_prompt: isImageMode ? draft.prompt.trim() : null,
    video_prompt: !isImageMode ? draft.prompt.trim() : null,
    image_count: isImageMode ? Number(draft.imageCount) || 1 : 1,
    aspect_ratio: draft.aspectRatio || '9:16',
    video_duration: !isImageMode && Number(draft.videoDuration) > 0 ? Number(draft.videoDuration) : null,
  });

  const submitSingleDraft = async (draft) => {
    if (!draft.prompt.trim()) {
      onToast?.('Hãy nhập Prompt trước khi bấm Tạo.', 'warn');
      return;
    }
    patchDraft(draft.draftId, { submitting: true, error: '' });
    try {
      const res = await api.submitBatch([buildSubmitItem(draft)]);
      if (res.succeeded > 0) {
        setDrafts((prev) => prev.filter((d) => d.draftId !== draft.draftId));
        await onRefresh?.();
      } else {
        patchDraft(draft.draftId, { submitting: false, error: 'Gửi Task thất bại' });
      }
    } catch (err) {
      patchDraft(draft.draftId, { submitting: false, error: String(err) });
      onToast?.(String(err), 'error');
    }
  };

  const handleRunAllDrafts = async () => {
    const valid = drafts.filter((d) => d.prompt.trim());
    if (!valid.length) {
      onToast?.('Chưa có dòng nháp nào sẵn sàng.', 'warn');
      return;
    }
    setRunningAll(true);
    try {
      const res = await api.submitBatch(valid.map(buildSubmitItem));
      if (res.succeeded > 0) {
        const ids = new Set(valid.map((d) => d.draftId));
        setDrafts((prev) => prev.filter((d) => !ids.has(d.draftId)));
        onToast?.(`Đã gửi chạy ${res.succeeded}/${res.total} Task!`, 'success');
        await onRefresh?.();
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setRunningAll(false);
    }
  };

  const getEdit = (cmd) => {
    const e = edits[cmd.id];
    if (e) return e;
    return {
      prompt: isImageMode
        ? cmd.image_prompt || cmd.text || ''
        : cmd.video_prompt || cmd.text || '',
      provider: isImageMode ? cmd.image_provider || 'muse' : cmd.video_provider || 'muse',
      imageCount: cmd.image_count || 1,
      duration: cmd.video_duration || 0,
      aspectRatio: cmd.aspect_ratio || '9:16',
    };
  };

  const patchEdit = (cmd, partial) => {
    const cur = getEdit(cmd);
    setEdits((prev) => ({ ...prev, [cmd.id]: { ...cur, ...partial } }));
  };

  const handleRegenerateTask = async (cmd, override = null) => {
    const ed = override || getEdit(cmd);
    setBusyTaskId(cmd.id);
    try {
      if (isImageMode) {
        await api.regenerateTaskImages({
          commandId: cmd.id,
          imagePrompt: (ed.prompt || cmd.image_prompt || cmd.text || '').trim(),
          imageCount: Number(ed.imageCount) || 1,
          aspectRatio: ed.aspectRatio || cmd.aspect_ratio || '9:16',
          imageProvider: ed.provider || cmd.image_provider || 'muse',
          rawPrompt,
        });
        setDetailModal(null);
        onToast?.(`Task #${cmd.id}: Đang tạo lại ảnh (giữ ảnh cũ để so sánh)!`, 'success');
      } else {
        const inputIds = (cmd.files || [])
          .filter((f) => f.stage === 'input' || f.direction === 'input')
          .map((f) => f.file_id);
        if (inputIds.length > 0) {
          await api.approveTaskVideo({
            commandId: cmd.id,
            selectedFileIds: inputIds,
            videoPrompt: (ed.prompt || cmd.video_prompt || cmd.text || '').trim(),
            videoDuration: Number(ed.duration) > 0 ? Number(ed.duration) : 0,
            aspectRatio: ed.aspectRatio || cmd.aspect_ratio || '9:16',
            videoProvider: ed.provider || cmd.video_provider || 'muse',
            rawPrompt,
          });
          onToast?.(`Task #${cmd.id}: Đang tạo lại Video!`, 'success');
        } else if (cmd.status === 'failed') {
          await api.retryTask(cmd.id);
          onToast?.(`Task #${cmd.id}: Đang thử lại Video!`, 'success');
        } else {
          // Text-only video regenerate -> create fresh command with updated prompt/provider
          await api.submitBatch([
            {
              client_id: `regen_vid_${Date.now()}`,
              prompt: (ed.prompt || cmd.video_prompt || cmd.text || '').trim(),
              file_paths: [],
              execution_mode: 'muse2api',
              task_kind: 'video_only',
              video_provider: ed.provider || 'muse',
              raw_prompt: rawPrompt,
              video_prompt: (ed.prompt || cmd.video_prompt || cmd.text || '').trim(),
              aspect_ratio: ed.aspectRatio || '9:16',
              video_duration: Number(ed.duration) > 0 ? Number(ed.duration) : null,
            },
          ]);
          onToast?.(`Đã tạo lượt Video mới từ Task #${cmd.id}!`, 'success');
        }
      }
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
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

  const handleDownloadAllOutputs = async (files) => {
    if (!files?.length) return;
    let ok = 0;
    for (const f of files) {
      try {
        await api.downloadOutput(f.download_url, f.filename);
        ok++;
      } catch {
        // continue
      }
    }
    onToast?.(`Đã tải về ${ok}/${files.length} file!`, 'success');
  };

  const handleDeleteFile = async (cmd, file) => {
    setBusyTaskId(cmd.id);
    try {
      await api.deleteTaskFile(cmd.id, file.file_id);
      setDetailModal(null);
      onToast?.(`Đã xóa ${file.filename}`, 'info');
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

  const renderLocalFileThumb = (fp) => {
    const name = fp.split(/[\\/]/).pop() || fp;
    const kind = classifyKind(name);
    if (kind === 'video') {
      return <LocalVideoThumb filePath={fp} name={name} />;
    }
    if (kind === 'image') {
      return <img src={api.toAssetUrl(fp)} alt={name} className="w-full h-full object-cover" />;
    }
    if (kind === 'audio') {
      return (
        <div className="w-full h-full flex flex-col items-center justify-center text-zinc-300 gap-1 p-1">
          <Music className="w-5 h-5" />
          <span className="text-[9px] truncate w-full text-center">{name}</span>
        </div>
      );
    }
    return (
      <div className="w-full h-full flex flex-col items-center justify-center text-zinc-300 gap-1 p-1">
        <FileText className="w-5 h-5" />
        <span className="text-[9px] truncate w-full text-center">{name}</span>
      </div>
    );
  };

  return (
    <div
      className={`h-full flex flex-col gap-3.5 overflow-hidden transition ${
        draggingOver ? 'ring-2 ring-zinc-950 rounded-2xl bg-zinc-50/70' : ''
      }`}
    >
      {/* Header + Actions */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950 flex items-center gap-2">
            {isImageMode ? 'Tạo Ảnh (2 Ô Trực Quan)' : 'Tạo Video (2 Ô Trực Quan)'}
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Mỗi dòng là <strong>1 Task độc lập</strong> gồm 2 ô: <strong>Tải file lên (ảnh, video...) → Kết quả {isImageMode ? 'Ảnh' : 'Video'} trả về</strong>. Hỗ trợ <strong>Muse AI</strong> &amp; <strong>Google Flow</strong>.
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
            onClick={handleAddEmpty}
            className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Thêm Task
          </button>
          <button
            type="button"
            onClick={handlePickMultipleToRows}
            className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Chọn nhiều file → nhiều Task
          </button>
          {drafts.length > 0 && (
            <button
              type="button"
              onClick={handleRunAllDrafts}
              disabled={runningAll}
              className="px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {runningAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              Chạy tất cả ({drafts.length})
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
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
          <span className="text-zinc-600">
            Tổng: <strong className="text-zinc-950">{summary.total}</strong>
          </span>
          <span className="text-sky-700">Đang chạy: {summary.running}</span>
          <span className="text-emerald-700">Hoàn thành: {summary.done}</span>
          {summary.failed > 0 && <span className="text-rose-600">Lỗi: {summary.failed}</span>}
        </div>
      </div>

      {/* Scrollable 2-Column Task Rows */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-4 pb-6">
        {drafts.length === 0 && serverTasks.length === 0 && (
          <div className="border-2 border-dashed border-zinc-300 rounded-2xl p-12 flex flex-col items-center justify-center text-center gap-3 bg-zinc-50/60">
            <Upload className="w-8 h-8 text-zinc-500" />
            <div className="text-sm font-bold text-zinc-900">
              Kéo thả ảnh / video vào đây hoặc bấm "+ Thêm Task" để bắt đầu
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleAddEmpty}
                className="px-4 py-2 rounded-xl bg-zinc-950 text-white text-xs font-bold cursor-pointer"
              >
                + Thêm Task đầu tiên
              </button>
              <button
                type="button"
                onClick={handlePickMultipleToRows}
                className="px-4 py-2 rounded-xl bg-white border border-zinc-300 text-zinc-900 text-xs font-bold cursor-pointer"
              >
                Chọn nhiều file cùng lúc
              </button>
            </div>
          </div>
        )}

        {/* 1. LOCAL DRAFT ROWS */}
        {drafts.map((draft, idx) => (
          <div
            key={draft.draftId}
            className="rounded-2xl border-2 border-dashed border-zinc-300 bg-white p-4 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-extrabold text-zinc-950">
                  #Nháp {idx + 1}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700 text-[10px] font-bold">
                  Sẵn sàng gửi
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrafts((prev) => prev.filter((d) => d.draftId !== draft.draftId))}
                className="p-1.5 rounded-lg hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[1fr_44px_1fr] gap-3 items-stretch">
              {/* BOX 1: + tải file lên (ảnh, video) + prompt + model + tạo */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 overflow-hidden flex flex-col">
                <div className="px-3 py-1.5 bg-zinc-100/80 border-b border-zinc-200 text-[11px] font-bold text-zinc-800 flex items-center justify-between">
                  <span>+ Tải file lên ({draft.filePaths.length})</span>
                  <button
                    type="button"
                    onClick={() => handlePickFilesForDraft(draft.draftId)}
                    className="text-zinc-900 hover:underline cursor-pointer"
                  >
                    + Chọn file
                  </button>
                </div>

                <div className="p-3 flex-1 min-h-[180px] flex items-center justify-center">
                  {draft.filePaths.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => handlePickFilesForDraft(draft.draftId)}
                      className="w-full h-44 rounded-xl border-2 border-dashed border-zinc-300 hover:border-zinc-900 flex flex-col items-center justify-center gap-1.5 text-zinc-500 hover:text-zinc-900 cursor-pointer transition"
                    >
                      <Plus className="w-6 h-6" />
                      <span className="text-xs font-bold">+ Tải file lên (ảnh, video...)</span>
                    </button>
                  ) : draft.filePaths.length === 1 ? (
                    <div className="relative w-36 aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900">
                      {renderLocalFileThumb(draft.filePaths[0])}
                      <button
                        type="button"
                        onClick={() => patchDraft(draft.draftId, { filePaths: [] })}
                        className="absolute top-1.5 right-1.5 p-1 rounded-full bg-black/70 text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2 w-full">
                      {draft.filePaths.map((fp) => (
                        <div
                          key={fp}
                          className="relative aspect-square rounded-lg overflow-hidden border border-zinc-200 bg-zinc-900"
                        >
                          {renderLocalFileThumb(fp)}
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

                <div className="border-t border-zinc-200 bg-white p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-zinc-700">Prompt</span>
                    {prompts.length > 0 && (
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const found = prompts.find((p) => p.id === e.target.value);
                          if (found) patchDraft(draft.draftId, { prompt: found.content });
                          e.target.value = '';
                        }}
                        className="text-[10px] bg-zinc-50 border border-zinc-200 rounded px-1.5 py-0.5 text-zinc-700 outline-none cursor-pointer max-w-[140px]"
                      >
                        <option value="" disabled>
                          + Nạp mẫu prompt
                        </option>
                        {prompts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <textarea
                    rows={2}
                    value={draft.prompt}
                    onChange={(e) => patchDraft(draft.draftId, { prompt: e.target.value })}
                    placeholder={`Nhập prompt tạo ${isImageMode ? 'ảnh' : 'video'}...`}
                    className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs outline-none resize-none"
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      value={draft.provider}
                      onChange={(e) => patchDraft(draft.draftId, { provider: e.target.value })}
                      className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                    >
                      <option value="muse">Model: Muse AI</option>
                      <option value="flow">Model: Google Flow</option>
                    </select>
                    {isImageMode ? (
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
                    ) : (
                      <select
                        value={draft.videoDuration}
                        onChange={(e) =>
                          patchDraft(draft.draftId, { videoDuration: Number(e.target.value) })
                        }
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value={0}>Linh hoạt</option>
                        <option value={5}>5 giây</option>
                        <option value={6}>6 giây</option>
                        <option value={8}>8 giây</option>
                        <option value={10}>10 giây</option>
                      </select>
                    )}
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
                    ) : isImageMode ? (
                      <Sparkles className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                    Tạo {isImageMode ? 'Ảnh' : 'Video'}
                  </button>
                </div>
              </div>

              {/* Arrow -> */}
              <div className="hidden lg:flex items-center justify-center text-zinc-300">
                <ArrowRight className="w-6 h-6" />
              </div>

              {/* BOX 2: Placeholder Output */}
              <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/40 flex flex-col items-center justify-center p-6 text-center text-xs text-zinc-400">
                {isImageMode ? (
                  <ImageIcon className="w-7 h-7 mb-2 text-zinc-300" />
                ) : (
                  <Film className="w-7 h-7 mb-2 text-zinc-300" />
                )}
                <div className="font-semibold text-zinc-500">
                  Kết quả {isImageMode ? 'Ảnh' : 'Video'} trả về
                </div>
                <div className="text-[11px] mt-0.5">Bấm "Tạo" ở ô bên trái để chạy Task này</div>
              </div>
            </div>
          </div>
        ))}

        {/* 2. LIVE SERVER TASK ROWS */}
        {serverTasks.map((cmd) => {
          const files = cmd.files || [];
          const inputFiles = files.filter((f) => f.stage === 'input' || f.direction === 'input');
          const outputFiles = files.filter((f) => {
            if (isImageMode) {
              return f.stage === 'stage1_image' || (f.direction === 'output' && isImageFile(f));
            }
            return f.stage === 'output_video' || (f.direction === 'output' && isVideoFile(f));
          });
          const latestOut = outputFiles[outputFiles.length - 1] || null;

          const ed = getEdit(cmd);
          const isRunning = [
            'pending',
            'processing',
            'pending_image',
            'generating_image',
            'pending_video',
            'generating_video',
          ].includes(cmd.status);
          const isBusy = busyTaskId === cmd.id || isRunning;
          const pct = cmd.status === 'done' ? 100 : isRunning ? Math.max(10, cmd.progress || 15) : 0;

          return (
            <div
              key={cmd.id}
              className={`rounded-2xl border bg-white p-4 flex flex-col gap-3 shadow-2xs ${
                cmd.status === 'failed' ? 'border-rose-300' : 'border-zinc-200'
              }`}
            >
              {/* Task Header + Live Progress Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-extrabold text-zinc-950">
                    #task_{cmd.id}
                  </span>
                  {cmd.status === 'done' && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Hoàn thành
                    </span>
                  )}
                  {isRunning && (
                    <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" /> Đang tạo ({pct}%)
                    </span>
                  )}
                  {cmd.status === 'failed' && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> Thất bại
                    </span>
                  )}
                </div>

                {/* Inline Row Progress Bar */}
                <div className="flex items-center gap-2 flex-1 max-w-sm">
                  <div className="flex-1 h-1.5 rounded-full bg-zinc-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        cmd.status === 'done'
                          ? 'bg-emerald-600'
                          : cmd.status === 'failed'
                            ? 'bg-rose-500'
                            : 'bg-zinc-950'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-bold text-zinc-600 w-9 text-right">{pct}%</span>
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
                  {!isRunning && (
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(cmd)}
                      className="p-1.5 rounded-lg hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
                      title="Xóa Task"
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

              {/* 2-COLUMN HORIZONTAL PIPELINE (Exact Sketch Match) */}
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_44px_1fr] gap-3 items-stretch">
                {/* BOX 1: Input files + Prompt + Model + Tạo */}
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 overflow-hidden flex flex-col">
                  <div className="px-3 py-1.5 bg-zinc-100/80 border-b border-zinc-200 text-[11px] font-bold text-zinc-800 flex items-center justify-between">
                    <span>1. File đầu vào ({inputFiles.length})</span>
                    <span className="text-[10px] font-semibold text-zinc-500">
                      {ed.provider === 'flow' ? 'Google Flow' : 'Muse AI'}
                    </span>
                  </div>

                  <div className="p-3 flex-1 min-h-[180px] flex items-center justify-center">
                    {inputFiles.length === 0 ? (
                      <div className="text-xs text-zinc-400">Không có file đính kèm (Chỉ Prompt)</div>
                    ) : inputFiles.length === 1 ? (
                      <div className="w-36 aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900">
                        {isVideoFile(inputFiles[0]) ? (
                          <video
                            key={inputFiles[0].file_id}
                            src={
                              inputFiles[0].download_url?.includes('/_storage/local/download/')
                                ? `${inputFiles[0].download_url}?preview=1`
                                : inputFiles[0].download_url
                            }
                            controls
                            muted
                            preload="metadata"
                            className="w-full h-full object-contain bg-black"
                          />
                        ) : (
                          <img
                            src={inputFiles[0].download_url}
                            alt={inputFiles[0].filename}
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2 w-full">
                        {inputFiles.map((inp) => (
                          <div
                            key={inp.file_id}
                            className="aspect-square rounded-lg overflow-hidden border border-zinc-200 bg-zinc-900"
                          >
                            {isVideoFile(inp) ? (
                              <video
                                key={inp.file_id}
                                src={
                                  inp.download_url?.includes('/_storage/local/download/')
                                    ? `${inp.download_url}?preview=1`
                                    : inp.download_url
                                }
                                muted
                                preload="metadata"
                                className="w-full h-full object-contain bg-black"
                              />
                            ) : (
                              <img
                                src={inp.download_url}
                                alt={inp.filename}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-zinc-200 bg-white p-3 flex flex-col gap-2">
                    <textarea
                      rows={2}
                      value={ed.prompt}
                      onChange={(e) => patchEdit(cmd, { prompt: e.target.value })}
                      className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs outline-none resize-none"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      <select
                        value={ed.provider}
                        onChange={(e) => patchEdit(cmd, { provider: e.target.value })}
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value="muse">Model: Muse AI</option>
                        <option value="flow">Model: Google Flow</option>
                      </select>
                      {isImageMode ? (
                        <select
                          value={ed.imageCount}
                          onChange={(e) =>
                            patchEdit(cmd, { imageCount: Number(e.target.value) })
                          }
                          className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                        >
                          <option value={1}>SL: 1 ảnh</option>
                          <option value={2}>SL: 2 ảnh</option>
                          <option value={3}>SL: 3 ảnh</option>
                          <option value={4}>SL: 4 ảnh</option>
                        </select>
                      ) : (
                        <select
                          value={ed.duration}
                          onChange={(e) => patchEdit(cmd, { duration: Number(e.target.value) })}
                          className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                        >
                          <option value={0}>Linh hoạt</option>
                          <option value={5}>5 giây</option>
                          <option value={6}>6 giây</option>
                          <option value={8}>8 giây</option>
                          <option value={10}>10 giây</option>
                        </select>
                      )}
                      <select
                        value={ed.aspectRatio}
                        onChange={(e) => patchEdit(cmd, { aspectRatio: e.target.value })}
                        className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer"
                      >
                        <option value="9:16">9:16</option>
                        <option value="16:9">16:9</option>
                        <option value="1:1">1:1</option>
                        <option value="4:3">4:3</option>
                        <option value="3:4">3:4</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Arrow -> */}
                <div className="hidden lg:flex items-center justify-center">
                  <ArrowRight
                    className={`w-6 h-6 ${
                      isRunning ? 'text-sky-500 animate-pulse' : 'text-zinc-400'
                    }`}
                  />
                </div>

                {/* BOX 2: Output Image(s) or Video + Tạo lại + Tải về */}
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 overflow-hidden flex flex-col">
                  <div className="px-3 py-1.5 bg-zinc-100/80 border-b border-zinc-200 text-[11px] font-bold text-zinc-800 flex items-center justify-between">
                    <span>
                      2. Kết quả {isImageMode ? `Ảnh (${outputFiles.length})` : 'Video'} trả về
                    </span>
                    {latestOut && (
                      <span className="text-[10px] font-semibold text-emerald-700">Sẵn sàng</span>
                    )}
                  </div>

                  <div className="p-3 flex-1 min-h-[180px] flex items-center justify-center">
                    {isRunning && outputFiles.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 text-xs text-sky-700 font-semibold">
                        <Loader2 className="w-7 h-7 animate-spin" />
                        <span>
                          Đang tạo {isImageMode ? 'Ảnh' : 'Video'} ({pct}%)...
                        </span>
                      </div>
                    ) : outputFiles.length === 0 ? (
                      <div className="text-xs text-zinc-400">Chưa có kết quả</div>
                    ) : isImageMode ? (
                      outputFiles.length === 1 ? (
                        <div className="relative w-36 aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900">
                          <img
                            src={outputFiles[0].download_url}
                            alt={outputFiles[0].filename}
                            onClick={() =>
                              setDetailModal({
                                cmd,
                                file: outputFiles[0],
                                prompt: ed.prompt,
                                provider: ed.provider,
                              })
                            }
                            className="w-full h-full object-cover cursor-pointer"
                          />
                          <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono">
                            ID:{shortId(outputFiles[0].file_id)}
                          </span>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 w-full">
                          {outputFiles.map((img) => (
                            <div
                              key={img.file_id}
                              className="relative rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900"
                            >
                              <img
                                src={img.download_url}
                                alt={img.filename}
                                onClick={() =>
                                  setDetailModal({
                                    cmd,
                                    file: img,
                                    prompt: ed.prompt,
                                    provider: ed.provider,
                                  })
                                }
                                className="w-full aspect-[4/5] object-cover cursor-pointer"
                              />
                              <span className="absolute bottom-1 left-1 px-1 rounded bg-black/75 text-white text-[9px] font-mono">
                                {shortId(img.file_id)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )
                    ) : (
                      <div className="w-40 aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-black">
                        <video
                          key={latestOut.file_id}
                          src={latestOut.download_url}
                          controls
                          preload="metadata"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}
                  </div>

                  {/* Bottom stacked buttons: Tạo lại + Tải về */}
                  <div className="border-t border-zinc-200 bg-white p-3 flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleRegenerateTask(cmd)}
                      disabled={isBusy}
                      className="w-full py-2 rounded-xl bg-white hover:bg-zinc-100 disabled:opacity-40 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      Tạo lại
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        isImageMode && outputFiles.length > 1
                          ? handleDownloadAllOutputs(outputFiles)
                          : handleDownloadFile(latestOut)
                      }
                      disabled={!latestOut || downloadingId === latestOut?.file_id}
                      className="w-full py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {downloadingId === latestOut?.file_id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {isImageMode && outputFiles.length > 1
                        ? `Tải về tất cả (${outputFiles.length} ảnh)`
                        : 'Tải về'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Per-Image Detail & Regenerate Modal (Image mode) */}
      {detailModal && (
        <div
          onClick={() => setDetailModal(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl bg-white border border-zinc-200 p-5 grid grid-cols-1 md:grid-cols-12 gap-4 shadow-2xl"
          >
            <div className="md:col-span-6">
              <div className="w-full aspect-[9/16] max-h-[460px] rounded-xl overflow-hidden bg-black border border-zinc-200">
                <img
                  src={detailModal.file.download_url}
                  alt={detailModal.file.filename}
                  className="w-full h-full object-contain"
                />
              </div>
            </div>
            <div className="md:col-span-6 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-extrabold text-zinc-950">
                    Chi tiết ảnh · ID:{' '}
                    <span className="font-mono">{shortId(detailModal.file.file_id)}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500">Task #{detailModal.cmd.id}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailModal(null)}
                  className="p-1 text-zinc-400 hover:text-zinc-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <textarea
                rows={4}
                value={detailModal.prompt}
                onChange={(e) =>
                  setDetailModal((prev) => ({ ...prev, prompt: e.target.value }))
                }
                className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-xl p-2.5 text-xs outline-none resize-none"
              />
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
              <div className="mt-auto flex flex-col gap-2 pt-2 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() =>
                    handleRegenerateTask(detailModal.cmd, {
                      prompt: detailModal.prompt,
                      imageCount: 1,
                      provider: detailModal.provider,
                      aspectRatio: detailModal.cmd.aspect_ratio || '9:16',
                    })
                  }
                  disabled={busyTaskId === detailModal.cmd.id}
                  className="w-full py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Tạo lại 1 ảnh mới
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadFile(detailModal.file)}
                    className="py-2 rounded-xl bg-white border border-zinc-200 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Tải ảnh này
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteFile(detailModal.cmd, detailModal.file)}
                    className="py-2 rounded-xl bg-white border border-zinc-200 text-rose-600 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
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
