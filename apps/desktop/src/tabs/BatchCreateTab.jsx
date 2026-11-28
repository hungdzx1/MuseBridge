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
} from 'lucide-react';
import { api } from '../api.js';

function isVideoFile(name = '') {
  return /\.(mp4|mov|webm|mkv)$/i.test(name);
}

export default function BatchCreateTab({
  accounts = [],
  bridgeUrl = '',
  bridgeStopped = false,
  onWakeBridge,
  onSubmitted,
  onToast,
}) {
  const [globalPrompt, setGlobalPrompt] = useState(
    'Remake video/ảnh này thành phiên bản chất lượng cao, ánh sáng đẹp tự nhiên, giữ đúng sản phẩm và bố cục.'
  );
  const [selectedAccounts, setSelectedAccounts] = useState([]); // [] = Auto (all accounts)
  const [autoWakePoll, setAutoWakePoll] = useState(false);
  const [items, setItems] = useState([]);
  const [submitting, setSubmitting] = useState(false);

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

  const handlePickFiles = async () => {
    try {
      const selected = await api.pickMediaFiles();
      if (!selected) return;
      const list = Array.isArray(selected) ? selected : [selected];
      const next = list.map((filePath, idx) => {
        const name = filePath.split(/[\\/]/).pop() || `file_${idx + 1}`;
        return {
          client_id: `item_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          file_path: filePath,
          name,
          isVideo: isVideoFile(name),
          prompt: globalPrompt,
          uploadStatus: 'idle',
          uploadMessage: '',
        };
      });
      setItems((prev) => [...prev, ...next]);
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleAddTextOnly = () => {
    setItems((prev) => [
      ...prev,
      {
        client_id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file_path: null,
        name: 'Chỉ Prompt (không đính kèm file)',
        isVideo: false,
        prompt: globalPrompt,
        uploadStatus: 'idle',
        uploadMessage: '',
      },
    ]);
  };

  const applyGlobalToAll = () => {
    setItems((prev) => prev.map((it) => ({ ...it, prompt: globalPrompt })));
    onToast?.('Đã áp dụng Prompt chung cho tất cả mục trong danh sách.', 'info');
  };

  const updateItemPrompt = (clientId, prompt) => {
    setItems((prev) => prev.map((it) => (it.client_id === clientId ? { ...it, prompt } : it)));
  };

  const removeItem = (clientId) => {
    setItems((prev) => prev.filter((it) => it.client_id !== clientId));
  };

  const handleSubmitBatch = async () => {
    if (!items.length) {
      onToast?.('Hãy chọn ít nhất 1 ảnh/video (hoặc thêm yêu cầu text).', 'warn');
      return;
    }
    const emptyPrompt = items.find((i) => !i.prompt.trim());
    if (emptyPrompt) {
      onToast?.(`Mục "${emptyPrompt.name}" đang thiếu Prompt.`, 'warn');
      return;
    }

    setSubmitting(true);
    try {
      // Ensure Bridge Server is awake before queueing
      await onWakeBridge?.();

      // Optionally wake selected account(s) silently via saved Webview profile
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
            // non-fatal, continue submitting batch
          }
        }
      }

      const payload = items.map((it) => ({
        client_id: it.client_id,
        prompt: it.prompt.trim(),
        file_path: it.file_path,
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

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-white">
            Tạo Yêu Cầu Hàng Loạt (1 Đầu Vào = 1 Yêu Cầu)
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Chọn nhiều ảnh/video cùng lúc → đặt Prompt chung hoặc sửa riêng từng mục → đẩy thẳng lên Bridge Server để các acc Muse tự chia nhau xử lý.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handlePickFiles}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
          >
            <Upload className="w-4 h-4" /> Chọn Nhiều Ảnh / Video
          </button>
          <button
            onClick={handleAddTextOnly}
            className="px-3 py-2 rounded-xl bg-[#16211c] hover:bg-[#1e2d26] border border-emerald-900 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-4 h-4" /> Thêm Yêu Cầu Text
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

      {/* Global Prompt Box */}
      <div className="bg-[#121b17] border border-emerald-950 rounded-2xl p-4 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-bold text-emerald-300">
            Prompt Chung Cho Cả Lô (tự điền khi thêm file mới)
          </label>
          {items.length > 0 && (
            <button
              onClick={applyGlobalToAll}
              className="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-950 hover:bg-emerald-900 text-emerald-300 font-bold flex items-center gap-1 cursor-pointer"
            >
              <CopyCheck className="w-3.5 h-3.5" /> Áp dụng cho tất cả ({items.length})
            </button>
          )}
        </div>
        <textarea
          rows={2}
          value={globalPrompt}
          onChange={(e) => setGlobalPrompt(e.target.value)}
          placeholder="Nhập nội dung yêu cầu chung cho Muse..."
          className="w-full bg-[#0d1210] border border-emerald-950 focus:border-emerald-500 rounded-xl p-3 text-xs text-slate-100 outline-none resize-none"
        />
      </div>

      {/* Batch Items List */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1">
        {items.length === 0 ? (
          <div
            onClick={handlePickFiles}
            className="h-full min-h-[220px] border-2 border-dashed border-emerald-900/70 hover:border-emerald-600/70 rounded-2xl bg-[#111916]/60 flex flex-col items-center justify-center text-center p-8 cursor-pointer transition"
          >
            <Upload className="w-10 h-10 text-emerald-500/70 mb-3" />
            <div className="text-sm font-bold text-white">
              Bấm để chọn hàng loạt Ảnh hoặc Video đầu vào
            </div>
            <p className="text-xs text-slate-400 mt-1 max-w-md">
              Mỗi ảnh (.jpg, .png, .webp) hoặc video (.mp4, .mov, .webm) sẽ tự động tạo thành 1 yêu cầu độc lập trên Bridge Server.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pb-2">
            {items.map((item, idx) => (
              <div
                key={item.client_id}
                className="bg-[#121b17] border border-emerald-950 rounded-2xl p-3.5 flex gap-3"
              >
                {/* Thumbnail */}
                <div className="w-24 h-24 shrink-0 rounded-xl bg-[#0b100e] border border-emerald-950 overflow-hidden flex items-center justify-center">
                  {item.file_path ? (
                    item.isVideo ? (
                      <video
                        src={api.toAssetUrl(item.file_path)}
                        className="w-full h-full object-cover"
                        muted
                      />
                    ) : (
                      <img
                        src={api.toAssetUrl(item.file_path)}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    )
                  ) : (
                    <ImageIcon className="w-6 h-6 text-slate-600" />
                  )}
                </div>

                {/* Details & Individual Prompt */}
                <div className="flex-1 min-w-0 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-white flex items-center gap-1.5 truncate">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 text-[10px]">
                        #{idx + 1}
                      </span>
                      {item.isVideo ? (
                        <Video className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="truncate">{item.name}</span>
                    </div>
                    <button
                      onClick={() => removeItem(item.client_id)}
                      disabled={submitting}
                      className="p-1 rounded-lg hover:bg-rose-950/70 text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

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
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer Action */}
      <div className="shrink-0 pt-2 border-t border-emerald-950/80 flex items-center justify-between gap-3">
        <div className="text-xs text-slate-400">
          Tổng số yêu cầu trong lô: <strong className="text-white">{items.length}</strong>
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
              : `Gửi ${items.length} Yêu Cầu Lên Bridge Server`}
          </button>
        </div>
      </div>
    </div>
  );
}
