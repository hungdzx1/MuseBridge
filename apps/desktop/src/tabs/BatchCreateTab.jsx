import React, { useState, useEffect, useRef } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  Upload,
  Plus,
  Trash2,
  Play,
  Loader2,
  Image as ImageIcon,
  Video,
  Music,
  FileText,
  CheckCircle2,
  AlertCircle,
  Bookmark,
  Layers,
  X,
  Zap,
  User,
  List,
  Edit3,
  Clock,
  Sparkles,
  FilePlus2,
  MessageSquarePlus,
} from 'lucide-react';
import { api } from '../api.js';
import ProcessingConfigPanel, {
  DEFAULT_PROCESSING_CONFIG,
  compileConfigPromptSuffix,
} from '../components/ProcessingConfigPanel.jsx';

const MEDIA_EXT_RE = /\.(jpg|jpeg|png|webp|gif|heic|heif|avif|mp4|mov|webm|3gp|mkv|mp3|wav|m4a|ogg|flac|aac|opus|pdf|doc|docx)$/i;

function classifyFileKind(name = '') {
  const lower = name.toLowerCase();
  if (/\.(mp4|mov|webm|3gp|mkv)$/.test(lower)) return 'video';
  if (/\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(lower)) return 'audio';
  if (/\.(pdf|doc|docx)$/.test(lower)) return 'doc';
  return 'image';
}

function toMediaEntry(filePath) {
  const name = filePath.split(/[\\/]/).pop() || 'file';
  const kind = classifyFileKind(name);
  return {
    path: filePath,
    name,
    kind,
    isVideo: kind === 'video',
    isImage: kind === 'image',
  };
}

export default function BatchCreateTab({
  accounts = [],
  prompts = [],
  onPromptsChange,
  bridgeUrl = '',
  bridgeStopped = false,
  executionMode = 'muse2api',
  onWakeBridge,
  onSubmitted,
  onOpenMonitor,
  onToast,
}) {
  const [workflowTab, setWorkflowTab] = useState('batch'); // 'batch' | 'remake' | 'group'
  const [config, setConfig] = useState(() => {
    try {
      const saved = localStorage.getItem('muse_processing_config');
      return saved ? { ...DEFAULT_PROCESSING_CONFIG, ...JSON.parse(saved) } : DEFAULT_PROCESSING_CONFIG;
    } catch {
      return DEFAULT_PROCESSING_CONFIG;
    }
  });

  const [globalImagePrompt, setGlobalImagePrompt] = useState(
    'Tạo ảnh sản phẩm chất lượng studio cao cấp, ánh sáng tự nhiên, bố cục sạch đẹp, giữ nguyên chi tiết sản phẩm tham chiếu.'
  );
  const [globalVideoPrompt, setGlobalVideoPrompt] = useState(
    'Chuyển động camera mượt mà, ánh sáng điện ảnh tự nhiên, giữ nguyên chủ thể và sản phẩm sắc nét.'
  );
  const [activePromptTarget, setActivePromptTarget] = useState('image'); // 'image' | 'video'
  const [showSavePrompt, setShowSavePrompt] = useState(false);
  const [promptTitle, setPromptTitle] = useState('');
  const [selectedAccounts, setSelectedAccounts] = useState([]);
  const [items, setItems] = useState([]);
  const [checkedIds, setCheckedIds] = useState(new Set());
  const [editingPromptId, setEditingPromptId] = useState('');
  const [draggingOver, setDraggingOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const queueRef = useRef(null);
  const workflowRef = useRef(workflowTab);
  const imgPromptRef = useRef(globalImagePrompt);
  const vidPromptRef = useRef(globalVideoPrompt);
  workflowRef.current = workflowTab;
  imgPromptRef.current = globalImagePrompt;
  vidPromptRef.current = globalVideoPrompt;

  const isMuse2Api = executionMode !== 'agent_poll';
  const rawKind = config.taskKind === 'video_only' ? 'video_only' : 'image_only';
  const taskKind = isMuse2Api ? rawKind : 'legacy_poll';
  const isTwoStage = false;

  const updateConfig = (next) => {
    setConfig(next);
    try {
      localStorage.setItem('muse_processing_config', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let unlisten = null;
    api
      .onBatchProgress((ev) => {
        setItems((prev) =>
          prev.map((it) =>
            it.client_id === ev.client_id
              ? { ...it, uploadStatus: ev.status, uploadMessage: ev.message, commandId: ev.command_id }
              : it
          )
        );
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (typeof unlisten === 'function') unlisten();
    };
  }, []);

  // Native Tauri v2 Drag & Drop support (images, videos, audios, docs)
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
            const validPaths = (payload.paths || []).filter((p) => MEDIA_EXT_RE.test(p));
            if (!validPaths.length) return;
            if (workflowRef.current === 'group') {
              setItems((prev) => [
                ...prev,
                {
                  client_id: `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  files: validPaths.slice(0, 10).map(toMediaEntry),
                  imagePrompt: imgPromptRef.current,
                  videoPrompt: vidPromptRef.current,
                  useCustomPrompt: false,
                  uploadStatus: 'idle',
                  uploadMessage: '',
                },
              ]);
            } else {
              const next = validPaths.map((fp, idx) => ({
                client_id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
                files: [toMediaEntry(fp)],
                imagePrompt: imgPromptRef.current,
                videoPrompt: vidPromptRef.current,
                useCustomPrompt: false,
                uploadStatus: 'idle',
                uploadMessage: '',
              }));
              setItems((prev) => [...prev, ...next]);
            }
          }
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // outside tauri runtime
    }
    return () => {
      if (typeof unlisten === 'function') unlisten();
    };
  }, []);

  const switchWorkflowTab = (id) => {
    setWorkflowTab(id);
    if (id === 'remake') {
      updateConfig({ ...config, mode: 'remake' });
    }
  };

  const toggleAccount = (accId) => {
    setSelectedAccounts((prev) =>
      prev.includes(accId) ? prev.filter((id) => id !== accId) : [...prev, accId]
    );
  };

  const handleAddTextTask = () => {
    setItems((prev) => [
      ...prev,
      {
        client_id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        files: [],
        imagePrompt: globalImagePrompt,
        videoPrompt: globalVideoPrompt,
        useCustomPrompt: false,
        uploadStatus: 'idle',
        uploadMessage: '',
      },
    ]);
  };

  const handlePickFiles = async (groupIntoOne = false) => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = Array.isArray(selected) ? selected : [selected];
      if (!list.length) return;

      if (groupIntoOne || workflowTab === 'group') {
        if (list.length > 10) {
          onToast?.('Mỗi Task tối đa 10 file tham chiếu (đã giữ 10 file đầu).', 'warn');
        }
        setItems((prev) => [
          ...prev,
          {
            client_id: `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            files: list.slice(0, 10).map(toMediaEntry),
            imagePrompt: globalImagePrompt,
            videoPrompt: globalVideoPrompt,
            useCustomPrompt: false,
            uploadStatus: 'idle',
            uploadMessage: '',
          },
        ]);
      } else {
        const next = list.map((filePath, idx) => ({
          client_id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          files: [toMediaEntry(filePath)],
          imagePrompt: globalImagePrompt,
          videoPrompt: globalVideoPrompt,
          useCustomPrompt: false,
          uploadStatus: 'idle',
          uploadMessage: '',
        }));
        setItems((prev) => [...prev, ...next]);
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleAddFilesToItem = async (clientId) => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = (Array.isArray(selected) ? selected : [selected]).map(toMediaEntry);
      setItems((prev) =>
        prev.map((it) => {
          if (it.client_id !== clientId) return it;
          const existing = new Set(it.files.map((f) => f.path));
          const merged = [...it.files, ...list.filter((f) => !existing.has(f.path))];
          if (merged.length > 10) {
            onToast?.('Mỗi Task tối đa 10 file tham chiếu.', 'warn');
          }
          return { ...it, files: merged.slice(0, 10) };
        })
      );
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleRemoveFileFromItem = (clientId, filePath) => {
    setItems((prev) =>
      prev.map((it) =>
        it.client_id === clientId
          ? { ...it, files: it.files.filter((f) => f.path !== filePath) }
          : it
      )
    );
  };

  const handleSaveCurrentPrompt = async () => {
    const content =
      activePromptTarget === 'video' ? globalVideoPrompt.trim() : globalImagePrompt.trim();
    if (!content) {
      onToast?.('Prompt đang trống, không thể lưu.', 'warn');
      return;
    }
    try {
      const updated = await api.addPrompt({
        title: promptTitle.trim(),
        content,
      });
      onPromptsChange?.(updated);
      setPromptTitle('');
      setShowSavePrompt(false);
      onToast?.('Đã lưu Prompt vào kho mẫu!', 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleDeleteSavedPrompt = async (id) => {
    try {
      const updated = await api.deletePrompt(id);
      onPromptsChange?.(updated);
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const toggleCheck = (clientId) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      return next;
    });
  };

  const removeChecked = () => {
    if (checkedIds.size === 0) return;
    setItems((prev) => prev.filter((it) => !checkedIds.has(it.client_id)));
    setCheckedIds(new Set());
  };

  const handleSubmitBatch = async () => {
    if (!items.length) {
      onToast?.('Hãy thêm ít nhất 1 Task (kéo thả file hoặc bấm "+ Task chỉ text").', 'warn');
      return;
    }

    const suffix = compileConfigPromptSuffix(config);
    const resolvedItems = items.map((it) => {
      const imgP = (it.useCustomPrompt ? it.imagePrompt : globalImagePrompt).trim();
      const vidP = (it.useCustomPrompt ? it.videoPrompt : globalVideoPrompt).trim();
      const primary =
        taskKind === 'video_only'
          ? vidP || imgP
          : imgP || vidP;
      return {
        ...it,
        finalText: primary ? `${primary}${suffix}` : '',
        finalImagePrompt: imgP ? `${imgP}${suffix}` : null,
        finalVideoPrompt: vidP ? `${vidP}${suffix}` : null,
      };
    });

    if (resolvedItems.some((r) => !r.finalText)) {
      onToast?.('Có Task đang trống Prompt — hãy nhập Prompt chung hoặc sửa riêng.', 'warn');
      return;
    }

    setSubmitting(true);
    try {
      await onWakeBridge?.();

      // Legacy wake poll only when running in agent_poll fallback mode
      if (!isMuse2Api && (config.autoWakePoll || bridgeStopped)) {
        const targets =
          selectedAccounts.length > 0
            ? accounts.filter((a) => selectedAccounts.includes(a.id))
            : accounts.filter((a) => a.bootstrapped);
        const cleanBase = (bridgeUrl || '').replace(/\/$/, '');
        for (const acc of targets) {
          const msg = `Bật lại lịch poll mỗi 1 phút tới ${cleanBase}/commands?status=pending&account=${acc.id}&limit=5 (khi claim kèm ?account=${acc.id}, tách đoạn chat phụ 1 lệnh = 1 chat phụ, dùng token đã lưu).`;
          try {
            const res = await api.wakeAccountPoll(
              acc.id,
              acc.portal_url || 'https://muse.ai',
              acc.cookie_input || '',
              msg
            );
            if (res?.needs_manual) {
              await navigator.clipboard.writeText(msg).catch(() => {});
            }
          } catch {
            // non-fatal
          }
        }
      }

      const payload = resolvedItems.map((it) => ({
        client_id: it.client_id,
        prompt: it.finalText,
        file_paths: it.files.map((f) => f.path),
        allowed_accounts: selectedAccounts,
        execution_mode: isMuse2Api ? 'muse2api' : 'agent_poll',
        task_kind: taskKind,
        image_provider: config.imageProvider || 'muse',
        video_provider: config.videoProvider || 'muse',
        raw_prompt: Boolean(config.rawPrompt),
        image_prompt: it.finalImagePrompt,
        video_prompt: it.finalVideoPrompt,
        image_count: Number(config.imageCount) || 2,
        aspect_ratio: config.aspectRatio || '9:16',
        video_duration: Number(config.videoDuration) || 5,
      }));

      const summary = await api.submitBatch(payload);
      if (summary.failed === 0) {
        onToast?.(
          isTwoStage
            ? `Đã gửi ${summary.succeeded} Task tạo ảnh bước 1! Ảnh xong sẽ hiện ở mục Chờ duyệt ảnh.`
            : `Đã gửi thành công ${summary.succeeded}/${summary.total} Task lên Bridge!`,
          'success'
        );
        setItems([]);
        setCheckedIds(new Set());
        onSubmitted?.();
        onOpenMonitor?.();
      } else {
        onToast?.(
          `Hoàn tất: ${summary.succeeded} thành công, ${summary.failed} lỗi.`,
          'warn'
        );
        onSubmitted?.();
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const allFiles = items.flatMap((it) => it.files);
  const imageCount = allFiles.filter((f) => f.kind === 'image').length;
  const videoCount = allFiles.filter((f) => f.kind === 'video').length;
  const otherCount = allFiles.filter((f) => f.kind === 'audio' || f.kind === 'doc').length;

  return (
    <div className="h-full flex gap-5 overflow-hidden">
      {/* Center Studio Canvas */}
      <div className="flex-1 min-w-0 flex flex-col gap-3.5 overflow-hidden">
        {/* Title & Subtitle */}
        <div className="shrink-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">
            {isTwoStage
              ? 'Tạo Ảnh → Duyệt → Video Hàng Loạt'
              : taskKind === 'image_only'
                ? 'Tạo Ảnh Hàng Loạt (Full-Res)'
                : 'Tạo Video Hàng Loạt'}
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Mỗi lệnh gửi lên là <strong>1 Task độc lập</strong>. Hỗ trợ đính kèm tới 10 file tham chiếu (Ảnh, Video, Audio, PDF/DOCX) cho mỗi Task.
          </p>
        </div>

        {/* Mode Segmented Pills */}
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          {[
            { id: 'batch', label: '1 File = 1 Task', icon: Layers },
            { id: 'group', label: 'Gộp nhiều file vào 1 Task', icon: FilePlus2 },
            { id: 'remake', label: 'Remake / Nâng cấp', icon: Sparkles },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = workflowTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchWorkflowTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition cursor-pointer ${
                  active
                    ? 'bg-zinc-950 text-white border-zinc-950 shadow-2xs'
                    : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Scrollable Middle Area */}
        <div className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-3.5">
          {/* Dashed Dropzone */}
          <div
            className={`rounded-2xl border-2 border-dashed p-5 flex flex-col items-center justify-center text-center transition ${
              draggingOver
                ? 'border-zinc-950 bg-zinc-100/80'
                : 'border-zinc-300 bg-zinc-50/50 hover:border-zinc-400'
            }`}
          >
            <Upload className="w-6 h-6 text-zinc-700 mb-2" />
            <div className="text-sm font-bold text-zinc-950">
              Kéo thả ảnh / video / audio / PDF tham chiếu vào đây
            </div>
            <div className="text-xs text-zinc-500 mt-0.5">
              Hỗ trợ JPG, PNG, WEBP, MP4, MOV, MP3, WAV, PDF, DOCX · Tối đa 10 file / Task
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-3.5">
              <button
                type="button"
                onClick={() => handlePickFiles(false)}
                className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                {workflowTab === 'group' ? 'Chọn nhiều file vào 1 Task' : 'Chọn file tham chiếu'}
              </button>
              {workflowTab !== 'group' && (
                <button
                  type="button"
                  onClick={() => handlePickFiles(true)}
                  className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <FilePlus2 className="w-3.5 h-3.5" /> + 1 Task nhiều file
                </button>
              )}
              <button
                type="button"
                onClick={handleAddTextTask}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" /> + Task không file (chỉ Prompt)
              </button>
            </div>
          </div>

          {/* File Summary Bar */}
          {items.length > 0 && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-zinc-700">
                <ImageIcon className="w-4 h-4 text-zinc-500" />
                <span>
                  <strong className="text-zinc-950">{items.length} Task</strong> · {allFiles.length}{' '}
                  file ({imageCount} ảnh, {videoCount} video
                  {otherCount > 0 ? `, ${otherCount} audio/tài liệu` : ''})
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => queueRef.current?.scrollIntoView({ behavior: 'smooth' })}
                  className="text-zinc-600 hover:text-zinc-950 font-medium flex items-center gap-1 cursor-pointer"
                >
                  <List className="w-3.5 h-3.5" /> Xem danh sách
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setItems([]);
                    setCheckedIds(new Set());
                  }}
                  className="text-zinc-600 hover:text-rose-600 font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Xóa tất cả
                </button>
              </div>
            </div>
          )}

          {/* Dual Prompts (Stage 1 Image Prompt + Stage 2 Video Prompt) */}
          <div className="flex flex-col gap-2.5">
            {taskKind !== 'video_only' && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5" />
                    {isTwoStage
                      ? 'Prompt Bước 1 — Tạo Ảnh (từ ảnh tham chiếu)'
                      : 'Prompt chung (áp dụng cho tất cả Task)'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePromptTarget('image');
                      setShowSavePrompt((v) => !v);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Bookmark className="w-3.5 h-3.5" /> Lưu Prompt
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={globalImagePrompt}
                  onFocus={() => setActivePromptTarget('image')}
                  onChange={(e) => setGlobalImagePrompt(e.target.value)}
                  placeholder="Mô tả chi tiết ảnh muốn Muse tạo ra từ file tham chiếu..."
                  className={`w-full bg-white border rounded-xl p-3 text-xs text-zinc-900 outline-none resize-none leading-relaxed ${
                    activePromptTarget === 'image' ? 'border-zinc-900' : 'border-zinc-200'
                  }`}
                />
              </div>
            )}

            {(isTwoStage || taskKind === 'video_only') && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                    <Video className="w-3.5 h-3.5" />
                    {isTwoStage
                      ? 'Prompt Bước 2 — Tạo Video (điền sẵn, có thể sửa lại khi duyệt ảnh)'
                      : 'Prompt Tạo Video'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePromptTarget('video');
                      setShowSavePrompt((v) => !v);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Bookmark className="w-3.5 h-3.5" /> Lưu Prompt Video
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={globalVideoPrompt}
                  onFocus={() => setActivePromptTarget('video')}
                  onChange={(e) => setGlobalVideoPrompt(e.target.value)}
                  placeholder="Mô tả chuyển động, góc quay, ánh sáng cho video..."
                  className={`w-full bg-white border rounded-xl p-3 text-xs text-zinc-900 outline-none resize-none leading-relaxed ${
                    activePromptTarget === 'video' ? 'border-zinc-900' : 'border-zinc-200'
                  }`}
                />
              </div>
            )}

            {showSavePrompt && (
              <div className="flex items-center gap-2 bg-zinc-50 border border-zinc-300 rounded-xl p-2">
                <input
                  type="text"
                  value={promptTitle}
                  onChange={(e) => setPromptTitle(e.target.value)}
                  placeholder={`Tên mẫu Prompt (${activePromptTarget === 'video' ? 'Video' : 'Ảnh'})...`}
                  className="flex-1 bg-transparent text-xs text-zinc-900 outline-none px-1.5"
                />
                <button
                  type="button"
                  onClick={handleSaveCurrentPrompt}
                  className="px-3 py-1 rounded-lg bg-zinc-950 text-white text-xs font-semibold cursor-pointer"
                >
                  Lưu
                </button>
                <button
                  type="button"
                  onClick={() => setShowSavePrompt(false)}
                  className="px-2 py-1 text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer"
                >
                  Hủy
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-zinc-500 mr-1">
                Nạp vào {activePromptTarget === 'video' ? 'Prompt Video' : 'Prompt Ảnh'}:
              </span>
              {prompts.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center rounded-lg bg-zinc-100 border border-zinc-200 text-[11px] text-zinc-800 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (activePromptTarget === 'video') setGlobalVideoPrompt(p.content);
                      else setGlobalImagePrompt(p.content);
                      onToast?.(`Đã nạp mẫu "${p.title}"`, 'info');
                    }}
                    className="px-2.5 py-1 hover:bg-zinc-200 font-medium cursor-pointer max-w-[170px] truncate"
                    title={p.content}
                  >
                    {p.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSavedPrompt(p.id)}
                    className="px-1.5 py-1 text-zinc-400 hover:text-rose-600 cursor-pointer"
                    title="Xóa mẫu"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Queue Section */}
          <div ref={queueRef} className="flex flex-col gap-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-zinc-950">
                Danh sách Task chuẩn bị gửi ({items.length})
              </div>

              {/* Legacy Account Selector Pills (shown in agent_poll fallback mode) */}
              {!isMuse2Api && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedAccounts([])}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition ${
                      selectedAccounts.length === 0
                        ? 'bg-zinc-950 text-white border-zinc-950'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    <Zap className="w-3 h-3" /> Tự động (Tất cả acc)
                  </button>
                  {accounts.map((acc) => {
                    const picked = selectedAccounts.includes(acc.id);
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => toggleAccount(acc.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition ${
                          picked
                            ? 'bg-zinc-950 text-white border-zinc-950'
                            : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                        }`}
                      >
                        <User className="w-3 h-3" />
                        {acc.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {items.length === 0 ? (
              <div className="border border-zinc-200 rounded-xl p-6 text-center text-xs text-zinc-400">
                Chưa có Task nào. Kéo thả file tham chiếu vào khung phía trên hoặc bấm "+ Task không file".
              </div>
            ) : (
              <div className="border border-zinc-200 rounded-xl divide-y divide-zinc-100 bg-white overflow-hidden">
                {items.map((item, idx) => {
                  const first = item.files[0];
                  const isChecked = checkedIds.has(item.client_id);
                  const pct =
                    item.uploadStatus === 'queued'
                      ? 100
                      : item.uploadStatus === 'uploading'
                        ? 65
                        : 0;

                  return (
                    <div key={item.client_id} className="p-3 flex flex-col gap-2 hover:bg-zinc-50/70 transition">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleCheck(item.client_id)}
                          className="accent-zinc-950 w-3.5 h-3.5 cursor-pointer shrink-0"
                        />

                        {/* Thumbnail */}
                        <div className="relative w-14 h-10 rounded-lg bg-zinc-900 overflow-hidden shrink-0 flex items-center justify-center">
                          {first ? (
                            first.kind === 'video' ? (
                              <video
                                src={api.toAssetUrl(first.path)}
                                className="w-full h-full object-cover"
                                muted
                              />
                            ) : first.kind === 'image' ? (
                              <img
                                src={api.toAssetUrl(first.path)}
                                alt={first.name}
                                className="w-full h-full object-cover"
                              />
                            ) : first.kind === 'audio' ? (
                              <Music className="w-4 h-4 text-zinc-300" />
                            ) : (
                              <FileText className="w-4 h-4 text-zinc-300" />
                            )
                          ) : (
                            <Sparkles className="w-4 h-4 text-zinc-400" />
                          )}
                          {item.files.length > 1 && (
                            <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-[9px] font-bold text-white">
                              +{item.files.length - 1}
                            </span>
                          )}
                        </div>

                        {/* Task Info */}
                        <div className="min-w-0 w-48 shrink-0">
                          <div className="text-xs font-bold text-zinc-950 truncate">
                            Task #{idx + 1}: {first ? first.name : 'Chỉ Prompt'}
                          </div>
                          <div className="text-[11px] text-zinc-500 flex items-center gap-1">
                            {item.files.length > 1
                              ? `${item.files.length} file tham chiếu`
                              : first
                                ? first.kind.toUpperCase()
                                : 'TEXT'}
                            {item.useCustomPrompt && (
                              <span className="text-zinc-900 font-semibold">· Prompt riêng</span>
                            )}
                          </div>
                        </div>

                        {/* Status Pill */}
                        <div className="w-28 shrink-0">
                          {item.uploadStatus === 'uploading' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-900 text-[11px] font-semibold">
                              <Loader2 className="w-3 h-3 animate-spin" /> Đang gửi
                            </span>
                          ) : item.uploadStatus === 'queued' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-950 text-white text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" /> Đã gửi
                            </span>
                          ) : item.uploadStatus === 'error' ? (
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold"
                              title={item.uploadMessage}
                            >
                              <AlertCircle className="w-3 h-3" /> Lỗi
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                              <Clock className="w-3 h-3" /> Sẵn sàng
                            </span>
                          )}
                        </div>

                        {/* Progress Bar */}
                        <div className="flex-1 min-w-[60px] flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-zinc-200 overflow-hidden">
                            <div
                              className="h-full bg-zinc-950 rounded-full transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-semibold text-zinc-600 w-8 text-right">
                            {pct}%
                          </span>
                        </div>

                        {/* Row Actions */}
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleAddFilesToItem(item.client_id)}
                            disabled={submitting}
                            className="p-1.5 rounded-lg hover:bg-zinc-200/70 text-zinc-600 hover:text-zinc-950 cursor-pointer"
                            title="Thêm file tham chiếu vào Task này"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingPromptId((cur) =>
                                cur === item.client_id ? '' : item.client_id
                              )
                            }
                            disabled={submitting}
                            className={`p-1.5 rounded-lg cursor-pointer ${
                              editingPromptId === item.client_id
                                ? 'bg-zinc-950 text-white'
                                : 'hover:bg-zinc-200/70 text-zinc-600 hover:text-zinc-950'
                            }`}
                            title="Sửa Prompt riêng & file của Task này"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) =>
                                prev.filter((x) => x.client_id !== item.client_id)
                              )
                            }
                            disabled={submitting}
                            className="p-1.5 rounded-lg hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
                            title="Xóa Task này"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expandable Per-Task Multi-File & Dual Custom Prompt Editor */}
                      {editingPromptId === item.client_id && (
                        <div className="ml-7 mt-1 p-3 rounded-xl bg-zinc-50 border border-zinc-200 flex flex-col gap-2">
                          {item.files.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {item.files.map((f) => (
                                <span
                                  key={f.path}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-zinc-200 text-[11px] text-zinc-700"
                                >
                                  {f.kind === 'video' ? (
                                    <Video className="w-3 h-3 text-zinc-500" />
                                  ) : f.kind === 'audio' ? (
                                    <Music className="w-3 h-3 text-zinc-500" />
                                  ) : f.kind === 'doc' ? (
                                    <FileText className="w-3 h-3 text-zinc-500" />
                                  ) : (
                                    <ImageIcon className="w-3 h-3 text-zinc-500" />
                                  )}
                                  <span className="max-w-[160px] truncate">{f.name}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemoveFileFromItem(item.client_id, f.path)
                                    }
                                    className="text-zinc-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}

                          {taskKind !== 'video_only' && (
                            <div className="flex flex-col gap-1">
                              <span className="text-[11px] font-semibold text-zinc-600">
                                Prompt Ảnh riêng (Bước 1)
                              </span>
                              <textarea
                                rows={2}
                                value={item.useCustomPrompt ? item.imagePrompt : globalImagePrompt}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setItems((prev) =>
                                    prev.map((x) =>
                                      x.client_id === item.client_id
                                        ? {
                                            ...x,
                                            imagePrompt: val,
                                            videoPrompt: x.useCustomPrompt
                                              ? x.videoPrompt
                                              : globalVideoPrompt,
                                            useCustomPrompt: true,
                                          }
                                        : x
                                    )
                                  );
                                }}
                                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs text-zinc-900 outline-none resize-none"
                              />
                            </div>
                          )}

                          {(isTwoStage || taskKind === 'video_only') && (
                            <div className="flex flex-col gap-1">
                              <span className="text-[11px] font-semibold text-zinc-600">
                                Prompt Video riêng (Bước 2)
                              </span>
                              <textarea
                                rows={2}
                                value={item.useCustomPrompt ? item.videoPrompt : globalVideoPrompt}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setItems((prev) =>
                                    prev.map((x) =>
                                      x.client_id === item.client_id
                                        ? {
                                            ...x,
                                            videoPrompt: val,
                                            imagePrompt: x.useCustomPrompt
                                              ? x.imagePrompt
                                              : globalImagePrompt,
                                            useCustomPrompt: true,
                                          }
                                        : x
                                    )
                                  );
                                }}
                                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs text-zinc-900 outline-none resize-none"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Bottom Action Bar */}
        <div className="shrink-0 pt-3 border-t border-zinc-200 flex items-center justify-between gap-3">
          <div className="text-xs text-zinc-500">
            Đã chọn: <strong className="text-zinc-950">{checkedIds.size}</strong>
            {isTwoStage && (
              <span className="ml-2 text-zinc-500">
                · Bước 1 sẽ tạo <strong>{config.imageCount || 2} ảnh/Task</strong> ({config.aspectRatio})
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={removeChecked}
              disabled={checkedIds.size === 0 || submitting}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-100 disabled:opacity-40 border border-zinc-200 text-zinc-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Trash2 className="w-3.5 h-3.5" /> Xóa đã chọn
            </button>
            <button
              type="button"
              onClick={handleSubmitBatch}
              disabled={submitting || items.length === 0}
              className="px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition shadow-sm"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              {submitting
                ? 'Đang đẩy lên Bridge...'
                : isTwoStage
                  ? `Chạy Bước 1: Tạo Ảnh (${items.length} Task)`
                  : `Xử lý hàng loạt (${items.length} Task)`}
            </button>
          </div>
        </div>
      </div>

      {/* Right Processing Config Panel */}
      <ProcessingConfigPanel
        config={config}
        onChange={updateConfig}
        bridgeStopped={bridgeStopped}
        executionMode={executionMode}
      />
    </div>
  );
}
