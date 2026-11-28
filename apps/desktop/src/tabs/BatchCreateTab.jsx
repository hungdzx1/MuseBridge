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
} from 'lucide-react';
import { api } from '../api.js';
import ProcessingConfigPanel, {
  DEFAULT_PROCESSING_CONFIG,
  compileConfigPromptSuffix,
} from '../components/ProcessingConfigPanel.jsx';

const MEDIA_EXT_RE = /\.(jpg|jpeg|png|webp|mp4|mov|webm|mkv)$/i;

function isVideoFile(name = '') {
  return /\.(mp4|mov|webm|mkv)$/i.test(name);
}

function toMediaEntry(filePath) {
  const name = filePath.split(/[\\/]/).pop() || 'file';
  return {
    path: filePath,
    name,
    isVideo: isVideoFile(name),
  };
}

export default function BatchCreateTab({
  accounts = [],
  prompts = [],
  onPromptsChange,
  bridgeUrl = '',
  bridgeStopped = false,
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

  const [globalPrompt, setGlobalPrompt] = useState(
    'Remake video/ảnh này thành phiên bản chất lượng cao, ánh sáng đẹp tự nhiên, giữ đúng sản phẩm và bố cục.'
  );
  const [showSavePrompt, setShowSavePrompt] = useState(false);
  const [promptTitle, setPromptTitle] = useState('');
  const [selectedAccounts, setSelectedAccounts] = useState([]); // [] = Auto (all)
  const [items, setItems] = useState([]);
  const [checkedIds, setCheckedIds] = useState(new Set());
  const [editingPromptId, setEditingPromptId] = useState('');
  const [draggingOver, setDraggingOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const queueRef = useRef(null);
  const workflowRef = useRef(workflowTab);
  const promptRef = useRef(globalPrompt);
  workflowRef.current = workflowTab;
  promptRef.current = globalPrompt;

  const updateConfig = (next) => {
    setConfig(next);
    try {
      localStorage.setItem('muse_processing_config', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  // Listen for upload progress from Rust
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

  // Native Tauri v2 Drag & Drop support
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
                  files: validPaths.map(toMediaEntry),
                  prompt: promptRef.current,
                  useCustomPrompt: false,
                  uploadStatus: 'idle',
                  uploadMessage: '',
                },
              ]);
            } else {
              const next = validPaths.map((fp, idx) => ({
                client_id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
                files: [toMediaEntry(fp)],
                prompt: promptRef.current,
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

  const handlePickFiles = async (groupIntoOne = false) => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = Array.isArray(selected) ? selected : [selected];
      if (!list.length) return;

      if (groupIntoOne || workflowTab === 'group') {
        setItems((prev) => [
          ...prev,
          {
            client_id: `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            files: list.map(toMediaEntry),
            prompt: globalPrompt,
            useCustomPrompt: false,
            uploadStatus: 'idle',
            uploadMessage: '',
          },
        ]);
      } else {
        const next = list.map((filePath, idx) => ({
          client_id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          files: [toMediaEntry(filePath)],
          prompt: globalPrompt,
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
          return { ...it, files: [...it.files, ...list.filter((f) => !existing.has(f.path))] };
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
    if (!globalPrompt.trim()) {
      onToast?.('Prompt đang trống, không thể lưu.', 'warn');
      return;
    }
    try {
      const updated = await api.addPrompt({
        title: promptTitle.trim(),
        content: globalPrompt.trim(),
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
      onToast?.('Hãy chọn ít nhất 1 ảnh hoặc video trước khi xử lý.', 'warn');
      return;
    }
    const suffix = compileConfigPromptSuffix(config);
    const resolvedItems = items.map((it) => {
      const basePrompt = (it.useCustomPrompt ? it.prompt : globalPrompt).trim();
      return {
        ...it,
        finalPrompt: basePrompt ? `${basePrompt}${suffix}` : '',
      };
    });

    if (resolvedItems.some((r) => !r.finalPrompt)) {
      onToast?.('Có lệnh đang trống Prompt — hãy nhập Prompt chung hoặc sửa riêng.', 'warn');
      return;
    }

    setSubmitting(true);
    try {
      await onWakeBridge?.();

      if (config.autoWakePoll || bridgeStopped) {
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
              onToast?.(
                `Acc "${acc.name}" chưa lưu phiên Webview — đã copy sẵn câu bật lại Poll!`,
                'warn'
              );
            }
          } catch {
            // non-fatal
          }
        }
      }

      const payload = resolvedItems.map((it) => ({
        client_id: it.client_id,
        prompt: it.finalPrompt,
        file_paths: it.files.map((f) => f.path),
        allowed_accounts: selectedAccounts,
      }));

      const summary = await api.submitBatch(payload);
      if (summary.failed === 0) {
        onToast?.(
          `Đã gửi thành công ${summary.succeeded}/${summary.total} lệnh lên Bridge!`,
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
  const imageCount = allFiles.filter((f) => !f.isVideo).length;
  const videoCount = allFiles.filter((f) => f.isVideo).length;

  return (
    <div className="h-full flex gap-5 overflow-hidden">
      {/* Center Studio Canvas */}
      <div className="flex-1 min-w-0 flex flex-col gap-3.5 overflow-hidden">
        {/* Title & Subtitle */}
        <div className="shrink-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">
            Tạo Video Hàng Loạt
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Xử lý nhiều ảnh/video bằng AI với 1 prompt chung. Hỗ trợ gộp nhiều file vào 1 lệnh, remake và phân bổ theo tài khoản.
          </p>
        </div>

        {/* Mode Segmented Pills */}
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          {[
            { id: 'batch', label: 'Xử lý hàng loạt', icon: Layers },
            { id: 'remake', label: 'Remake / Nâng cấp', icon: Sparkles },
            { id: 'group', label: 'Gộp 1 lệnh nhiều file', icon: FilePlus2 },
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
              Kéo thả ảnh / video vào đây
            </div>
            <div className="text-xs text-zinc-500 mt-0.5">
              Hoặc bấm <strong>để chọn file</strong> · Hỗ trợ JPG, PNG, WEBP, MP4, MOV
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-3.5">
              <button
                type="button"
                onClick={() => handlePickFiles(false)}
                className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                {workflowTab === 'group' ? 'Chọn nhiều file vào 1 lệnh' : 'Chọn file'}
              </button>
              {workflowTab !== 'group' && (
                <button
                  type="button"
                  onClick={() => handlePickFiles(true)}
                  className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <FilePlus2 className="w-3.5 h-3.5" /> + 1 lệnh nhiều file
                </button>
              )}
            </div>
          </div>

          {/* File Summary Bar */}
          {items.length > 0 && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-zinc-700">
                <ImageIcon className="w-4 h-4 text-zinc-500" />
                <span>
                  Đã chọn <strong className="text-zinc-950">{allFiles.length} file</strong> ({imageCount}{' '}
                  ảnh, {videoCount} video) · <strong className="text-zinc-950">{items.length} lệnh</strong>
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

          {/* Global Prompt + Saved Prompt Chips */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-zinc-900">
                Prompt chung (áp dụng cho tất cả file)
              </label>
              <button
                type="button"
                onClick={() => setShowSavePrompt((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Bookmark className="w-3.5 h-3.5" /> Lưu Prompt
              </button>
            </div>

            {showSavePrompt && (
              <div className="flex items-center gap-2 bg-zinc-50 border border-zinc-300 rounded-xl p-2">
                <input
                  type="text"
                  value={promptTitle}
                  onChange={(e) => setPromptTitle(e.target.value)}
                  placeholder="Tên mẫu Prompt (VD: remake pro, review sản phẩm...)"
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

            <textarea
              rows={3}
              value={globalPrompt}
              onChange={(e) => setGlobalPrompt(e.target.value)}
              placeholder="Nhập mô tả yêu cầu chung cho Muse..."
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl p-3 text-xs text-zinc-900 outline-none resize-none leading-relaxed"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-zinc-500 mr-1">Prompt đã lưu:</span>
              {prompts.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center rounded-lg bg-zinc-100 border border-zinc-200 text-[11px] text-zinc-800 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalPrompt(p.content);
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
              <button
                type="button"
                onClick={() => setShowSavePrompt(true)}
                className="px-2.5 py-1 rounded-lg border border-zinc-200 hover:bg-zinc-100 text-[11px] font-medium text-zinc-600 cursor-pointer"
              >
                + Thêm prompt
              </button>
            </div>
          </div>

          {/* Queue Section */}
          <div ref={queueRef} className="flex flex-col gap-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-zinc-950">
                Hàng đợi xử lý ({items.length})
              </div>

              {/* Account Selector Pills */}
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
                      title={`ID: ${acc.id}`}
                    >
                      <User className="w-3 h-3" />
                      {acc.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {items.length === 0 ? (
              <div className="border border-zinc-200 rounded-xl p-6 text-center text-xs text-zinc-400">
                Chưa có file nào trong hàng đợi. Kéo thả ảnh/video vào khung phía trên để bắt đầu.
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
                            first.isVideo ? (
                              <video
                                src={api.toAssetUrl(first.path)}
                                className="w-full h-full object-cover"
                                muted
                              />
                            ) : (
                              <img
                                src={api.toAssetUrl(first.path)}
                                alt={first.name}
                                className="w-full h-full object-cover"
                              />
                            )
                          ) : (
                            <ImageIcon className="w-4 h-4 text-zinc-500" />
                          )}
                          {item.files.length > 1 && (
                            <span className="absolute bottom-0.5 right-0.5 px-1 py-0.2 rounded bg-black/80 text-[9px] font-bold text-white">
                              +{item.files.length - 1}
                            </span>
                          )}
                        </div>

                        {/* File Info */}
                        <div className="min-w-0 w-44 shrink-0">
                          <div className="text-xs font-bold text-zinc-950 truncate">
                            {first ? first.name : `Lệnh #${idx + 1} (Text)`}
                          </div>
                          <div className="text-[11px] text-zinc-500 flex items-center gap-1">
                            {item.files.length > 1
                              ? `${item.files.length} file đính kèm`
                              : first?.isVideo
                                ? 'VIDEO'
                                : first
                                  ? 'IMAGE'
                                  : 'PROMPT'}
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

                        {/* Monochrome Progress Bar */}
                        <div className="flex-1 min-w-[70px] flex items-center gap-2">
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
                            title="Thêm ảnh/video vào lệnh này"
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
                            title="Sửa Prompt riêng & danh sách file của lệnh này"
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
                            title="Xóa lệnh này"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Expandable Per-Item Multi-File & Custom Prompt Editor */}
                      {editingPromptId === item.client_id && (
                        <div className="ml-7 mt-1 p-3 rounded-xl bg-zinc-50 border border-zinc-200 flex flex-col gap-2">
                          {item.files.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {item.files.map((f) => (
                                <span
                                  key={f.path}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-zinc-200 text-[11px] text-zinc-700"
                                >
                                  {f.isVideo ? (
                                    <Video className="w-3 h-3 text-zinc-500" />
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
                          <textarea
                            rows={2}
                            value={item.useCustomPrompt ? item.prompt : globalPrompt}
                            onChange={(e) => {
                              const val = e.target.value;
                              setItems((prev) =>
                                prev.map((x) =>
                                  x.client_id === item.client_id
                                    ? { ...x, prompt: val, useCustomPrompt: true }
                                    : x
                                )
                              );
                            }}
                            placeholder="Nhập Prompt riêng cho lệnh này..."
                            className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg p-2 text-xs text-zinc-900 outline-none resize-none"
                          />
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
                : `Xử lý hàng loạt (${items.length} lệnh)`}
            </button>
          </div>
        </div>
      </div>

      {/* Right Processing Config Panel */}
      <ProcessingConfigPanel
        config={config}
        onChange={updateConfig}
        bridgeStopped={bridgeStopped}
      />
    </div>
  );
}
