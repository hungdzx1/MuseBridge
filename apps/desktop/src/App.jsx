import React, { useState, useEffect, useCallback } from 'react';
import {
  Layers,
  Clock,
  Users,
  Settings,
  Wifi,
  WifiOff,
  PowerOff,
  Power,
  Bell,
  Zap,
  Inbox,
  PlayCircle,
  CheckCircle2,
  Eye,
  Sun,
  Moon,
  Sparkles,
  GitBranch,
  Image as ImageIcon,
  Film,
  Terminal,
} from 'lucide-react';
import { api } from './api.js';
import ImageToVideoPipelineTab from './tabs/ImageToVideoPipelineTab.jsx';
import SingleStagePipelineTab from './tabs/SingleStagePipelineTab.jsx';
import LiveMonitorTab from './tabs/LiveMonitorTab.jsx';
import AccountsTab from './tabs/AccountsTab.jsx';
import FlowAccountsTab from './tabs/FlowAccountsTab.jsx';
import LogsTab from './tabs/LogsTab.jsx';
import SettingsTab from './tabs/SettingsTab.jsx';

const TABS = [
  { id: 'pipeline', label: 'Ảnh → Duyệt → Video', icon: GitBranch },
  { id: 'create_image', label: 'Tạo Ảnh', icon: ImageIcon },
  { id: 'create_video', label: 'Tạo Video', icon: Film },
  { id: 'monitor', label: 'Lịch Sử Ảnh & Video', icon: Clock },
  { id: 'accounts', label: 'Tài Khoản Muse', icon: Users },
  { id: 'flow', label: 'Tài Khoản Flow', icon: Sparkles },
  { id: 'logs', label: 'Logs Hệ Thống', icon: Terminal },
  { id: 'settings', label: 'Cài Đặt Bridge', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('pipeline');
  const [settings, setSettings] = useState({
    bridge_url: 'http://127.0.0.1:8080',
    bridge_token: '',
    output_dir: '',
    poll_interval_sec: 5,
    default_muse_url: 'https://muse.ai',
  });
  const [runtimeSettings, setRuntimeSettings] = useState({
    execution_mode: 'muse2api',
    muse2api_url: 'http://muse2api:18610',
    muse2api_key_set: false,
    flow2api_url: 'local',
    flow2api_key_set: false,
    flow2api_admin_user: 'admin',
    flow2api_admin_pass_set: false,
    worker_concurrency: 2,
  });
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [bridgeControl, setBridgeControl] = useState({ active: true, stop_poll: false });
  const [commands, setCommands] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [prompts, setPrompts] = useState([]);
  const [servicesStatus, setServicesStatus] = useState([]);
  const [toast, setToast] = useState(null);
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('muse_theme') || 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('muse_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type, id: Date.now() });
    setTimeout(() => {
      setToast((prev) => (prev && prev.message === message ? null : prev));
    }, 4500);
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

  const refreshRuntimeSettings = useCallback(async () => {
    try {
      const rt = await api.getRuntimeSettings();
      if (rt) setRuntimeSettings(rt);
    } catch {
      // ignore if older server or not configured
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

  const refreshServicesStatus = useCallback(async () => {
    try {
      const list = await api.getLocalServicesStatus();
      if (Array.isArray(list)) setServicesStatus(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshServicesStatus();
    let unlistenStatus = null;
    api
      .onServiceStatus((info) => {
        if (!info?.id) return;
        setServicesStatus((prev) => {
          const exists = prev.some((s) => s.id === info.id);
          if (exists) return prev.map((s) => (s.id === info.id ? info : s));
          return [...prev, info];
        });
      })
      .then((fn) => {
        unlistenStatus = fn;
      })
      .catch(() => {});
    return () => {
      if (typeof unlistenStatus === 'function') unlistenStatus();
    };
  }, [refreshServicesStatus]);

  useEffect(() => {
    (async () => {
      try {
        const s = await api.getSettings();
        setSettings(s);
        await refreshHealth(s.bridge_url);
        if (s.bridge_token) {
          await Promise.all([refreshCommands(), refreshRuntimeSettings()]);
        }
        await refreshAccounts();
        const prms = await api.listPrompts().catch(() => []);
        setPrompts(prms || []);
      } catch {
        // running outside tauri preview
      }
    })();
  }, [refreshHealth, refreshCommands, refreshAccounts, refreshRuntimeSettings]);

  // Auto-poll GET /commands for live monitor + 60s heartbeat to keep Bridge active
  useEffect(() => {
    if (!settings.bridge_url || !settings.bridge_token) return;
    api
      .bridgeHeartbeat()
      .then((st) => {
        if (st) setBridgeControl(st);
      })
      .catch(() => {});

    const ms = Math.max(2, Number(settings.poll_interval_sec) || 5) * 1000;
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
  }, [
    settings.bridge_url,
    settings.bridge_token,
    settings.poll_interval_sec,
    bridgeControl.stop_poll,
    refreshCommands,
  ]);

  const handleStopAllPoll = async () => {
    try {
      const st = await api.bridgeStopAll();
      setBridgeControl(st);
      showToast('Đã tạm dừng Worker & phát lệnh tắt Poll!', 'warn');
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
    awaiting_review: commands.filter((c) => c.status === 'awaiting_review').length,
    pending: commands.filter((c) =>
      ['pending', 'pending_image', 'pending_video'].includes(c.status)
    ).length,
    processing: commands.filter((c) =>
      ['processing', 'generating_image', 'generating_video'].includes(c.status)
    ).length,
    done: commands.filter((c) => c.status === 'done').length,
    failed: commands.filter((c) => c.status === 'failed').length,
  };

  return (
    <div className="h-screen w-screen flex bg-white text-zinc-950 overflow-hidden">
      {/* Deep Obsidian Sidebar */}
      <aside className="w-56 shrink-0 bg-[#0E0E10] text-zinc-100 flex flex-col p-3.5 border-r border-zinc-900 select-none">
        {/* Brand */}
        <div className="flex items-center gap-2.5 px-2 pt-1 pb-5">
          <div className="w-8 h-8 rounded-lg bg-white text-zinc-950 flex items-center justify-center font-black text-base tracking-tighter shrink-0">
            M
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-white tracking-tight truncate">
              Muse Bridge Studio
            </div>
            <div className="text-[10px] text-zinc-400 font-medium">
              {runtimeSettings.execution_mode === 'agent_poll'
                ? 'Agent Poll Fallback'
                : 'muse2api · 2-Stage Studio'}
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex flex-col gap-1">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            const runningServices = servicesStatus.filter((s) => s.status === 'running').length;
            const errorServices = servicesStatus.filter((s) => s.status === 'error').length;
            const badge =
              tab.id === 'pipeline'
                ? counts.awaiting_review > 0
                  ? `${counts.awaiting_review} duyệt`
                  : null
                : tab.id === 'monitor' && commands.length > 0
                  ? commands.length
                  : tab.id === 'logs' && servicesStatus.length > 0
                    ? errorServices > 0
                      ? `${errorServices} lỗi`
                      : `${runningServices}/${servicesStatus.length}`
                    : null;

            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition cursor-pointer ${
                  active
                    ? 'bg-white text-zinc-950 shadow-xs'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  {tab.label}
                </span>
                {badge !== null && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      tab.id === 'pipeline' && counts.awaiting_review > 0
                        ? 'bg-amber-400 text-zinc-950'
                        : active
                          ? 'bg-zinc-900 text-white'
                          : 'bg-zinc-800 text-zinc-300'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Bridge Status Card */}
        <div className="mt-auto bg-[#18181B] border border-zinc-800/80 rounded-2xl p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-bold text-white">
              <span
                className={`w-2 h-2 rounded-full ${
                  bridgeControl.stop_poll
                    ? 'bg-amber-400'
                    : bridgeOnline
                      ? 'bg-emerald-400'
                      : 'bg-rose-500'
                }`}
              />
              {bridgeControl.stop_poll
                ? 'Đã tạm dừng'
                : bridgeOnline
                  ? 'Bridge Online'
                  : 'Bridge Offline'}
            </span>
          </div>

          <div className="flex flex-col gap-1.5 text-[11px] text-zinc-400">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-amber-400" /> Chờ duyệt ảnh
              </span>
              <span className="font-bold text-amber-300">{counts.awaiting_review}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Inbox className="w-3.5 h-3.5 text-zinc-500" /> Hàng đợi
              </span>
              <span className="font-bold text-zinc-100">{counts.pending}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <PlayCircle className="w-3.5 h-3.5 text-zinc-500" /> Đang chạy
              </span>
              <span className="font-bold text-zinc-100">{counts.processing}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-zinc-500" /> Hoàn thành
              </span>
              <span className="font-bold text-zinc-100">{counts.done}</span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="muse-workspace flex-1 min-w-0 flex flex-col bg-white overflow-hidden transition-colors duration-200">
        {/* Top Header Bar */}
        <header className="h-14 shrink-0 px-6 flex items-center justify-end gap-2.5 border-b border-zinc-100">
          {counts.awaiting_review > 0 && (
            <button
              onClick={() => setActiveTab('pipeline')}
              className="px-3 py-1.5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Eye className="w-3.5 h-3.5" /> {counts.awaiting_review} Task chờ duyệt ảnh
            </button>
          )}

          <div className="hidden lg:flex items-center gap-2 bg-zinc-100/90 text-zinc-700 rounded-full px-3.5 py-1.5 text-xs font-medium">
            <Zap className="w-3.5 h-3.5 text-zinc-900" />
            <span>
              Hàng đợi: <strong className="text-zinc-950">{counts.pending}</strong>
            </span>
            <span className="text-zinc-300">·</span>
            <span>
              Đang chạy: <strong className="text-zinc-950">{counts.processing}</strong>
            </span>
            <span className="text-zinc-300">·</span>
            <span>
              Đã xong: <strong className="text-zinc-950">{counts.done}</strong>
            </span>
          </div>

          {bridgeControl.stop_poll ? (
            <button
              onClick={handleResumeBridge}
              className="px-3 py-1.5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Power className="w-3.5 h-3.5" /> Bật lại Bridge
            </button>
          ) : (
            <button
              onClick={handleStopAllPoll}
              className="px-3 py-1.5 rounded-full bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <PowerOff className="w-3.5 h-3.5" /> Tạm dừng
            </button>
          )}

          <button
            onClick={() => refreshHealth(settings.bridge_url)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
              bridgeOnline
                ? 'bg-zinc-950 text-white hover:bg-zinc-800'
                : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
            }`}
            title={settings.bridge_url}
          >
            {bridgeOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {bridgeOnline ? 'Bridge Online' : 'Bridge Offline'}
          </button>

          <button
            onClick={toggleTheme}
            className="w-8 h-8 rounded-full bg-zinc-100 hover:bg-zinc-200 flex items-center justify-center text-zinc-700 cursor-pointer transition"
            title={theme === 'dark' ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            onClick={() => setActiveTab('monitor')}
            className="w-8 h-8 rounded-full hover:bg-zinc-100 flex items-center justify-center text-zinc-600 cursor-pointer relative"
            title="Xem kết quả & duyệt ảnh"
          >
            <Bell className="w-4 h-4" />
            {(counts.processing > 0 || counts.awaiting_review > 0) && (
              <span className="w-2 h-2 rounded-full bg-amber-500 absolute top-1.5 right-1.5" />
            )}
          </button>
        </header>

        {/* Active Tab Content */}
        <main className="flex-1 min-w-0 min-h-0 px-6 py-4 overflow-hidden">
          {activeTab === 'pipeline' && (
            <ImageToVideoPipelineTab
              commands={commands}
              prompts={prompts}
              onRefresh={refreshCommands}
              onToast={showToast}
            />
          )}

          {activeTab === 'create_image' && (
            <SingleStagePipelineTab
              key="create_image"
              mode="image"
              commands={commands}
              prompts={prompts}
              onRefresh={refreshCommands}
              onToast={showToast}
            />
          )}

          {activeTab === 'create_video' && (
            <SingleStagePipelineTab
              key="create_video"
              mode="video"
              commands={commands}
              prompts={prompts}
              onRefresh={refreshCommands}
              onToast={showToast}
            />
          )}

          {activeTab === 'monitor' && (
            <LiveMonitorTab
              commands={commands}
              counts={counts}
              prompts={prompts}
              outputDir={settings.output_dir}
              onRefresh={refreshCommands}
              onToast={showToast}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsTab
              accounts={accounts}
              settings={settings}
              executionMode={runtimeSettings.execution_mode}
              onRefresh={refreshAccounts}
              onToast={showToast}
            />
          )}

          {activeTab === 'flow' && (
            <FlowAccountsTab
              runtimeSettings={runtimeSettings}
              onToast={showToast}
            />
          )}

          {activeTab === 'logs' && (
            <LogsTab
              servicesStatus={servicesStatus}
              onRefreshStatus={refreshServicesStatus}
              onToast={showToast}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              settings={settings}
              runtimeSettings={runtimeSettings}
              onSaved={(next) => {
                setSettings(next);
                refreshHealth(next.bridge_url);
                refreshCommands();
                refreshRuntimeSettings();
              }}
              onRuntimeSaved={(nextRt) => {
                setRuntimeSettings(nextRt);
              }}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* Monochrome Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-md px-4 py-3 rounded-xl border text-xs font-semibold shadow-lg ${
            toast.type === 'success'
              ? 'bg-zinc-950 border-zinc-800 text-white'
              : toast.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : toast.type === 'warn'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-white border-zinc-200 text-zinc-900'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
