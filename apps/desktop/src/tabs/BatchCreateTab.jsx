import React, { useState, useEffect } from 'react';
import {
  Upload,
  Plus,
  Trash2,
  Send,
  Loader2,
  Image as ImageIcon,
  Video,
  CheckCircle2,
  AlertCircle,
  CopyCheck,
  Layers,
  X,
  Bookmark,
  BookmarkPlus,
} from 'lucide-react';
import { api } from '../api.js';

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
  onToast,
}) {
  const [globalPrompt, setGlobalPrompt] = useState(
    'Remake video/ảnh này thành phiên bản chất lượng cao, ánh sáng đẹp tự nhiên, giữ đúng sản phẩm và bố cục.'
  );
  const [showSavePrompt, setShowSavePrompt] = useState(false);
  const [promptTitle, setPromptTitle] = useState('');
  const [selectedAccounts, setSelectedAccounts] = useState([]); // [] = Auto (all accounts)
  const [autoWakePoll, setAutoWakePoll] = useState(false);
  const [items, setItems] = useState([]);
  const [submitting, setSubmitting] = useState(false);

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
      onToast?.('Đã xóa Prompt mẫu.', 'info');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const toggleAccount = (accId) => {
    setSelectedAccounts((prev) =>
      prev.includes(accId) ? prev.filter((id) => id !== accId) : [...prev, accId]
    );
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

  // Mode 1: Pick multiple files -> each file becomes 1 separate command
  const handlePickFilesSeparate = async () => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = Array.isArray(selected) ? selected : [selected];
      const next = list.map((filePath, idx) => ({
        client_id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        files: [toMediaEntry(filePath)],
        prompt: globalPrompt,
        uploadStatus: 'idle',
        uploadMessage: '',
      }));
      setItems((prev) => [...prev, ...next]);
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  // Mode 2: Pick multiple files -> group ALL of them into 1 single command
  const handlePickFilesGrouped = async () => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = Array.isArray(selected) ? selected : [selected];
      if (!list.length) return;
      setItems((prev) => [
        ...prev,
        {
          client_id: `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          files: list.map(toMediaEntry),
          prompt: globalPrompt,
          uploadStatus: 'idle',
          uploadMessage: '',
        },
      ]);
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  // Add more images/videos into an existing command card
  const handleAddFilesToItem = async (clientId) => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = (Array.isArray(selected) ? selected : [selected]).map(toMediaEntry);
      setItems((prev) =>
        prev.map((it) => {
          if (it.client_id !== clientId) return it;
          const existingPaths = new Set(it.files.map((f) => f.path));
          const merged = [...it.files, ...list.filter((f) => !existingPaths.has(f.path))];
          return { ...it, files: merged };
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

  const handleAddTextOnly = () => {
    setItems((prev) => [
      ...prev,
      {
        client_id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        files: [],
        prompt: globalPrompt,
        uploadStatus: 'idle',
        uploadMessage: '',
      },
    ]);
  };

  const applyGlobalToAll = () => {
    setItems((prev) => prev.map((it) => ({ ...it, prompt: globalPrompt })));
    onToast?.('Đã áp dụng Prompt chung cho tất cả lệnh trong danh sách.', 'info');
  };

  const updateItemPrompt = (clientId, prompt) => {
    setItems((prev) => prev.map((it) => (it.client_id === clientId ? { ...it, prompt } : it)));
  };

  const removeItem = (clientId) => {
    setItems((prev) => prev.filter((it) => it.client_id !== clientId));
  };

  const handleSubmitBatch = async () => {
    if (!items.length) {
      onToast?.('Hãy thêm ít nhất 1 lệnh trước khi gửi.', 'warn');
      return;
    }
    const emptyPrompt = items.find((i) => !i.prompt.trim());
    if (emptyPrompt) {
      onToast?.('Có lệnh đang bị trống Prompt — hãy nhập mô tả yêu cầu.', 'warn');
      return;
    }

    setSubmitting(true);
    try {
      await onWakeBridge?.();

      if (autoWakePoll || bridgeStopped) {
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
                `Acc "${acc.name}" chưa có phiên Webview lưu trên app — đã copy sẵn câu bật lại Poll để bạn dán sang Chrome!`,
                'warn'
              );
            }
          } catch {
            // non-fatal
          }
        }
      }

      const payload = items.map((it) => ({
        client_id: it.client_id,
        prompt: it.prompt.trim(),
        file_paths: it.files.map((f) => f.path),
        allowed_accounts: selectedAccounts,
      }));
      const summary = await api.submitBatch(payload);
      if (summary.failed === 0) {
        onToast?.(
          `Đã gửi thành công ${summary.succeeded}/${summary.total} yêu cầu lên Bridge (${summary.batch_id})!`,
          'success'
        );
        setItems([]);
        onSubmitted?.();
      } else {
        onToast?.(
          `Hoàn tất gửi lô: ${summary.succeeded} thành công, ${summary.failed} lỗi. Kiểm tra chi tiết từng thẻ.`,
          'warn'
        );
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const totalFiles = items.reduce((sum, it) => sum + it.files.length, 0);

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-white">
            Tạo Yêu Cầu Hàng Loạt (Hỗ Trợ 1 Hoặc Nhiều Ảnh/Video Trên 1 Lệnh)
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Tạo nhanh mỗi file thành 1 lệnh riêng, HOẶC gộp nhiều ảnh/video vào chung 1 lệnh (và có thể bấm + Thêm file ngay trên từng thẻ).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handlePickFilesGrouped}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            title="Chọn nhiều ảnh/video để gộp tất cả vào chung 1 lệnh duy nhất"
          >
            <Layers className="w-4 h-4" /> + 1 Lệnh Nhiều Ảnh/Video
          </button>
          <button
            onClick={handlePickFilesSeparate}
            className="px-3.5 py-2 rounded-xl bg-[#16211c] hover:bg-emerald-900 border border-emerald-800 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            title="Chọn nhiều file và tách thành nhiều lệnh riêng (1 file = 1 lệnh)"
          >
            <Upload className="w-4 h-4" /> Tách Mỗi File = 1 Lệnh
          </button>
          <button
            onClick={handleAddTextOnly}
            className="px-3 py-2 rounded-xl bg-[#16211c] hover:bg-[#1e2d26] border border-emerald-900 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-4 h-4" /> Thêm Lệnh Trống
          </button>
        </div>
      </div>

      {/* Target Account Selector */}
      <div className="bg-[#121b17] border border-emerald-950 rounded-2xl p-3.5 flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-emerald-300 mr-1">Tài khoản chạy lô này:</span>
        <button
          type="button"
          onClick={() => setSelectedAccounts([])}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
            selectedAccounts.length === 0
              ? 'bg-emerald-600 text-white border-emerald-500'
              : 'bg-[#0d1210] text-slate-300 border-emerald-950 hover:border-emerald-700'
          }`}
        >
          Tự động (Tất cả acc)
        </button>

        {accounts.map((acc) => {
          const picked = selectedAccounts.includes(acc.id);
          return (
            <button
              key={acc.id}
              type="button"
              onClick={() => toggleAccount(acc.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition cursor-pointer ${
                picked
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : 'bg-[#0d1210] text-slate-300 border-emerald-950 hover:border-emerald-700'
              }`}
              title={`ID: ${acc.id}${acc.bootstrapped ? ' (Đã kích hoạt Poll)' : ' (Chưa setup Poll)'}`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  acc.bootstrapped ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {acc.name}
            </button>
          );
        })}

        {accounts.length === 0 && (
          <span className="text-[11px] text-slate-500">
            (Thêm tài khoản ở tab Tài Khoản Muse để chỉ định riêng từng acc)
          </span>
        )}

        <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoWakePoll || bridgeStopped}
            onChange={(e) => setAutoWakePoll(e.target.checked)}
            className="accent-emerald-500"
          />
          Gửi ngầm lệnh bật lại Poll cho acc đã chọn
        </label>
      </div>

      {/* Global Prompt Box + Saved Prompts Library */}
      <div className="bg-[#121b17] border border-emerald-950 rounded-2xl p-4 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold text-emerald-300">
            Prompt Chung Cho Cả Lô (tự điền khi thêm lệnh mới)
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSavePrompt((v) => !v)}
              className="text-[11px] px-2.5 py-1 rounded-lg bg-[#16211c] hover:bg-emerald-900 border border-emerald-800 text-emerald-200 font-bold flex items-center gap-1 cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" /> Lưu Prompt Này
            </button>
            {items.length > 0 && (
              <button
                type="button"
                onClick={applyGlobalToAll}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-950 hover:bg-emerald-900 text-emerald-300 font-bold flex items-center gap-1 cursor-pointer"
              >
                <CopyCheck className="w-3.5 h-3.5" /> Áp dụng cho tất cả ({items.length})
              </button>
            )}
          </div>
        </div>

        {showSavePrompt && (
          <div className="flex gap-2 items-center bg-[#0d1210] border border-emerald-800/70 rounded-xl p-2">
            <input
              type="text"
              value={promptTitle}
              onChange={(e) => setPromptTitle(e.target.value)}
              placeholder="Đặt tên ngắn cho Prompt mẫu (VD: Remake TikTok bán hàng)..."
              className="flex-1 bg-transparent text-xs text-white outline-none px-1.5"
            />
            <button
              type="button"
              onClick={handleSaveCurrentPrompt}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              Lưu
            </button>
            <button
              type="button"
              onClick={() => setShowSavePrompt(false)}
              className="px-2 py-1 rounded-lg text-slate-400 hover:text-white text-xs cursor-pointer"
            >
              Hủy
            </button>
          </div>
        )}

        <textarea
          rows={2}
          value={globalPrompt}
          onChange={(e) => setGlobalPrompt(e.target.value)}
          placeholder="Nhập nội dung yêu cầu chung cho Muse..."
          className="w-full bg-[#0d1210] border border-emerald-950 focus:border-emerald-500 rounded-xl p-3 text-xs text-slate-100 outline-none resize-none"
        />

        {prompts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-slate-400 font-semibold flex items-center gap-1 mr-1">
              <Bookmark className="w-3 h-3 text-emerald-400" /> Prompt đã lưu:
            </span>
            {prompts.map((p) => (
              <div
                key={p.id}
                className="inline-flex items-center rounded-lg bg-[#0d1210] border border-emerald-900/80 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => {
                    setGlobalPrompt(p.content);
                    onToast?.(`Đã nạp mẫu "${p.title}"`, 'info');
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-950 cursor-pointer max-w-[190px] truncate"
                  title={p.content}
                >
                  {p.title}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSavedPrompt(p.id)}
                  className="px-1.5 py-1 text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 cursor-pointer"
                  title="Xóa mẫu này"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Batch Items List */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1">
        {items.length === 0 ? (
          <div className="h-full min-h-[210px] border-2 border-dashed border-emerald-900/70 rounded-2xl bg-[#111916]/60 flex flex-col items-center justify-center text-center p-8 gap-3">
            <Upload className="w-10 h-10 text-emerald-500/70" />
            <div className="text-sm font-bold text-white">
              Chọn cách thêm Ảnh / Video đầu vào
            </div>
            <p className="text-xs text-slate-400 max-w-lg">
              Bạn có thể gộp nhiều ảnh/video (VD: ảnh nhân vật + nhiều ảnh sản phẩm + video mẫu) vào <strong>chung 1 lệnh</strong>, hoặc tách <strong>mỗi file thành 1 lệnh riêng</strong>.
            </p>
            <div className="flex flex-wrap gap-2 mt-1">
              <button
                onClick={handlePickFilesGrouped}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-4 h-4" /> Tạo 1 Lệnh Gồm Nhiều Ảnh/Video
              </button>
              <button
                onClick={handlePickFilesSeparate}
                className="px-4 py-2 rounded-xl bg-[#16211c] hover:bg-emerald-900 border border-emerald-800 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" /> Tách Mỗi File = 1 Lệnh Riêng
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pb-2">
            {items.map((item, idx) => (
              <div
                key={item.client_id}
                className="bg-[#121b17] border border-emerald-950 rounded-2xl p-3.5 flex flex-col gap-2.5"
              >
                {/* Card Header */}
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 text-[10px]">
                      Lệnh #{idx + 1}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {item.files.length > 0
                        ? `${item.files.length} file đính kèm`
                        : 'Chỉ Prompt (chưa đính kèm file)'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleAddFilesToItem(item.client_id)}
                      disabled={submitting}
                      className="px-2.5 py-1 rounded-lg bg-emerald-950 hover:bg-emerald-800 text-emerald-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      title="Đính kèm thêm ảnh hoặc video vào lệnh này"
                    >
                      <Plus className="w-3 h-3" /> Thêm Ảnh/Video
                    </button>
                    <button
                      onClick={() => removeItem(item.client_id)}
                      disabled={submitting}
                      className="p-1 rounded-lg hover:bg-rose-950/70 text-slate-400 hover:text-rose-300 cursor-pointer"
                      title="Xóa lệnh này"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Multi-File Thumbnails Strip */}
                {item.files.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {item.files.map((f) => (
                      <div
                        key={f.path}
                        className="relative w-20 h-20 shrink-0 rounded-xl bg-[#0b100e] border border-emerald-950 overflow-hidden group"
                        title={f.name}
                      >
                        {f.isVideo ? (
                          <video
                            src={api.toAssetUrl(f.path)}
                            className="w-full h-full object-cover"
                            muted
                          />
                        ) : (
                          <img
                            src={api.toAssetUrl(f.path)}
                            alt={f.name}
                            className="w-full h-full object-cover"
                          />
                        )}
                        <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] text-slate-200 px-1 py-0.5 truncate flex items-center gap-0.5">
                          {f.isVideo ? (
                            <Video className="w-2.5 h-2.5 text-sky-400 shrink-0" />
                          ) : (
                            <ImageIcon className="w-2.5 h-2.5 text-emerald-400 shrink-0" />
                          )}
                          <span className="truncate">{f.name}</span>
                        </span>
                        {!submitting && (
                          <button
                            onClick={() => handleRemoveFileFromItem(item.client_id, f.path)}
                            className="absolute top-1 right-1 w-4 h-4 rounded-full bg-black/80 hover:bg-rose-600 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition cursor-pointer"
                            title="Gỡ file này"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Individual Prompt */}
                <textarea
                  rows={2}
                  value={item.prompt}
                  onChange={(e) => updateItemPrompt(item.client_id, e.target.value)}
                  disabled={submitting}
                  className="w-full bg-[#0d1210] border border-emerald-950 focus:border-emerald-500 rounded-lg p-2 text-[11px] text-slate-200 outline-none resize-none"
                />

                {item.uploadStatus !== 'idle' && (
                  <div
                    className={`text-[11px] flex items-center gap-1.5 font-semibold ${
                      item.uploadStatus === 'queued'
                        ? 'text-emerald-400'
                        : item.uploadStatus === 'error'
                          ? 'text-rose-400'
                          : 'text-sky-300'
                    }`}
                  >
                    {item.uploadStatus === 'uploading' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    {item.uploadStatus === 'queued' && <CheckCircle2 className="w-3.5 h-3.5" />}
                    {item.uploadStatus === 'error' && <AlertCircle className="w-3.5 h-3.5" />}
                    <span className="truncate">{item.uploadMessage}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer Action */}
      <div className="shrink-0 pt-2 border-t border-emerald-950/80 flex items-center justify-between gap-3">
        <div className="text-xs text-slate-400">
          Tổng số lệnh: <strong className="text-white">{items.length}</strong> · Tổng file đính kèm:{' '}
          <strong className="text-emerald-300">{totalFiles}</strong>
        </div>
        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <button
              onClick={() => setItems([])}
              disabled={submitting}
              className="px-3.5 py-2.5 rounded-xl bg-[#16211c] hover:bg-[#1e2d26] text-slate-300 text-xs font-bold cursor-pointer"
            >
              Xóa danh sách
            </button>
          )}
          <button
            onClick={handleSubmitBatch}
            disabled={submitting || items.length === 0}
            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer transition shadow-lg shadow-emerald-950/40"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {submitting
              ? 'Đang đẩy lô lên Bridge...'
              : `Gửi ${items.length} Lệnh (${totalFiles} File) Lên Bridge`}
          </button>
        </div>
      </div>
    </div>
  );
}
