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
} from 'lucide-react';
import { api } from '../api.js';

const STATUS_META = {
  pending: {
    label: 'Đang chờ Muse',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    icon: Clock,
  },
  processing: {
    label: 'Muse đang xử lý',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    icon: Loader2,
    spin: true,
  },
  done: {
    label: 'Hoàn thành',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    icon: CheckCircle2,
  },
  failed: {
    label: 'Thất bại',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    icon: XCircle,
  },
};

export default function LiveMonitorTab({ commands, counts, accounts = [], outputDir, onRefresh, onToast }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [retryingId, setRetryingId] = useState('');

  const accountNameById = (id) => {
    const found = accounts.find((a) => a.id === id);
    return found ? found.name : id;
  };

  const filtered = (commands || []).filter((cmd) => {
    const matchStatus = filter === 'all' || cmd.status === filter;
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      (cmd.text || '').toLowerCase().includes(q) ||
      (cmd.id || '').toLowerCase().includes(q) ||
      (cmd.batch_id || '').toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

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
      .flatMap((c) => (c.files || []).filter((f) => f.direction === 'output'));
    if (!outputs.length) {
      onToast?.('Không có file kết quả nào trong danh sách hiện tại.', 'warn');
      return;
    }
    let ok = 0;
    for (const f of outputs) {
      try {
        await api.downloadOutput(f.download_url, f.filename);
        ok++;
      } catch {
        // continue
      }
    }
    onToast?.(`Đã tải về ${ok}/${outputs.length} file kết quả!`, 'success');
  };

  const handleRetry = async (cmd) => {
    setRetryingId(cmd.id);
    try {
      await api.submitBatch([
        {
          client_id: `retry_${Date.now()}`,
          prompt: cmd.text,
          file_path: null,
        },
      ]);
      await onRefresh?.();
      onToast?.(`Đã đưa yêu cầu #${cmd.id} vào lại hàng đợi!`, 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setRetryingId('');
    }
  };

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-white">
            Kết Quả Đang Chạy & Xem Trước Trực Quan
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Tự động đồng bộ từ Bridge Server — theo dõi tiến độ từng lệnh và xem trước ảnh/video ngay khi Muse hoàn thành.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleDownloadAllDone}
            className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Tải Tất Cả Đã Xong
          </button>
          {outputDir && (
            <button
              onClick={() => api.openLocalPath(outputDir).catch(() => {})}
              className="px-3 py-2 rounded-xl bg-[#16211c] hover:bg-[#1e2d26] border border-emerald-900 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Mở Thư Mục
            </button>
          )}
          <button
            onClick={onRefresh}
            className="px-3 py-2 rounded-xl bg-[#16211c] hover:bg-[#1e2d26] border border-emerald-900 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Làm mới
          </button>
        </div>
      </div>

      {/* Summary Cards + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `Tất cả (${commands.length})` },
            { id: 'pending', label: `Đang chờ (${counts.pending})` },
            { id: 'processing', label: `Đang chạy (${counts.processing})` },
            { id: 'done', label: `Hoàn thành (${counts.done})` },
            { id: 'failed', label: `Lỗi (${counts.failed})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                filter === tab.id
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : 'bg-[#121b17] text-slate-300 border-emerald-950 hover:border-emerald-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-64">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo prompt / ID / batch..."
            className="w-full bg-[#121b17] border border-emerald-950 focus:border-emerald-500 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-100 outline-none"
          />
        </div>
      </div>

      {/* Live Cards Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1">
        {filtered.length === 0 ? (
          <div className="h-full min-h-[220px] bg-[#111916] border border-emerald-950 rounded-2xl flex flex-col items-center justify-center text-center p-8 text-slate-400">
            <Clock className="w-9 h-9 text-emerald-700 mb-2" />
            <div className="text-sm font-bold text-white">Chưa có yêu cầu nào</div>
            <p className="text-xs mt-1">
              Sang tab <strong>Tạo Hàng Loạt</strong> để đẩy ảnh/video lên Bridge Server.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4 pb-4">
            {filtered.map((cmd) => {
              const meta = STATUS_META[cmd.status] || STATUS_META.pending;
              const Icon = meta.icon;
              const inputFiles = (cmd.files || []).filter((f) => f.direction === 'input');
              const outputFiles = (cmd.files || []).filter((f) => f.direction === 'output');

              return (
                <div
                  key={cmd.id}
                  className="bg-[#121b17] border border-emerald-950 rounded-2xl p-4 flex flex-col gap-3"
                >
                  {/* Top meta */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-white flex items-center gap-1.5">
                        <span className="font-mono text-emerald-400">#{cmd.id}</span>
                        {cmd.batch_id && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950 text-slate-300">
                            {cmd.batch_id}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {new Date(cmd.created_at).toLocaleString('vi-VN')}
                      </div>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold border inline-flex items-center gap-1 shrink-0 ${meta.badge}`}
                    >
                      <Icon className={`w-3 h-3 ${meta.spin ? 'animate-spin' : ''}`} />
                      {meta.label}
                    </span>
                  </div>

                  {/* Prompt */}
                  <div className="text-xs text-slate-200 bg-[#0d1210] border border-emerald-950/80 rounded-xl p-2.5 line-clamp-3">
                    {cmd.text}
                  </div>

                  {/* Output Media Preview */}
                  {outputFiles.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <div className="text-[11px] font-bold text-emerald-400">
                        Kết quả từ Muse ({outputFiles.length})
                      </div>
                      {outputFiles.map((file) => {
                        const isVid =
                          file.content_type?.startsWith('video/') ||
                          /\.(mp4|mov|webm)$/i.test(file.filename);
                        const isImg =
                          file.content_type?.startsWith('image/') ||
                          /\.(jpg|jpeg|png|webp)$/i.test(file.filename);

                        return (
                          <div
                            key={file.file_id}
                            className="rounded-xl overflow-hidden bg-black border border-emerald-900/60"
                          >
                            {isVid ? (
                              <video
                                src={file.download_url}
                                controls
                                preload="metadata"
                                className="w-full max-h-60 object-contain"
                              />
                            ) : isImg ? (
                              <img
                                src={file.download_url}
                                alt={file.filename}
                                className="w-full max-h-60 object-contain"
                              />
                            ) : null}

                            <div className="p-2 bg-[#0d1210] flex items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-300 truncate">
                                {file.filename}
                              </span>
                              <button
                                onClick={() => handleDownloadFile(file)}
                                disabled={downloadingId === file.file_id}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                              >
                                {downloadingId === file.file_id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Download className="w-3 h-3" />
                                )}
                                Tải về
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Input Preview (compact when waiting/processing) */}
                  {outputFiles.length === 0 && inputFiles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 bg-[#0d1210] border border-emerald-950/60 rounded-xl p-2">
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-bold shrink-0">
                        Input ({inputFiles.length})
                      </span>
                      <span className="truncate">
                        {inputFiles.map((f) => f.filename).join(', ')}
                      </span>
                    </div>
                  )}

                  {/* Muse Text Result / Error */}
                  {cmd.result && (
                    <div
                      className={`text-[11px] rounded-xl p-2.5 border ${
                        cmd.status === 'failed'
                          ? 'bg-rose-950/40 border-rose-900/60 text-rose-200'
                          : 'bg-emerald-950/30 border-emerald-900/50 text-emerald-200'
                      }`}
                    >
                      <strong>Muse: </strong>
                      {cmd.result}
                    </div>
                  )}

                  {/* Footer actions */}
                  <div className="mt-auto pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>
                        {cmd.claimed_at
                          ? `Claim: ${new Date(cmd.claimed_at).toLocaleTimeString('vi-VN')}`
                          : 'Chờ Muse poll...'}
                      </span>
                      {cmd.claimed_by && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-950/70 border border-sky-800/60 text-sky-300 font-semibold">
                          Acc: {accountNameById(cmd.claimed_by)}
                        </span>
                      )}
                      {!cmd.claimed_by && cmd.allowed_accounts?.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-950/70 border border-emerald-800/60 text-emerald-300 font-semibold">
                          Chỉ định: {cmd.allowed_accounts.map(accountNameById).join(', ')}
                        </span>
                      )}
                    </div>
                    {cmd.status === 'failed' && (
                      <button
                        onClick={() => handleRetry(cmd)}
                        disabled={retryingId === cmd.id}
                        className="px-2.5 py-1 rounded-lg bg-[#16211c] hover:bg-emerald-900 text-emerald-300 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> Chạy lại
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
