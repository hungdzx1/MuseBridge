import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Terminal,
  Play,
  Square,
  RotateCw,
  Trash2,
  Copy,
  Search,
  AlertTriangle,
  ArrowDownToLine,
  Server,
  Cpu,
  Sparkles,
  CheckCircle2,
  Loader2,
  XCircle,
} from 'lucide-react';
import { api } from '../api.js';

const SERVICE_META = {
  bridge: {
    label: 'Bridge Server',
    port: 8080,
    icon: Server,
    desc: 'Rust API + SQLite + Local File Storage',
  },
  muse2api: {
    label: 'Muse2API',
    port: 18610,
    icon: Cpu,
    desc: 'Python + Chrome (Tạo Ảnh & Video Muse)',
  },
  flow2api: {
    label: 'Flow2API',
    port: 8000,
    icon: Sparkles,
    desc: 'Python (Google Flow / Veo / Imagen)',
  },
};

const SERVICE_ORDER = ['bridge', 'muse2api', 'flow2api'];

function statusBadge(status) {
  switch (status) {
    case 'running':
      return {
        dot: 'bg-emerald-500',
        text: 'text-emerald-700',
        bg: 'bg-emerald-50 border-emerald-200',
        label: 'Đang chạy',
        Icon: CheckCircle2,
      };
    case 'starting':
      return {
        dot: 'bg-amber-400 animate-pulse',
        text: 'text-amber-800',
        bg: 'bg-amber-50 border-amber-200',
        label: 'Đang khởi động',
        Icon: Loader2,
      };
    case 'error':
      return {
        dot: 'bg-rose-500',
        text: 'text-rose-700',
        bg: 'bg-rose-50 border-rose-200',
        label: 'Lỗi',
        Icon: XCircle,
      };
    default:
      return {
        dot: 'bg-zinc-400',
        text: 'text-zinc-600',
        bg: 'bg-zinc-100 border-zinc-200',
        label: 'Đã dừng',
        Icon: Square,
      };
  }
}

export default function LogsTab({ servicesStatus = [], onRefreshStatus, onToast }) {
  const [activeService, setActiveService] = useState('bridge');
  const [logsByService, setLogsByService] = useState({
    bridge: [],
    muse2api: [],
    flow2api: [],
  });
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'errors'
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const bottomRef = useRef(null);

  // Initial load of logs for all 3 services
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const results = await Promise.all(
          SERVICE_ORDER.map(async (sid) => {
            const list = await api.getServiceLogs(sid).catch(() => []);
            return [sid, list || []];
          })
        );
        if (!mounted) return;
        setLogsByService(Object.fromEntries(results));
        onRefreshStatus?.();
      } catch {
        // ignore outside Tauri
      }
    })();

    let unlistenLog = null;
    api
      .onServiceLog((payload) => {
        if (!payload?.service || !payload?.entry) return;
        setLogsByService((prev) => {
          const cur = prev[payload.service] || [];
          const next = cur.length >= 1500 ? [...cur.slice(-1499), payload.entry] : [...cur, payload.entry];
          return { ...prev, [payload.service]: next };
        });
      })
      .then((fn) => {
        unlistenLog = fn;
      })
      .catch(() => {});

    return () => {
      mounted = false;
      if (typeof unlistenLog === 'function') unlistenLog();
    };
  }, [onRefreshStatus]);

  const statusMap = useMemo(() => {
    const map = {};
    for (const s of servicesStatus) {
      map[s.id] = s;
    }
    return map;
  }, [servicesStatus]);

  const currentStatus = statusMap[activeService] || {
    id: activeService,
    name: SERVICE_META[activeService]?.label || activeService,
    status: 'stopped',
    pid: null,
    port: SERVICE_META[activeService]?.port || 0,
    message: 'Chưa khởi chạy',
  };

  const currentLogs = logsByService[activeService] || [];

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return currentLogs.filter((entry) => {
      if (filterMode === 'errors' && entry.level !== 'error' && entry.level !== 'warn') {
        return false;
      }
      if (q && !entry.line.toLowerCase().includes(q) && !entry.ts.includes(q)) {
        return false;
      }
      return true;
    });
  }, [currentLogs, filterMode, search]);

  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'auto' });
    }
  }, [filteredLogs.length, activeService, autoScroll]);

  const runAction = async (key, fn, okMsg) => {
    setBusyAction(key);
    try {
      await fn();
      await onRefreshStatus?.();
      if (okMsg) onToast?.(okMsg, 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleClear = async () => {
    try {
      await api.clearServiceLogs(activeService);
      setLogsByService((prev) => ({ ...prev, [activeService]: [] }));
      onToast?.(`Đã xóa log của ${SERVICE_META[activeService].label}`, 'info');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleCopy = async () => {
    const text = filteredLogs
      .map((e) => `[${e.ts}] [${e.stream}] ${e.line}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onToast?.(`Đã copy ${filteredLogs.length} dòng log!`, 'success');
    } catch {
      onToast?.('Không thể copy vào clipboard', 'error');
    }
  };

  const errorCountFor = (sid) =>
    (logsByService[sid] || []).filter((e) => e.level === 'error').length;

  const curBadge = statusBadge(currentStatus.status);

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950 flex items-center gap-2">
            <Terminal className="w-6 h-6" /> Logs & Dịch Vụ Local
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Theo dõi realtime stdout/stderr và điều khiển trực tiếp 3 dịch vụ chạy ngầm trên máy (tự tắt sạch khi đóng app).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() =>
              runAction(
                'start_all',
                () => api.startAllLocalServices(),
                'Đã gửi lệnh khởi động cả 3 dịch vụ Local!'
              )
            }
            className="px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busyAction === 'start_all' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            Khởi động tất cả
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() =>
              runAction(
                'stop_all',
                () => api.stopAllLocalServices(),
                'Đã dừng toàn bộ dịch vụ Local & Chrome ngầm!'
              )
            }
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 border border-zinc-200 hover:border-rose-300 text-zinc-800 hover:text-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busyAction === 'stop_all' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Square className="w-3.5 h-3.5" />
            )}
            Dừng tất cả
          </button>
        </div>
      </div>

      {/* 3 Sub-tabs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 shrink-0">
        {SERVICE_ORDER.map((sid) => {
          const meta = SERVICE_META[sid];
          const Icon = meta.icon;
          const st = statusMap[sid] || { status: 'stopped', pid: null, message: 'Chưa khởi chạy' };
          const b = statusBadge(st.status);
          const active = activeService === sid;
          const errs = errorCountFor(sid);
          const count = (logsByService[sid] || []).length;

          return (
            <button
              key={sid}
              type="button"
              onClick={() => setActiveService(sid)}
              className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                active
                  ? 'bg-zinc-950 text-white border-zinc-950 shadow-sm'
                  : 'bg-[#FAFAFA] hover:bg-zinc-100 text-zinc-900 border-zinc-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${b.dot}`} />
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-extrabold truncate">{meta.label}</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                      active ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-200/80 text-zinc-600'
                    }`}
                  >
                    :{meta.port}
                  </span>
                </div>
                {errs > 0 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-500 text-white shrink-0">
                    {errs} lỗi
                  </span>
                )}
              </div>

              <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                <span className={`truncate ${active ? 'text-zinc-300' : 'text-zinc-500'}`}>
                  {st.message || meta.desc}
                </span>
                <span className={`shrink-0 font-mono text-[10px] ${active ? 'text-zinc-400' : 'text-zinc-400'}`}>
                  {count} dòng
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Service Controls & Filter Bar */}
      <div className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold ${curBadge.bg} ${curBadge.text}`}
          >
            <span className={`w-2 h-2 rounded-full ${curBadge.dot}`} />
            {curBadge.label}
            {currentStatus.pid ? ` · PID ${currentStatus.pid}` : ''}
          </span>

          <button
            type="button"
            disabled={Boolean(busyAction) || currentStatus.status === 'running' || currentStatus.status === 'starting'}
            onClick={() =>
              runAction(
                `start_${activeService}`,
                () => api.startLocalService(activeService),
                `Đang khởi động ${SERVICE_META[activeService].label}...`
              )
            }
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Play className="w-3 h-3" /> Bật
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction) || currentStatus.status === 'stopped'}
            onClick={() =>
              runAction(
                `stop_${activeService}`,
                () => api.stopLocalService(activeService),
                `Đã dừng ${SERVICE_META[activeService].label}`
              )
            }
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-zinc-200 hover:border-rose-300 text-zinc-800 hover:text-rose-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Square className="w-3 h-3" /> Dừng
          </button>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() =>
              runAction(
                `restart_${activeService}`,
                () => api.restartLocalService(activeService),
                `Đang khởi động lại ${SERVICE_META[activeService].label}...`
              )
            }
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <RotateCw className={`w-3 h-3 ${busyAction === `restart_${activeService}` ? 'animate-spin' : ''}`} />
            Restart
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm trong log..."
              className="pl-8 pr-2.5 py-1.5 rounded-lg bg-white border border-zinc-200 focus:border-zinc-900 text-[11px] text-zinc-900 outline-none w-44"
            />
          </div>

          {/* Error filter */}
          <button
            type="button"
            onClick={() => setFilterMode((m) => (m === 'all' ? 'errors' : 'all'))}
            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
              filterMode === 'errors'
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            Chỉ Lỗi/Warn
          </button>

          {/* Auto-scroll */}
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
              autoScroll
                ? 'bg-zinc-900 text-white border-zinc-900'
                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100'
            }`}
          >
            <ArrowDownToLine className="w-3 h-3" />
            Tự cuộn
          </button>

          {/* Copy */}
          <button
            type="button"
            onClick={handleCopy}
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <Copy className="w-3 h-3" /> Copy
          </button>

          {/* Clear */}
          <button
            type="button"
            onClick={handleClear}
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" /> Xóa
          </button>
        </div>
      </div>

      {/* Terminal Output */}
      <div className="flex-1 min-h-0 bg-[#0B0C0E] border border-zinc-800 rounded-2xl p-4 overflow-y-auto font-mono text-[11.5px] leading-relaxed select-text">
        {filteredLogs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-2">
            <Terminal className="w-7 h-7 opacity-40" />
            <div className="text-xs font-medium">
              {currentLogs.length === 0
                ? `Chưa có log nào từ ${SERVICE_META[activeService].label}.`
                : 'Không có dòng log nào khớp bộ lọc hiện tại.'}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {filteredLogs.map((entry, idx) => {
              const colorClass =
                entry.level === 'error'
                  ? 'text-rose-400'
                  : entry.level === 'warn'
                    ? 'text-amber-300'
                    : entry.level === 'system'
                      ? 'text-sky-400'
                      : 'text-zinc-200';
              return (
                <div key={`${entry.ts}-${idx}`} className="flex gap-2.5 break-all hover:bg-white/5 px-1.5 py-0.5 rounded">
                  <span className="text-zinc-500 shrink-0 select-none">{entry.ts}</span>
                  <span className={`whitespace-pre-wrap ${colorClass}`}>{entry.line}</span>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </div>
  );
}
