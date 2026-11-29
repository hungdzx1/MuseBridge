import React, { useState, useMemo } from 'react';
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
    label: 'Chờ tạo Ảnh',
    badge: 'bg-sky-50 text-sky-700 border-sky-200',
    icon: Clock,
  },
  generating_image: {
    label: 'Đang tạo Ảnh',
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
    label: 'Chờ tạo Video',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    icon: Clock,
  },
  generating_video: {
    label: 'Đang tạo Video',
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

function formatMs(ms) {
  if (!ms || ms <= 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function LiveMonitorTab({
  commands = [],
  prompts = [],
  outputDir,
  onRefresh,
  onToast,
}) {
  // Separate histories for each function: Lịch sử Ảnh vs Lịch sử Video
  const [historyTab, setHistoryTab] = useState('images'); // 'images' | 'videos'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'awaiting_review' | 'running' | 'done' | 'failed'
  const [search, setSearch] = useState('');

  // Currently inspected card key (`${cmdId}::${fileId || 'placeholder'}`)
  const [inspectedKey, setInspectedKey] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [busyTaskId, setBusyTaskId] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState('');
  const [batchApproving, setBatchApproving] = useState(false);

  // Per-task editable drafts (strictly keyed by cmd.id):
  // reviewDrafts[cmdId] = { selectedIds: string[], videoPrompt, duration, aspectRatio }
  const [reviewDrafts, setReviewDrafts] = useState({});
  // regenDrafts[cmdId] = { imagePrompt, imageCount, aspectRatio }
  const [regenDrafts, setRegenDrafts] = useState({});

  // Build flat 9:16 card items for each separate history tab
  const { imageCards, videoCards } = useMemo(() => {
    const imgs = [];
    const vids = [];

    for (const cmd of commands || []) {
      const files = cmd.files || [];
      const stage1Images = files.filter(
        (f) =>
          f.stage === 'stage1_image' ||
          (f.direction === 'output' && f.stage === 'output' && isImageFile(f))
      );
      const outputVideos = files.filter(
        (f) =>
          f.stage === 'output_video' ||
          (f.direction === 'output' && f.stage === 'output' && isVideoFile(f))
      );

      // Populate Lịch sử Ảnh
      if (stage1Images.length > 0) {
        for (const f of stage1Images) {
          imgs.push({
            key: `${cmd.id}::${f.file_id}`,
            cmd,
            file: f,
            kind: 'image',
            prompt: cmd.image_prompt || cmd.text || '',
          });
        }
      } else if (
        cmd.task_kind === 'image_to_video' ||
        cmd.task_kind === 'image_only' ||
        cmd.status === 'pending_image' ||
        cmd.status === 'generating_image' ||
        (cmd.status === 'failed' && cmd.failed_stage === 'image')
      ) {
        imgs.push({
          key: `${cmd.id}::placeholder_img`,
          cmd,
          file: null,
          kind: 'image',
          prompt: cmd.image_prompt || cmd.text || '',
        });
      }

      // Populate Lịch sử Video
      if (outputVideos.length > 0) {
        for (const f of outputVideos) {
          vids.push({
            key: `${cmd.id}::${f.file_id}`,
            cmd,
            file: f,
            kind: 'video',
            prompt: cmd.video_prompt || cmd.text || '',
          });
        }
      } else if (
        cmd.task_kind === 'video_only' ||
        cmd.task_kind === 'legacy_poll' ||
        cmd.status === 'pending_video' ||
        cmd.status === 'generating_video' ||
        cmd.status === 'pending' ||
        cmd.status === 'processing' ||
        (cmd.status === 'failed' && cmd.failed_stage === 'video')
      ) {
        vids.push({
          key: `${cmd.id}::placeholder_vid`,
          cmd,
          file: null,
          kind: 'video',
          prompt: cmd.video_prompt || cmd.text || '',
        });
      }
    }

    return { imageCards: imgs, videoCards: vids };
  }, [commands]);

  const rawList = historyTab === 'videos' ? videoCards : imageCards;

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rawList.filter(({ cmd, prompt }) => {
      let okStatus = true;
      if (statusFilter === 'awaiting_review') okStatus = cmd.status === 'awaiting_review';
      else if (statusFilter === 'running') {
        okStatus = [
          'pending',
          'processing',
          'pending_image',
          'generating_image',
          'pending_video',
          'generating_video',
        ].includes(cmd.status);
      } else if (statusFilter === 'done') okStatus = cmd.status === 'done';
      else if (statusFilter === 'failed') okStatus = cmd.status === 'failed';

      const okSearch =
        !q ||
        (prompt || '').toLowerCase().includes(q) ||
        (cmd.id || '').toLowerCase().includes(q) ||
        (cmd.batch_id || '').toLowerCase().includes(q);
      return okStatus && okSearch;
    });
  }, [rawList, statusFilter, search]);

  const activeCard =
    filteredCards.find((c) => c.key === inspectedKey) || filteredCards[0] || null;
  const activeCmd = activeCard?.cmd || null;

  const awaitingTasks = useMemo(
    () => (commands || []).filter((c) => c.status === 'awaiting_review'),
    [commands]
  );

  // --- Draft helpers (strictly isolated per Task cmd.id) ---
  const getReviewDraft = (cmd) => {
    const existing = reviewDrafts[cmd.id];
    const files = cmd.files || [];
    const stage1 = files.filter((f) => f.stage === 'stage1_image');
    const defaultSelected =
      cmd.selected_video_refs?.length > 0
        ? cmd.selected_video_refs.filter((fid) => files.some((f) => f.file_id === fid))
        : stage1.length > 0
          ? [stage1[stage1.length - 1].file_id]
          : [];
    if (existing) {
      const validIds = existing.selectedIds.filter((fid) => files.some((f) => f.file_id === fid));
      return { ...existing, selectedIds: validIds };
    }
    return {
      selectedIds: defaultSelected,
      videoPrompt: cmd.video_prompt || cmd.text || '',
      duration: cmd.video_duration || 0,
      aspectRatio: cmd.aspect_ratio || '9:16',
      videoProvider: cmd.video_provider || 'muse',
      rawPrompt: Boolean(cmd.raw_prompt),
    };
  };

  const patchReviewDraft = (cmd, partial) => {
    const cur = getReviewDraft(cmd);
    setReviewDrafts((prev) => ({ ...prev, [cmd.id]: { ...cur, ...partial } }));
  };

  const toggleSelectRefFile = (cmd, fileId) => {
    const cur = getReviewDraft(cmd);
    const exists = cur.selectedIds.includes(fileId);
    const next = exists
      ? cur.selectedIds.filter((id) => id !== fileId)
      : [...cur.selectedIds, fileId];
    patchReviewDraft(cmd, { selectedIds: next });
  };

  const getRegenDraft = (cmd) => {
    const existing = regenDrafts[cmd.id];
    if (existing) return existing;
    return {
      imagePrompt: cmd.image_prompt || cmd.text || '',
      imageCount: cmd.image_count || 2,
      aspectRatio: cmd.aspect_ratio || '9:16',
      imageProvider: cmd.image_provider || 'muse',
    };
  };

  const patchRegenDraft = (cmd, partial) => {
    const cur = getRegenDraft(cmd);
    setRegenDrafts((prev) => ({ ...prev, [cmd.id]: { ...cur, ...partial } }));
  };

  // --- Actions ---
  const handleDownloadFile = async (file) => {
    if (!file?.download_url) return;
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

  const handleDownloadAllVisible = async () => {
    const files = filteredCards.map((c) => c.file).filter((f) => f && f.download_url);
    if (!files.length) {
      onToast?.('Không có file nào trong danh sách hiện tại để tải.', 'warn');
      return;
    }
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

  const handleRegenerateImages = async (cmd, customDraft = null) => {
    const rd = customDraft || getRegenDraft(cmd);
    setBusyTaskId(cmd.id);
    try {
      await api.regenerateTaskImages({
        commandId: cmd.id,
        imagePrompt: (rd.imagePrompt || cmd.image_prompt || cmd.text || '').trim(),
        imageCount: Number(rd.imageCount) || cmd.image_count || 2,
        aspectRatio: rd.aspectRatio || cmd.aspect_ratio || '9:16',
        imageProvider: rd.imageProvider || cmd.image_provider || 'muse',
      });
      onToast?.(
        `Task #${cmd.id}: Đang tạo thêm lượt ảnh mới (giữ nguyên ảnh cũ để so sánh)!`,
        'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleApproveVideo = async (cmd) => {
    const draft = getReviewDraft(cmd);
    if (!draft.selectedIds.length) {
      onToast?.('Hãy tick chọn ít nhất 1 ảnh thuộc Task này để tạo video!', 'warn');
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
        videoDuration: Number(draft.duration) > 0 ? Number(draft.duration) : 0,
        aspectRatio: draft.aspectRatio || cmd.aspect_ratio || '9:16',
        videoProvider: draft.videoProvider || cmd.video_provider || 'muse',
        rawPrompt: Boolean(draft.rawPrompt),
      });
      onToast?.(
        `Task #${cmd.id}: Đã duyệt ${draft.selectedIds.length} ảnh & bắt đầu tạo Video (${(draft.videoProvider || cmd.video_provider || 'muse').toUpperCase()})!`,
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
    if (!awaitingTasks.length) return;
    const items = awaitingTasks
      .map((cmd) => {
        const draft = getReviewDraft(cmd);
        return {
          command_id: cmd.id,
          selected_file_ids: draft.selectedIds,
          video_prompt: draft.videoPrompt.trim() || cmd.text,
          video_duration: Number(draft.duration) > 0 ? Number(draft.duration) : 0,
          aspect_ratio: draft.aspectRatio || cmd.aspect_ratio || '9:16',
          video_provider: draft.videoProvider || cmd.video_provider || 'muse',
          raw_prompt: Boolean(draft.rawPrompt),
        };
      })
      .filter((it) => it.selected_file_ids.length > 0);

    if (!items.length) {
      onToast?.('Chưa có ảnh nào được chọn cho các Task đang chờ duyệt.', 'warn');
      return;
    }
    setBatchApproving(true);
    try {
      const res = await api.batchApproveTaskVideos(items);
      onToast?.(
        `Đã duyệt & tạo Video hàng loạt cho ${res?.approved_count ?? items.length} Task!`,
        res?.error_count ? 'warn' : 'success'
      );
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBatchApproving(false);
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
      onToast?.(`Đã xóa ${file.filename} khỏi Task #${cmd.id}`, 'info');
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyTaskId('');
    }
  };

  const handleDeleteTask = async (cmd) => {
    if (!window.confirm(`Xóa toàn bộ Task #${cmd.id} khỏi lịch sử?`)) return;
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

  const handleClearHistory = async (statuses, label) => {
    if (!window.confirm(`Xác nhận ${label}?`)) return;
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

  // Active Inspector derived data
  const activeStage1Images = activeCmd
    ? (activeCmd.files || []).filter(
        (f) =>
          f.stage === 'stage1_image' ||
          (f.direction === 'output' && f.stage === 'output' && isImageFile(f))
      )
    : [];
  const activeInputFiles = activeCmd
    ? (activeCmd.files || []).filter((f) => f.stage === 'input' || f.direction === 'input')
    : [];
  const activeReviewDraft = activeCmd ? getReviewDraft(activeCmd) : null;
  const activeRegenDraft = activeCmd ? getRegenDraft(activeCmd) : null;
  const activeIsRunning = activeCmd
    ? ['processing', 'generating_image', 'generating_video'].includes(activeCmd.status)
    : false;

  return (
    <div className="h-full flex flex-col gap-3.5 overflow-hidden">
      {/* Top Bar: Separate History Tabs (Lịch sử Ảnh | Lịch sử Video) + Actions */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented History Switch */}
          <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-xl border border-zinc-200">
            <button
              type="button"
              onClick={() => setHistoryTab('images')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                historyTab === 'images'
                  ? 'bg-zinc-950 text-white shadow-2xs'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Lịch sử Ảnh ({imageCards.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab('videos')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                historyTab === 'videos'
                  ? 'bg-zinc-950 text-white shadow-2xs'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              Lịch sử Video ({videoCards.length})
            </button>
          </div>

          {/* Compact Status Filter Pills */}
          <div className="flex items-center gap-1">
            {[
              { id: 'all', label: 'Tất cả' },
              ...(historyTab === 'images'
                ? [
                    {
                      id: 'awaiting_review',
                      label: `Chờ duyệt (${awaitingTasks.length})`,
                      amber: awaitingTasks.length > 0,
                    },
                  ]
                : []),
              { id: 'running', label: 'Đang chạy' },
              { id: 'done', label: 'Xong' },
              { id: 'failed', label: 'Lỗi' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${
                  statusFilter === f.id
                    ? 'bg-zinc-950 text-white border-zinc-950'
                    : f.amber
                      ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative w-44">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm #task, prompt..."
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl pl-8 pr-2.5 py-1.5 text-xs outline-none"
            />
          </div>

          {awaitingTasks.length > 0 && historyTab === 'images' && (
            <button
              type="button"
              onClick={handleBatchApproveAll}
              disabled={batchApproving}
              className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition"
            >
              {batchApproving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              Tạo Video hàng loạt ({awaitingTasks.length})
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadAllVisible}
            className="px-2.5 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            title="Tải tất cả file trong tab hiện tại"
          >
            <Download className="w-3.5 h-3.5" /> Tải
          </button>

          <button
            type="button"
            onClick={() => handleClearHistory(['done', 'failed'], 'dọn tất cả Task Đã xong & Lỗi')}
            className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 border border-zinc-200 hover:border-rose-200 text-zinc-700 hover:text-rose-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
            title="Dọn sạch các Task đã xong hoặc lỗi"
          >
            <Trash2 className="w-3.5 h-3.5" /> Dọn lịch sử
          </button>

          {outputDir && (
            <button
              type="button"
              onClick={() => api.openLocalPath(outputDir).catch(() => {})}
              className="p-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
              title="Mở thư mục lưu file"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            className="p-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
            title="Làm mới"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split Workspace (UI 3): Left 9:16 Grid + Right Sticky Inspector */}
      <div className="flex-1 min-h-0 flex gap-4 overflow-hidden">
        {/* LEFT: Compact 9:16 Card Grid */}
        <div className="flex-1 min-w-0 overflow-y-auto pr-1">
          {filteredCards.length === 0 ? (
            <div className="h-full min-h-[260px] border border-dashed border-zinc-200 rounded-2xl flex flex-col items-center justify-center text-center p-8 text-xs text-zinc-400">
              <div className="mb-1.5 text-zinc-500 font-semibold">
                {historyTab === 'images'
                  ? 'Chưa có ảnh nào trong Lịch sử Ảnh'
                  : 'Chưa có video nào trong Lịch sử Video'}
              </div>
              <div>Tạo Task mới ở tab Tạo Hàng Loạt để bắt đầu.</div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 pb-4">
              {filteredCards.map((card) => {
                const { cmd, file, prompt, kind } = card;
                const isSelectedCard = activeCard?.key === card.key;
                const meta = STATUS_META[cmd.status] || STATUS_META.pending;
                const isRunning = ['processing', 'generating_image', 'generating_video'].includes(
                  cmd.status
                );
                const draft = getReviewDraft(cmd);
                const selIdx = file ? draft.selectedIds.indexOf(file.file_id) : -1;

                return (
                  <div
                    key={card.key}
                    onClick={() => setInspectedKey(card.key)}
                    className={`group rounded-2xl border-2 bg-white overflow-hidden flex flex-col cursor-pointer transition ${
                      isSelectedCard
                        ? 'border-zinc-950 shadow-md'
                        : 'border-zinc-200 hover:border-zinc-400'
                    }`}
                  >
                    {/* 9:16 Media Box */}
                    <div className="relative aspect-[9/16] w-full bg-zinc-950 overflow-hidden flex items-center justify-center">
                      {file ? (
                        kind === 'video' ? (
                          <video
                            src={file.download_url}
                            muted
                            preload="metadata"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <img
                            src={file.download_url}
                            alt={file.filename}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        )
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-2 px-3 text-center">
                          {isRunning ? (
                            <>
                              <Loader2 className="w-6 h-6 text-white animate-spin" />
                              <span className="text-xs font-bold text-white">
                                {cmd.progress || 10}%
                              </span>
                            </>
                          ) : cmd.status === 'failed' ? (
                            <>
                              <AlertTriangle className="w-6 h-6 text-rose-400" />
                              <span className="text-[11px] font-semibold text-rose-300 line-clamp-2">
                                {cmd.error_detail || 'Thất bại'}
                              </span>
                            </>
                          ) : (
                            <>
                              <Clock className="w-6 h-6 text-zinc-400" />
                              <span className="text-[11px] font-semibold text-zinc-300">
                                {meta.label}
                              </span>
                            </>
                          )}
                        </div>
                      )}

                      {/* Top-left: Aspect ratio badge */}
                      <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-bold">
                        {cmd.aspect_ratio || '9:16'}
                      </span>

                      {/* Top-right: Selection order badge for multi-image video OR video duration */}
                      {kind === 'image' && file ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectRefFile(cmd, file.file_id);
                          }}
                          className={`absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer transition ${
                            selIdx >= 0
                              ? 'bg-zinc-950 text-white ring-1 ring-white/40'
                              : 'bg-black/60 text-white/90 opacity-0 group-hover:opacity-100 hover:bg-black'
                          }`}
                          title="Chọn / bỏ chọn ảnh này để tạo Video cho đúng Task"
                        >
                          {selIdx >= 0 ? `#${selIdx + 1}` : '+ Chọn'}
                        </button>
                      ) : kind === 'video' && cmd.video_duration ? (
                        <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-bold">
                          {cmd.video_duration}s
                        </span>
                      ) : null}

                      {/* Bottom-left: Round / Status pill */}
                      {file?.round > 0 ? (
                        <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] font-semibold">
                          Lượt {file.round}
                        </span>
                      ) : cmd.status === 'awaiting_review' ? (
                        <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-amber-400 text-zinc-950 text-[10px] font-bold">
                          Chờ duyệt
                        </span>
                      ) : null}

                      {/* Play overlay indicator for Video cards */}
                      {kind === 'video' && file && (
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <div className="w-10 h-10 rounded-full bg-black/55 text-white flex items-center justify-center">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Collapsed 1-Line Prompt Strip */}
                    <div className="px-2.5 py-1.5 border-t border-zinc-100 bg-white">
                      <div
                        className="text-[11px] text-zinc-800 truncate font-medium"
                        title={prompt}
                      >
                        {prompt || '(Không có prompt)'}
                      </div>
                    </div>

                    {/* Compact Bottom Action Row (#id + ↻ Regenerate) */}
                    <div className="px-2 py-1.5 border-t border-zinc-100 bg-zinc-50/70 flex items-center justify-between gap-1">
                      <span className="font-mono text-[10px] font-semibold text-zinc-500 truncate">
                        #{cmd.id}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (cmd.status === 'failed') {
                              handleRetryTask(cmd);
                            } else if (kind === 'image') {
                              handleRegenerateImages(cmd);
                            } else {
                              setInspectedKey(card.key);
                            }
                          }}
                          disabled={busyTaskId === cmd.id || isRunning}
                          className="px-2 py-0.5 rounded-md bg-white hover:bg-zinc-950 hover:text-white border border-zinc-200 text-zinc-700 text-[11px] font-bold cursor-pointer transition disabled:opacity-40"
                          title={
                            cmd.status === 'failed'
                              ? 'Thử lại Task này'
                              : kind === 'image'
                                ? 'Tạo lại ảnh (giữ ảnh cũ)'
                                : 'Mở chi tiết để tạo lại video'
                          }
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                        {file && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteFile(cmd, file);
                            }}
                            disabled={busyTaskId === cmd.id}
                            className="p-1 rounded-md hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
                            title="Xóa file này"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT: Sticky Studio Inspector Panel (~32%) */}
        <aside className="w-84 xl:w-96 shrink-0 rounded-2xl border border-zinc-200 bg-[#FAFAFA] flex flex-col overflow-hidden">
          {!activeCmd ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-zinc-400">
              Chọn một thẻ bên trái để xem Prompt đầy đủ, so sánh các lượt tạo, tạo lại hoặc duyệt tạo Video.
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-3.5">
              {/* Inspector Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-zinc-950 flex items-center gap-1.5">
                    <span>Chi tiết Task</span>
                    <span className="font-mono">#{activeCmd.id}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                    {(() => {
                      const m = STATUS_META[activeCmd.status] || STATUS_META.pending;
                      const Icon = m.icon;
                      return (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${m.badge}`}
                        >
                          <Icon className={`w-3 h-3 ${m.spin ? 'animate-spin' : ''}`} />
                          {m.label}
                        </span>
                      );
                    })()}
                    {(formatMs(activeCmd.queue_ms) || formatMs(activeCmd.gen_ms)) && (
                      <span className="text-[10px] text-zinc-500">
                        {formatMs(activeCmd.gen_ms) ? `Sinh ${formatMs(activeCmd.gen_ms)}` : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {activeCard?.file && (
                    <>
                      {activeCard.kind === 'image' && (
                        <button
                          type="button"
                          onClick={() => setLightboxUrl(activeCard.file.download_url)}
                          className="p-1.5 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
                          title="Phóng to ảnh gốc"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(activeCard.file)}
                        disabled={downloadingId === activeCard.file.file_id}
                        className="p-1.5 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
                        title="Tải file này"
                      >
                        {downloadingId === activeCard.file.file_id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </>
                  )}
                  {!activeIsRunning && (
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(activeCmd)}
                      disabled={busyTaskId === activeCmd.id}
                      className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-zinc-200 hover:border-rose-200 text-zinc-500 hover:text-rose-600 cursor-pointer"
                      title="Xóa toàn bộ Task này"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Large 9:16 Preview */}
              {activeCard?.file && (
                <div className="w-48 mx-auto aspect-[9/16] rounded-xl overflow-hidden border border-zinc-200 bg-black shadow-xs">
                  {activeCard.kind === 'video' ? (
                    <video
                      key={activeCard.file.file_id}
                      src={activeCard.file.download_url}
                      controls
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <img
                      src={activeCard.file.download_url}
                      alt={activeCard.file.filename}
                      onClick={() => setLightboxUrl(activeCard.file.download_url)}
                      className="w-full h-full object-cover cursor-zoom-in"
                    />
                  )}
                </div>
              )}

              {/* Error Banner + Retry */}
              {activeCmd.status === 'failed' && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex flex-col gap-2">
                  <div className="flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <span className="break-words">
                      {activeCmd.error_detail || activeCmd.result || 'Task gặp lỗi.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRetryTask(activeCmd)}
                    disabled={busyTaskId === activeCmd.id}
                    className="w-full py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Thử lại ngay
                  </button>
                </div>
              )}

              {/* Stage 1 Full Prompt & Regenerate (keeps old images!) */}
              {activeCmd.task_kind !== 'video_only' && (
                <div className="rounded-xl bg-white border border-zinc-200 p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-zinc-900">Prompt Ảnh đầy đủ</span>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-zinc-500">Số ảnh:</span>
                      {[1, 2, 3, 4].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => patchRegenDraft(activeCmd, { imageCount: n })}
                          className={`w-5 h-5 rounded text-[10px] font-bold border cursor-pointer ${
                            (activeRegenDraft?.imageCount || 2) === n
                              ? 'bg-zinc-950 text-white border-zinc-950'
                              : 'bg-zinc-50 text-zinc-700 border-zinc-200'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={activeRegenDraft?.imagePrompt || ''}
                    onChange={(e) =>
                      patchRegenDraft(activeCmd, { imagePrompt: e.target.value })
                    }
                    className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs text-zinc-900 outline-none resize-none leading-relaxed"
                  />
                  <button
                    type="button"
                    onClick={() => handleRegenerateImages(activeCmd, activeRegenDraft)}
                    disabled={busyTaskId === activeCmd.id || activeIsRunning}
                    className="w-full py-2 rounded-xl bg-white hover:bg-zinc-100 disabled:opacity-40 border border-zinc-300 text-zinc-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    {busyTaskId === activeCmd.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    ↻ Tạo lại ảnh (giữ ảnh cũ so sánh)
                  </button>
                </div>
              )}

              {/* Step 2: Select multiple images from THIS Task + Create Video */}
              {(activeStage1Images.length > 0 || activeCmd.task_kind === 'video_only') && (
                <div className="rounded-xl bg-white border border-zinc-200 p-3 flex flex-col gap-2.5">
                  <div className="text-xs font-extrabold text-zinc-950 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5" /> Tạo Video từ Task #{activeCmd.id}
                    </span>
                    <span className="text-[11px] font-semibold text-zinc-500">
                      Đã chọn {activeReviewDraft?.selectedIds?.length || 0} ảnh
                    </span>
                  </div>

                  {/* Mini Thumbnail Picker of ALL Stage-1 Images belonging to THIS Task */}
                  {activeStage1Images.length > 0 && (
                    <div className="grid grid-cols-4 gap-1.5">
                      {activeStage1Images.map((img) => {
                        const orderIdx = (activeReviewDraft?.selectedIds || []).indexOf(img.file_id);
                        const selected = orderIdx !== -1;
                        return (
                          <div
                            key={img.file_id}
                            className={`relative rounded-lg overflow-hidden border-2 bg-zinc-900 ${
                              selected ? 'border-zinc-950' : 'border-zinc-200'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleSelectRefFile(activeCmd, img.file_id)}
                              className="w-full aspect-[9/16] block cursor-pointer"
                            >
                              <img
                                src={img.download_url}
                                alt={img.filename}
                                className="w-full h-full object-cover"
                              />
                              <span
                                className={`absolute top-1 left-1 px-1 py-0.2 rounded text-[9px] font-bold ${
                                  selected
                                    ? 'bg-zinc-950 text-white'
                                    : 'bg-white/85 text-zinc-700'
                                }`}
                              >
                                {selected ? `#${orderIdx + 1}` : '+'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFile(activeCmd, img)}
                              className="absolute bottom-1 right-1 p-0.5 rounded bg-rose-600/85 text-white cursor-pointer"
                              title="Xóa ảnh này"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Optional original input files of THIS Task */}
                  {activeInputFiles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] text-zinc-500 flex items-center gap-0.5">
                        <Paperclip className="w-3 h-3" /> File gốc:
                      </span>
                      {activeInputFiles.map((inp) => {
                        const orderIdx = (activeReviewDraft?.selectedIds || []).indexOf(inp.file_id);
                        const selected = orderIdx !== -1;
                        return (
                          <button
                            key={inp.file_id}
                            type="button"
                            onClick={() => toggleSelectRefFile(activeCmd, inp.file_id)}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                              selected
                                ? 'bg-zinc-950 text-white border-zinc-950'
                                : 'bg-zinc-50 text-zinc-700 border-zinc-200'
                            }`}
                          >
                            {selected ? `#${orderIdx + 1} ` : '+ '}
                            {inp.filename.slice(0, 18)}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Video Prompt */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-zinc-800">Prompt Video</span>
                      {prompts.length > 0 && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const found = prompts.find((p) => p.id === e.target.value);
                            if (found) patchReviewDraft(activeCmd, { videoPrompt: found.content });
                            e.target.value = '';
                          }}
                          className="text-[10px] bg-zinc-50 border border-zinc-200 rounded px-1.5 py-0.5 text-zinc-700 outline-none cursor-pointer max-w-[130px]"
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
                      rows={3}
                      value={activeReviewDraft?.videoPrompt || ''}
                      onChange={(e) =>
                        patchReviewDraft(activeCmd, { videoPrompt: e.target.value })
                      }
                      placeholder="Nhập mô tả chuyển động, góc quay, ánh sáng cho video..."
                      className="w-full bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs text-zinc-900 outline-none resize-none leading-relaxed"
                    />
                  </div>

                  {/* Provider + Duration + Aspect Ratio + Approve Button */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <div className="grid grid-cols-2 gap-1 bg-zinc-100 p-0.5 rounded-lg border border-zinc-200">
                      {[
                        { id: 'muse', label: 'Muse' },
                        { id: 'flow', label: 'Flow' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            patchReviewDraft(activeCmd, { videoProvider: opt.id })
                          }
                          className={`py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${
                            (activeReviewDraft?.videoProvider || 'muse') === opt.id
                              ? 'bg-zinc-950 text-white'
                              : 'text-zinc-600 hover:text-zinc-950'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <select
                      value={activeReviewDraft?.duration ?? 0}
                      onChange={(e) =>
                        patchReviewDraft(activeCmd, { duration: Number(e.target.value) })
                      }
                      className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-xs font-semibold text-zinc-900 outline-none cursor-pointer"
                    >
                      <option value={0}>Linh hoạt</option>
                      <option value={5}>5 giây</option>
                      <option value={6}>6 giây</option>
                      <option value={8}>8 giây</option>
                      <option value={10}>10 giây</option>
                    </select>
                    <select
                      value={activeReviewDraft?.aspectRatio || '9:16'}
                      onChange={(e) =>
                        patchReviewDraft(activeCmd, { aspectRatio: e.target.value })
                      }
                      className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-1.5 text-xs font-semibold text-zinc-900 outline-none cursor-pointer"
                    >
                      <option value="9:16">9:16</option>
                      <option value="16:9">16:9</option>
                      <option value="1:1">1:1</option>
                      <option value="4:3">4:3</option>
                      <option value="3:4">3:4</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] font-semibold text-zinc-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(activeReviewDraft?.rawPrompt)}
                      onChange={(e) =>
                        patchReviewDraft(activeCmd, { rawPrompt: e.target.checked })
                      }
                      className="accent-zinc-950"
                    />
                    Gửi prompt gốc (tắt câu lệnh tự chèn của Muse)
                  </label>

                  <button
                    type="button"
                    onClick={() => handleApproveVideo(activeCmd)}
                    disabled={
                      busyTaskId === activeCmd.id ||
                      activeIsRunning ||
                      !(activeReviewDraft?.selectedIds?.length > 0)
                    }
                    className="w-full py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    {busyTaskId === activeCmd.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                    Duyệt & Tạo Video ({activeReviewDraft?.selectedIds?.length || 0} ảnh)
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>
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
