import React, { useState } from 'react';
import {
  RefreshCw,
  Clock,
  Loader2,
  CheckCircle2,
  XCircle,
  Download,
  FolderOpen,
  RotateCcw,
  Search,
  X,
  Trash2,
  Eye,
  Film,
  Image as ImageIcon,
  Sparkles,
  Check,
  Maximize2,
  Play,
  AlertTriangle,
  Paperclip,
} from 'lucide-react';
import { api } from '../api.js';

const STATUS_META = {
  pending: {
    label: 'Chờ Poll',
    badge: 'bg-zinc-100 text-zinc-700 border-zinc-200',
    icon: Clock,
  },
  processing: {
    label: 'Đang xử lý',
    badge: 'bg-zinc-900 text-white border-zinc-900',
    icon: Loader2,
    spin: true,
  },
  pending_image: {
    label: 'Hàng đợi Ảnh (B1)',
    badge: 'bg-sky-50 text-sky-700 border-sky-200',
    icon: Clock,
  },
  generating_image: {
    label: 'Đang tạo Ảnh (B1)',
    badge: 'bg-sky-600 text-white border-sky-600',
    icon: Loader2,
    spin: true,
  },
  awaiting_review: {
    label: 'Chờ duyệt ảnh',
    badge: 'bg-amber-50 text-amber-800 border-amber-300',
    icon: Eye,
  },
  pending_video: {
    label: 'Hàng đợi Video (B2)',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    icon: Clock,
  },
  generating_video: {
    label: 'Đang tạo Video (B2)',
    badge: 'bg-indigo-600 text-white border-indigo-600',
    icon: Loader2,
    spin: true,
  },
  done: {
    label: 'Hoàn thành',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    icon: CheckCircle2,
  },
  failed: {
    label: 'Thất bại',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    icon: XCircle,
  },
};

function isImageFile(f) {
  return (
    (f.content_type || '').startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|heic|avif)$/i.test(f.filename || '')
  );
}

function isVideoFile(f) {
  return (
    (f.content_type || '').startsWith('video/') ||
    /\.(mp4|mov|webm|3gp)$/i.test(f.filename || '')
  );
}

function formatMs(ms) {
  if (!ms || ms <= 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function LiveMonitorTab({
  commands = [],
  counts,
  prompts = [],
  outputDir,
  onRefresh,
  onToast,
}) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [busyTaskId, setBusyTaskId] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState('');

  // Per-task Step 2 review draft state:
  // { [cmdId]: { selectedIds: string[], videoPrompt: string, duration: number, aspectRatio: string } }
  const [reviewDrafts, setReviewDrafts] = useState({});
  // Per-task inline Regenerate Stage 1 editor:
  // { [cmdId]: { open: bool, imagePrompt: string, imageCount: number } }
  const [regenDrafts, setRegenDrafts] = useState({});
  const [batchApproving, setBatchApproving] = useState(false);

  const getReviewDraft = (cmd) => {
    const existing = reviewDrafts[cmd.id];
    const stage1 = (cmd.files || []).filter((f) => f.stage === 'stage1_image');
    const defaultSelected =
      cmd.selected_video_refs?.length > 0
        ? cmd.selected_video_refs.filter((fid) => (cmd.files || []).some((f) => f.file_id === fid))
        : stage1.length > 0
          ? [stage1[stage1.length - 1].file_id]
          : [];
    if (existing) {
      // Keep only file_ids that still exist on this task
      const validIds = existing.selectedIds.filter((fid) =>
        (cmd.files || []).some((f) => f.file_id === fid)
      );
      return { ...existing, selectedIds: validIds };
    }
    return {
      selectedIds: defaultSelected,
      videoPrompt: cmd.video_prompt || cmd.text || '',
      duration: cmd.video_duration || 5,
      aspectRatio: cmd.aspect_ratio || '9:16',
    };
  };

  const patchReviewDraft = (cmd, partial) => {
    const cur = getReviewDraft(cmd);
    setReviewDrafts((prev) => ({
      ...prev,
      [cmd.id]: { ...cur, ...partial },
    }));
  };

  const toggleSelectRefFile = (cmd, fileId) => {
    const cur = getReviewDraft(cmd);
    const exists = cur.selectedIds.includes(fileId);
    const next = exists
      ? cur.selectedIds.filter((id) => id !== fileId)
      : [...cur.selectedIds, fileId];
    patchReviewDraft(cmd, { selectedIds: next });
  };

  const toggleRegenPanel = (cmd) => {
    setRegenDrafts((prev) => {
      const cur = prev[cmd.id];
      if (cur?.open) {
        return { ...prev, [cmd.id]: { ...cur, open: false } };
      }
      return {
        ...prev,
        [cmd.id]: {
          open: true,
          imagePrompt: cur?.imagePrompt ?? cmd.image_prompt ?? cmd.text ?? '',
          imageCount: cur?.imageCount ?? cmd.image_count ?? 2,
          aspectRatio: cur?.aspectRatio ?? cmd.aspect_ratio ?? '9:16',
        },
      };
    });
  };

  const filtered = (commands || []).filter((cmd) => {
    let matchStatus = true;
    if (filter === 'awaiting_review') matchStatus = cmd.status === 'awaiting_review';
    else if (filter === 'pending')
      matchStatus = ['pending', 'pending_image', 'pending_video'].includes(cmd.status);
    else if (filter === 'processing')
      matchStatus = ['processing', 'generating_image', 'generating_video'].includes(cmd.status);
    else if (filter === 'done') matchStatus = cmd.status === 'done';
    else if (filter === 'failed') matchStatus = cmd.status === 'failed';

    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      (cmd.text || '').toLowerCase().includes(q) ||
      (cmd.image_prompt || '').toLowerCase().includes(q) ||
      (cmd.video_prompt || '').toLowerCase().includes(q) ||
      (cmd.id || '').toLowerCase().includes(q) ||
      (cmd.batch_id || '').toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  const awaitingTasks = (commands || []).filter((c) => c.status === 'awaiting_review');

  const handleDownloadFile = async (file) => {
    setDownloadingId(file.file_id);
    try {
      const savedPath = await api.downloadOutput(file.download_url, file.filename);
      onToast?.(`Đã tải về: ${savedPath.split(/[\\/]/).pop()}`, 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setDownloadingId('');
    }
  };

  const handleDownloadAllDone = async () => {
    const outputs = filtered
      .filter((c) => c.status === 'done')
      .flatMap((c) =>
        (c.files || []).filter(
          (f) => f.stage === 'output_video' || (f.direction === 'output' && f.stage !== 'stage1_image')
        )
      );
    const fallbackOutputs = outputs.length
      ? outputs
      : filtered
          .filter((c) => c.status === 'done')
          .flatMap((c) => (c.files || []).filter((f) => f.direction === 'output'));
    if (!fallbackOutputs.length) {
      onToast?.('Không có file kết quả nào trong danh sách hiện tại.', 'warn');
      return;
    }
    let ok = 0;
    for (const f of fallbackOutputs) {
      try {
        await api.downloadOutput(f.download_url, f.filename);
        ok++;
      } catch {
        // continue
      }
    }
    onToast?.(`Đã tải về ${ok}/${fallbackOutputs.length} file kết quả!`, 'success');
  };

  const handleApproveVideo = async (cmd) => {
    const draft = getReviewDraft(cmd);
    if (!draft.selectedIds.length) {
      onToast?.('Hãy chọn ít nhất 1 ảnh thuộc Task này để tạo video!', 'warn');
      return;
    }
    if (!draft.videoPrompt.trim()) {
      onToast?.('Hãy nhập Prompt Video cho bước 2.', 'warn');
      return;
    }
    setBusyTaskId(cmd.id);
    try {
      await api.approveTaskVideo({
        commandId: cmd.id,
        selectedFileIds: draft.selectedIds,
        videoPrompt: draft.videoPrompt.trim(),
        videoDuration: Number(draft.duration) || 5,
        aspectRatio: draft.aspectRatio || cmd.aspect_ratio || '9:16',
      });
      onToast?.(
        `Task #${cmd.id}: Đã duyệt ${draft.selectedIds.length} ảnh & đẩy sang tạo Video!`,
        'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleBatchApproveAll = async () => {
    if (!awaitingTasks.length) {
      onToast?.('Không có Task nào đang chờ duyệt ảnh.', 'warn');
      return;
    }
    const items = awaitingTasks
      .map((cmd) => {
        const draft = getReviewDraft(cmd);
        return {
          command_id: cmd.id,
          selected_file_ids: draft.selectedIds,
          video_prompt: draft.videoPrompt.trim() || cmd.text,
          video_duration: Number(draft.duration) || 5,
          aspect_ratio: draft.aspectRatio || cmd.aspect_ratio || '9:16',
        };
      })
      .filter((it) => it.selected_file_ids.length > 0);

    if (!items.length) {
      onToast?.('Các Task chờ duyệt chưa có ảnh nào được chọn.', 'warn');
      return;
    }

    setBatchApproving(true);
    try {
      const res = await api.batchApproveTaskVideos(items);
      onToast?.(
        `Đã duyệt & chạy Video cho ${res?.approved_count ?? items.length} Task${
          res?.error_count ? ` (${res.error_count} lỗi)` : ''
        }!`,
        res?.error_count ? 'warn' : 'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBatchApproving(false);
    }
  };

  const handleRegenerateImages = async (cmd) => {
    const rd = regenDrafts[cmd.id];
    setBusyTaskId(cmd.id);
    try {
      await api.regenerateTaskImages({
        commandId: cmd.id,
        imagePrompt: (rd?.imagePrompt || cmd.image_prompt || cmd.text || '').trim(),
        imageCount: Number(rd?.imageCount) || cmd.image_count || 2,
        aspectRatio: rd?.aspectRatio || cmd.aspect_ratio || '9:16',
      });
      setRegenDrafts((prev) => ({ ...prev, [cmd.id]: { ...prev[cmd.id], open: false } }));
      onToast?.(
        `Task #${cmd.id}: Đang tạo thêm lượt ảnh mới (vẫn giữ ảnh cũ để bạn so sánh)!`,
        'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleRetryTask = async (cmd) => {
    setBusyTaskId(cmd.id);
    try {
      await api.retryTask(cmd.id);
      onToast?.(`Đã đưa Task #${cmd.id} vào hàng đợi thử lại!`, 'success');
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleDeleteFile = async (cmd, file) => {
    setBusyTaskId(cmd.id);
    try {
      await api.deleteTaskFile(cmd.id, file.file_id);
      onToast?.(`Đã xóa ảnh ${file.filename} khỏi Task #${cmd.id}`, 'info');
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleDeleteTask = async (cmd) => {
    setBusyTaskId(cmd.id);
    try {
      await api.deleteTask(cmd.id);
      onToast?.(`Đã xóa Task #${cmd.id} khỏi lịch sử`, 'info');
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleClearHistory = async (statuses, label) => {
    if (!window.confirm(`Xác nhận ${label}? Thao tác này sẽ xóa các Task tương ứng khỏi lịch sử.`)) {
      return;
    }
    try {
      const res = await api.clearTaskHistory(statuses);
      onToast?.(
        `Đã dọn sạch ${res?.deleted_count ?? 0} Task (${res?.files_removed ?? 0} file)!`,
        'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">
            Kết Quả, Duyệt Ảnh & Lịch Sử
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Duyệt chọn nhiều ảnh theo đúng từng Task để tạo video, tạo lại ảnh giữ ảnh cũ so sánh, và dọn lịch sử bất cứ lúc nào.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {awaitingTasks.length > 0 && (
            <button
              onClick={handleBatchApproveAll}
              disabled={batchApproving}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-xs"
            >
              {batchApproving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              Duyệt & Tạo Video hàng loạt ({awaitingTasks.length})
            </button>
          )}

          <button
            onClick={handleDownloadAllDone}
            className="px-3 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
          >
            <Download className="w-3.5 h-3.5" /> Tải Đã Xong
          </button>

          <button
            onClick={() => handleClearHistory(['done', 'failed'], 'xóa tất cả Task Đã xong & Lỗi')}
            className="px-3 py-2 rounded-xl bg-white hover:bg-rose-50 border border-zinc-200 hover:border-rose-200 text-zinc-700 hover:text-rose-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            title="Xóa các Task đã hoàn thành hoặc lỗi để sạch lịch sử"
          >
            <Trash2 className="w-3.5 h-3.5" /> Dọn Xong/Lỗi
          </button>

          <button
            onClick={() => handleClearHistory(['all'], 'xóa sạch toàn bộ lịch sử (trừ Task đang chạy)')}
            className="px-2.5 py-2 rounded-xl bg-white hover:bg-rose-50 border border-zinc-200 hover:border-rose-200 text-zinc-500 hover:text-rose-700 text-xs font-semibold cursor-pointer transition"
            title="Xóa toàn bộ các Task không còn đang chạy"
          >
            Xóa hết
          </button>

          {outputDir && (
            <button
              onClick={() => api.openLocalPath(outputDir).catch(() => {})}
              className="p-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
              title="Mở thư mục tải về"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={onRefresh}
            className="p-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
            title="Làm mới"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Filter Pills + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: `Tất cả (${commands.length})` },
            {
              id: 'awaiting_review',
              label: `Chờ duyệt ảnh (${counts.awaiting_review || 0})`,
              highlight: (counts.awaiting_review || 0) > 0,
            },
            { id: 'pending', label: `Hàng đợi (${counts.pending || 0})` },
            { id: 'processing', label: `Đang chạy (${counts.processing || 0})` },
            { id: 'done', label: `Hoàn thành (${counts.done || 0})` },
            { id: 'failed', label: `Lỗi (${counts.failed || 0})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                filter === tab.id
                  ? 'bg-zinc-950 text-white border-zinc-950'
                  : tab.highlight
                    ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50 hover:text-zinc-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-64">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm Task ID, prompt..."
            className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl pl-8 pr-3 py-1.5 text-xs text-zinc-900 outline-none"
          />
        </div>
      </div>

      {/* Task Cards List */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-3">
        {filtered.length === 0 ? (
          <div className="border border-dashed border-zinc-200 rounded-2xl p-10 text-center text-xs text-zinc-400">
            Chưa có Task nào phù hợp bộ lọc hiện tại.
          </div>
        ) : (
          filtered.map((cmd) => {
            const meta = STATUS_META[cmd.status] || STATUS_META.pending;
            const StatusIcon = meta.icon;
            const files = cmd.files || [];
            const inputFiles = files.filter((f) => f.stage === 'input' || f.direction === 'input');
            const stage1Images = files.filter((f) => f.stage === 'stage1_image');
            const finalOutputs = files.filter(
              (f) => f.stage === 'output_video' || f.stage === 'output'
            );
            const isRunning = ['processing', 'generating_image', 'generating_video'].includes(
              cmd.status
            );
            const showReviewBox =
              cmd.status === 'awaiting_review' ||
              (cmd.task_kind === 'image_to_video' && stage1Images.length > 0 && !isRunning);
            const draft = getReviewDraft(cmd);
            const rd = regenDrafts[cmd.id];
            const isBusy = busyTaskId === cmd.id;

            return (
              <div
                key={cmd.id}
                className={`rounded-2xl border bg-white p-4 flex flex-col gap-3 transition ${
                  cmd.status === 'awaiting_review'
                    ? 'border-amber-300 shadow-xs'
                    : 'border-zinc-200'
                }`}
              >
                {/* Top Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-zinc-950">#{cmd.id}</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${meta.badge}`}
                    >
                      <StatusIcon className={`w-3 h-3 ${meta.spin ? 'animate-spin' : ''}`} />
                      {meta.label}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-600 text-[10px] font-semibold">
                      {cmd.task_kind === 'image_to_video'
                        ? '2 bước: Ảnh → Video'
                        : cmd.task_kind === 'image_only'
                          ? 'Chỉ Ảnh'
                          : cmd.task_kind === 'video_only'
                            ? 'Video trực tiếp'
                            : 'Agent Poll'}
                    </span>
                    {cmd.aspect_ratio && (
                      <span className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-600 text-[10px] font-medium">
                        {cmd.aspect_ratio}
                      </span>
                    )}
                    {cmd.claimed_by && (
                      <span className="text-[11px] text-zinc-500">Acc: {cmd.claimed_by}</span>
                    )}
                    {(formatMs(cmd.queue_ms) || formatMs(cmd.gen_ms)) && (
                      <span className="text-[11px] text-zinc-400">
                        {formatMs(cmd.queue_ms) ? `Chờ ${formatMs(cmd.queue_ms)}` : ''}
                        {formatMs(cmd.queue_ms) && formatMs(cmd.gen_ms) ? ' · ' : ''}
                        {formatMs(cmd.gen_ms) ? `Sinh ${formatMs(cmd.gen_ms)}` : ''}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {cmd.status === 'failed' && (
                      <button
                        type="button"
                        onClick={() => handleRetryTask(cmd)}
                        disabled={isBusy}
                        className="px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> Thử lại
                      </button>
                    )}
                    {!isRunning && (
                      <button
                        type="button"
                        onClick={() => handleDeleteTask(cmd)}
                        disabled={isBusy}
                        className="p-1.5 rounded-lg hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
                        title="Xóa Task này khỏi lịch sử"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar when generating */}
                {isRunning && (
                  <div className="flex items-center gap-2.5">
                    <div className="flex-1 h-2 rounded-full bg-zinc-100 overflow-hidden">
                      <div
                        className="h-full bg-zinc-950 rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(8, cmd.progress || 10)}%` }}
                      />
                    </div>
                    <span className="text-xs font-bold text-zinc-700 w-10 text-right">
                      {cmd.progress || 10}%
                    </span>
                  </div>
                )}

                {/* Prompt summary */}
                <div className="text-xs text-zinc-700 leading-relaxed bg-zinc-50 border border-zinc-100 rounded-xl px-3 py-2">
                  <span className="font-bold text-zinc-900">
                    {cmd.task_kind === 'video_only' ? 'Prompt Video: ' : 'Prompt Ảnh: '}
                  </span>
                  {cmd.image_prompt || cmd.text}
                </div>

                {/* Error Detail Banner */}
                {cmd.status === 'failed' && (cmd.error_detail || cmd.result) && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <div className="min-w-0 break-words">
                      <strong>Lỗi{cmd.failed_stage ? ` (${cmd.failed_stage})` : ''}: </strong>
                      {cmd.error_detail || cmd.result}
                    </div>
                  </div>
                )}

                {/* STAGE 1 IMAGES + STEP 2 APPROVAL WORKBENCH (STRICTLY SCOPED TO THIS TASK) */}
                {showReviewBox && (
                  <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3.5 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-zinc-950 flex items-center gap-1.5">
                        <ImageIcon className="w-4 h-4 text-amber-700" />
                        Ảnh Bước 1 của Task #{cmd.id} ({stage1Images.length} ảnh — tick chọn 1 hoặc nhiều ảnh để tạo Video)
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleRegenPanel(cmd)}
                        disabled={isBusy}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" /> Tạo lại ảnh (giữ ảnh cũ)
                      </button>
                    </div>

                    {/* Inline Regenerate Stage 1 Editor */}
                    {rd?.open && (
                      <div className="rounded-xl bg-white border border-zinc-300 p-3 flex flex-col gap-2">
                        <div className="text-[11px] font-bold text-zinc-900">
                          Tạo thêm lượt ảnh mới cho Task #{cmd.id} (giữ nguyên file tham chiếu gốc & giữ ảnh cũ để so sánh)
                        </div>
                        <textarea
                          rows={2}
                          value={rd.imagePrompt}
                          onChange={(e) =>
                            setRegenDrafts((prev) => ({
                              ...prev,
                              [cmd.id]: { ...prev[cmd.id], imagePrompt: e.target.value },
                            }))
                          }
                          className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs text-zinc-900 outline-none resize-none"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="text-zinc-500">Số ảnh tạo thêm:</span>
                            {[1, 2, 3, 4].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() =>
                                  setRegenDrafts((prev) => ({
                                    ...prev,
                                    [cmd.id]: { ...prev[cmd.id], imageCount: n },
                                  }))
                                }
                                className={`w-7 h-7 rounded-lg text-xs font-bold border cursor-pointer ${
                                  rd.imageCount === n
                                    ? 'bg-zinc-950 text-white border-zinc-950'
                                    : 'bg-white text-zinc-700 border-zinc-200'
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleRegenPanel(cmd)}
                              className="px-2.5 py-1 rounded-lg text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRegenerateImages(cmd)}
                              disabled={isBusy}
                              className="px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              Chạy tạo thêm ảnh
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Selectable Grid of Stage 1 Images */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                      {stage1Images.map((img) => {
                        const orderIdx = draft.selectedIds.indexOf(img.file_id);
                        const selected = orderIdx !== -1;
                        return (
                          <div
                            key={img.file_id}
                            className={`group relative rounded-xl overflow-hidden border-2 bg-zinc-900 transition ${
                              selected ? 'border-zinc-950 ring-2 ring-zinc-950/20' : 'border-zinc-200'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleSelectRefFile(cmd, img.file_id)}
                              className="w-full aspect-[4/5] block cursor-pointer relative"
                            >
                              <img
                                src={img.download_url}
                                alt={img.filename}
                                className="w-full h-full object-cover"
                              />
                              {/* Selection Order Badge */}
                              <div
                                className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 shadow-sm ${
                                  selected
                                    ? 'bg-zinc-950 text-white'
                                    : 'bg-white/90 text-zinc-700'
                                }`}
                              >
                                {selected ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    {orderIdx === 0 ? '#1 Khung đầu' : `#${orderIdx + 1}`}
                                  </>
                                ) : (
                                  'Chọn'
                                )}
                              </div>
                              {/* Round Label */}
                              {img.round > 0 && (
                                <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-semibold text-white">
                                  Lượt {img.round}
                                </span>
                              )}
                            </button>

                            {/* Quick Hover Buttons: Zoom, Download, Delete */}
                            <div className="absolute top-2 right-2 flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setLightboxUrl(img.download_url)}
                                className="p-1 rounded-lg bg-black/65 hover:bg-black text-white cursor-pointer"
                                title="Xem ảnh gốc phóng to"
                              >
                                <Maximize2 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadFile(img)}
                                className="p-1 rounded-lg bg-black/65 hover:bg-black text-white cursor-pointer"
                                title="Tải ảnh này"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteFile(cmd, img)}
                                disabled={isBusy}
                                className="p-1 rounded-lg bg-rose-600/85 hover:bg-rose-600 text-white cursor-pointer"
                                title="Xóa ảnh này khỏi Task"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Optional: Include Original Input Reference Files from THIS Task */}
                    {inputFiles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-semibold text-zinc-600 flex items-center gap-1">
                          <Paperclip className="w-3 h-3" /> File gốc của Task (tick để đính kèm thêm vào Video):
                        </span>
                        {inputFiles.map((inp) => {
                          const orderIdx = draft.selectedIds.indexOf(inp.file_id);
                          const selected = orderIdx !== -1;
                          return (
                            <button
                              key={inp.file_id}
                              type="button"
                              onClick={() => toggleSelectRefFile(cmd, inp.file_id)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition ${
                                selected
                                  ? 'bg-zinc-950 text-white border-zinc-950'
                                  : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
                              }`}
                            >
                              {selected && <span>#{orderIdx + 1}</span>}
                              <span className="max-w-[140px] truncate">{inp.filename}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Video Prompt + Params + Approve Button */}
                    <div className="rounded-xl bg-white border border-zinc-200 p-3 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                          <Film className="w-3.5 h-3.5" /> Prompt Tạo Video (Bước 2)
                        </label>
                        {prompts.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {prompts.slice(0, 4).map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => patchReviewDraft(cmd, { videoPrompt: p.content })}
                                className="px-2 py-0.5 rounded bg-zinc-100 hover:bg-zinc-200 text-[10px] font-medium text-zinc-700 cursor-pointer max-w-[120px] truncate"
                                title={p.content}
                              >
                                {p.title}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <textarea
                        rows={2}
                        value={draft.videoPrompt}
                        onChange={(e) => patchReviewDraft(cmd, { videoPrompt: e.target.value })}
                        placeholder="Nhập mô tả chuyển động, góc máy, hiệu ứng cho video..."
                        className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2.5 text-xs text-zinc-900 outline-none resize-none"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <select
                            value={draft.duration}
                            onChange={(e) =>
                              patchReviewDraft(cmd, { duration: Number(e.target.value) })
                            }
                            className="bg-white border border-zinc-200 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
                          >
                            <option value={5}>5 giây</option>
                            <option value={6}>6 giây</option>
                            <option value={8}>8 giây</option>
                            <option value={10}>10 giây</option>
                          </select>
                          <select
                            value={draft.aspectRatio}
                            onChange={(e) =>
                              patchReviewDraft(cmd, { aspectRatio: e.target.value })
                            }
                            className="bg-white border border-zinc-200 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
                          >
                            <option value="9:16">9:16</option>
                            <option value="16:9">16:9</option>
                            <option value="1:1">1:1</option>
                            <option value="4:3">4:3</option>
                            <option value="3:4">3:4</option>
                          </select>
                          <span className="text-[11px] text-zinc-500">
                            Đã chọn <strong>{draft.selectedIds.length}</strong> tham chiếu
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleApproveVideo(cmd)}
                          disabled={isBusy || draft.selectedIds.length === 0}
                          className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                          Duyệt & Tạo Video ({draft.selectedIds.length} ảnh)
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Stage 1 Images Display for image_only completed tasks */}
                {!showReviewBox && stage1Images.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {stage1Images.map((img) => (
                      <div
                        key={img.file_id}
                        className="relative rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900"
                      >
                        <img
                          src={img.download_url}
                          alt={img.filename}
                          onClick={() => setLightboxUrl(img.download_url)}
                          className="w-full aspect-[4/5] object-cover cursor-pointer"
                        />
                        <div className="absolute top-2 right-2 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDownloadFile(img)}
                            className="p-1.5 rounded-lg bg-black/70 text-white cursor-pointer"
                            title="Tải ảnh"
                          >
                            <Download className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteFile(cmd, img)}
                            className="p-1.5 rounded-lg bg-rose-600/85 text-white cursor-pointer"
                            title="Xóa ảnh"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Final Output Videos / Files */}
                {finalOutputs.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <div className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Kết quả cuối cùng ({finalOutputs.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {finalOutputs.map((out) => (
                        <div
                          key={out.file_id}
                          className="rounded-xl border border-zinc-200 overflow-hidden bg-zinc-950 flex flex-col"
                        >
                          {isVideoFile(out) ? (
                            <video
                              src={out.download_url}
                              controls
                              preload="metadata"
                              className="w-full max-h-72 object-contain bg-black"
                            />
                          ) : isImageFile(out) ? (
                            <img
                              src={out.download_url}
                              alt={out.filename}
                              onClick={() => setLightboxUrl(out.download_url)}
                              className="w-full max-h-72 object-contain bg-black cursor-pointer"
                            />
                          ) : null}
                          <div className="bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-medium text-zinc-700">
                              {out.filename}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDownloadFile(out)}
                              disabled={downloadingId === out.file_id}
                              className="px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              {downloadingId === out.file_id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Download className="w-3 h-3" />
                              )}
                              Tải về
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Full-Resolution Image Lightbox Modal */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl('')}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl('')}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Full resolution preview"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full rounded-xl shadow-2xl object-contain cursor-default"
          />
        </div>
      )}
    </div>
  );
}
