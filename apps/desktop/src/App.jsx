import React, { useState, useEffect, useCallback } from 'react';
import {
  Layers,
  Activity,
  Users,
  Settings,
  Wifi,
  WifiOff,
  Sparkles,
  PowerOff,
  Power,
} from 'lucide-react';
import { api } from './api.js';
import BatchCreateTab from './tabs/BatchCreateTab.jsx';
import LiveMonitorTab from './tabs/LiveMonitorTab.jsx';
import AccountsTab from './tabs/AccountsTab.jsx';
import SettingsTab from './tabs/SettingsTab.jsx';

const TABS = [
  { id: 'batch', label: 'Tạo Hàng Loạt', icon: Layers },
  { id: 'monitor', label: 'Kết Quả Đang Chạy', icon: Activity },
  { id: 'accounts', label: 'Tài Khoản Muse', icon: Users },
  { id: 'settings', label: 'Cài Đặt Bridge', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('batch');
  const [settings, setSettings] = useState({
    bridge_url: 'http://127.0.0.1:8080',
    bridge_token: '',
    output_dir: '',
    poll_interval_sec: 6,
    default_muse_url: 'https://muse.ai',
  });
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [bridgeControl, setBridgeControl] = useState({ active: true, stop_poll: false });
  const [commands, setCommands] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [prompts, setPrompts] = useState([]);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type, id: Date.now() });
    setTimeout(() => {
      setToast((prev) => (prev && prev.message === message ? null : prev));
    }, 4000);
  }, []);

  const refreshHealth = useCallback(async (url) => {
    if (!url) return setBridgeOnline(false);
    try {
      const h = await api.checkHealth(url);
      setBridgeOnline(Boolean(h?.ok));
    } catch {
      setBridgeOnline(false);
    }
  }, []);

  const refreshCommands = useCallback(async () => {
    try {
      const list = await api.listCommands(null);
      setCommands(list || []);
      setBridgeOnline(true);
    } catch {
      // ignore if token/url not configured yet
    }
  }, []);

  const refreshAccounts = useCallback(async () => {
    try {
      const list = await api.listAccounts();
      setAccounts(list || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const s = await api.getSettings();
        setSettings(s);
        await refreshHealth(s.bridge_url);
        if (s.bridge_token) {
          await refreshCommands();
        }
        await refreshAccounts();
        const prms = await api.listPrompts().catch(() => []);
        setPrompts(prms || []);
      } catch {
        // running outside tauri preview
      }
    })();
  }, [refreshHealth, refreshCommands, refreshAccounts]);

  // Auto-poll GET /commands for live monitor + 60s heartbeat to keep Bridge active while app is open
  useEffect(() => {
    if (!settings.bridge_url || !settings.bridge_token) return;
    api
      .bridgeHeartbeat()
      .then((st) => {
        if (st) setBridgeControl(st);
      })
      .catch(() => {});

    const ms = Math.max(2, Number(settings.poll_interval_sec) || 6) * 1000;
    const pollTimer = setInterval(refreshCommands, ms);
    const hbTimer = setInterval(() => {
      if (!bridgeControl.stop_poll) {
        api
          .bridgeHeartbeat()
          .then((st) => {
            if (st) setBridgeControl(st);
          })
          .catch(() => {});
      }
    }, 60000);

    return () => {
      clearInterval(pollTimer);
      clearInterval(hbTimer);
    };
  }, [settings.bridge_url, settings.bridge_token, settings.poll_interval_sec, bridgeControl.stop_poll, refreshCommands]);

  const handleStopAllPoll = async () => {
    try {
      const st = await api.bridgeStopAll();
      setBridgeControl(st);
      showToast(
        'Đã phát lệnh TẮT HẲN LỊCH POLL cho toàn bộ tài khoản Muse! Khi nào muốn chạy lại hãy bấm "Bật lại Bridge" hoặc đánh thức từng acc.',
        'warn'
      );
    } catch (err) {
      showToast(String(err), 'error');
    }
  };

  const handleResumeBridge = async () => {
    try {
      const st = await api.bridgeHeartbeat();
      setBridgeControl(st);
      showToast('Đã bật lại trạng thái hoạt động cho Bridge Server!', 'success');
    } catch (err) {
      showToast(String(err), 'error');
    }
  };

  const counts = {
    pending: commands.filter((c) => c.status === 'pending').length,
    processing: commands.filter((c) => c.status === 'processing').length,
    done: commands.filter((c) => c.status === 'done').length,
    failed: commands.filter((c) => c.status === 'failed').length,
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0d1210] text-slate-100 overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 shrink-0 border-b border-emerald-950/80 bg-[#111916] px-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-extrabold tracking-tight text-white">
              Muse Bridge Studio
            </div>
            <div className="text-[11px] text-emerald-300/60">
              Rust Bridge · Tauri v2 · Batch & Live Monitor
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <div className="hidden md:flex items-center gap-2 bg-[#0d1210] border border-emerald-950 rounded-xl px-3 py-1.5">
            <span className="text-amber-300 font-bold">{counts.pending} chờ</span>
            <span className="text-slate-600">·</span>
            <span className="text-sky-300 font-bold">{counts.processing} đang chạy</span>
            <span className="text-slate-600">·</span>
            <span className="text-emerald-400 font-bold">{counts.done} xong</span>
          </div>

          {bridgeControl.stop_poll ? (
            <button
              onClick={handleResumeBridge}
              className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 font-bold flex items-center gap-1.5 cursor-pointer transition"
              title="Bật lại trạng thái hoạt động cho Bridge Server"
            >
              <Power className="w-3.5 h-3.5" /> Bật lại Bridge
            </button>
          ) : (
            <button
              onClick={handleStopAllPoll}
              className="px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 font-bold flex items-center gap-1.5 cursor-pointer transition"
              title="Gửi lệnh stop_poll để toàn bộ tài khoản Muse tự hủy lịch quét khi bạn nghỉ lâu"
            >
              <PowerOff className="w-3.5 h-3.5" /> Tắt hẳn Poll
            </button>
          )}

          <button
            onClick={() => refreshHealth(settings.bridge_url)}
            className={`px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1.5 cursor-pointer transition ${
              bridgeOnline
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
            title={settings.bridge_url}
          >
            {bridgeOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {bridgeOnline ? 'Bridge Online' : 'Bridge Offline'}
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* Sidebar */}
        <aside className="w-56 shrink-0 border-r border-emerald-950/80 bg-[#101714] p-3 flex flex-col gap-1.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            const badge =
              tab.id === 'monitor' && counts.pending + counts.processing > 0
                ? counts.pending + counts.processing
                : tab.id === 'accounts' && accounts.length > 0
                  ? accounts.length
                  : null;

            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`w-full px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-emerald-950/60 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  {tab.label}
                </span>
                {badge !== null && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                      active ? 'bg-white/20 text-white' : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}

          <div className="mt-auto p-3 rounded-xl bg-[#0d1210] border border-emerald-950 text-[11px] text-slate-400 leading-relaxed">
            <div className="font-bold text-emerald-300 mb-1">Luồng hoạt động</div>
            1. Kết nối Bridge Server<br />
            2. Setup Poll 1 lần / Acc Muse<br />
            3. Kéo thả hàng loạt file → Gửi<br />
            4. Theo dõi & tải về ở Live Monitor
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 min-w-0 min-h-0 p-5 overflow-hidden">
          {activeTab === 'batch' && (
            <BatchCreateTab
              accounts={accounts}
              prompts={prompts}
              onPromptsChange={setPrompts}
              bridgeUrl={settings.bridge_url}
              bridgeStopped={bridgeControl.stop_poll}
              onWakeBridge={handleResumeBridge}
              onSubmitted={() => {
                refreshCommands();
                setActiveTab('monitor');
              }}
              onToast={showToast}
            />
          )}

          {activeTab === 'monitor' && (
            <LiveMonitorTab
              commands={commands}
              counts={counts}
              accounts={accounts}
              prompts={prompts}
              onPromptsChange={setPrompts}
              outputDir={settings.output_dir}
              onRefresh={refreshCommands}
              onToast={showToast}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsTab
              accounts={accounts}
              settings={settings}
              onRefresh={refreshAccounts}
              onToast={showToast}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              settings={settings}
              onSaved={(next) => {
                setSettings(next);
                refreshHealth(next.bridge_url);
                refreshCommands();
              }}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-md px-4 py-3 rounded-xl border text-xs font-bold shadow-xl ${
            toast.type === 'success'
              ? 'bg-emerald-950 border-emerald-500/50 text-emerald-200'
              : toast.type === 'error'
                ? 'bg-rose-950 border-rose-500/50 text-rose-200'
                : toast.type === 'warn'
                  ? 'bg-amber-950 border-amber-500/50 text-amber-200'
                  : 'bg-slate-900 border-slate-700 text-slate-200'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
