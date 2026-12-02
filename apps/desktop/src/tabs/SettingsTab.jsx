import React, { useState, useEffect } from 'react';
import {
  Save,
  FolderOpen,
  Wifi,
  FileText,
  Loader2,
  Cpu,
  CheckCircle2,
  AlertCircle,
  Clock,
  HardDrive,
  ExternalLink,
  Zap,
} from 'lucide-react';
import { api } from '../api.js';

export default function SettingsTab({
  settings,
  runtimeSettings,
  onSaved,
  onRuntimeSaved,
  onToast,
}) {
  const [form, setForm] = useState(settings);
  const [testing, setTesting] = useState(false);
  const [bootstrapMd, setBootstrapMd] = useState('');

  // Server-side Runtime settings (muse2api / flow2api vs agent_poll + external URL)
  const [rtForm, setRtForm] = useState({
    execution_mode: runtimeSettings?.execution_mode || 'muse2api',
    muse2api_url: runtimeSettings?.muse2api_url || 'http://muse2api:18610',
    muse2api_key: '',
    muse2api_key_set: runtimeSettings?.muse2api_key_set || false,
    flow2api_url: runtimeSettings?.flow2api_url || 'local',
    flow2api_key: '',
    flow2api_key_set: runtimeSettings?.flow2api_key_set || false,
    flow2api_admin_user: runtimeSettings?.flow2api_admin_user || 'admin',
    flow2api_admin_pass: '',
    flow2api_admin_pass_set: runtimeSettings?.flow2api_admin_pass_set || false,
    worker_concurrency: runtimeSettings?.worker_concurrency || 2,
  });
  const [savingRt, setSavingRt] = useState(false);
  const [m2aHealth, setM2aHealth] = useState(null);
  const [testingM2a, setTestingM2a] = useState(false);
  const [flowHealth, setFlowHealth] = useState(null);
  const [testingFlow, setTestingFlow] = useState(false);
  const [queueTimeout, setQueueTimeout] = useState(3600);
  const [maxConcurrency, setMaxConcurrency] = useState(2);
  const [perAccountConcurrency, setPerAccountConcurrency] = useState(2);
  const [savingQueue, setSavingQueue] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (runtimeSettings) {
      setRtForm((prev) => ({
        ...prev,
        execution_mode: runtimeSettings.execution_mode || 'muse2api',
        muse2api_url: runtimeSettings.muse2api_url || prev.muse2api_url,
        muse2api_key_set: Boolean(runtimeSettings.muse2api_key_set),
        flow2api_url: runtimeSettings.flow2api_url || prev.flow2api_url,
        flow2api_key_set: Boolean(runtimeSettings.flow2api_key_set),
        flow2api_admin_user: runtimeSettings.flow2api_admin_user || prev.flow2api_admin_user,
        flow2api_admin_pass_set: Boolean(runtimeSettings.flow2api_admin_pass_set),
        worker_concurrency: runtimeSettings.worker_concurrency || 2,
      }));
    }
  }, [runtimeSettings]);

  useEffect(() => {
    api
      .muse2apiRequest('GET', 'generation-queue')
      .then((res) => {
        if (typeof res?.queue_timeout === 'number') setQueueTimeout(res.queue_timeout);
        if (typeof res?.max_concurrency === 'number') setMaxConcurrency(res.max_concurrency);
        if (typeof res?.per_account_concurrency === 'number') {
          setPerAccountConcurrency(res.per_account_concurrency);
        }
      })
      .catch(() => {});
  }, []);

  const [savingLocal, setSavingLocal] = useState(false);

  const handleSave = async (e) => {
    e.preventDefault();
    setSavingLocal(true);
    try {
      const dataDirChanged =
        (form.local_data_dir || '').trim() !== (settings.local_data_dir || '').trim() ||
        (form.bridge_token || '').trim() !== (settings.bridge_token || '').trim() ||
        (form.local_muse2api_key || '').trim() !== (settings.local_muse2api_key || '').trim();

      const saved = await api.saveSettings({
        ...form,
        poll_interval_sec: Number(form.poll_interval_sec) || 6,
      });
      onSaved?.(saved);

      if (saved.local_mode && dataDirChanged) {
        await api.restartLocalService('bridge').catch(() => {});
        onToast?.('Đã lưu cấu hình & tự khởi động lại Bridge Server với thư mục lưu mới!', 'success');
      } else {
        onToast?.('Đã lưu cấu hình kết nối Desktop!', 'success');
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setSavingLocal(false);
    }
  };

  const handleSwitchToLocal100 = async () => {
    setSavingLocal(true);
    try {
      const next = {
        ...form,
        local_mode: true,
        auto_start_local: true,
        bridge_url: 'http://127.0.0.1:8080',
        bridge_token: form.bridge_token?.trim() || 'local_muse_bridge_token_2026',
        poll_interval_sec: Number(form.poll_interval_sec) || 6,
      };
      const saved = await api.saveSettings(next);
      setForm(saved);
      onSaved?.(saved);
      await api.startAllLocalServices();
      onToast?.(
        'Đã chuyển sang chế độ Local 100% và đang khởi chạy Bridge + Muse2API + Flow2API!',
        'success'
      );
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setSavingLocal(false);
    }
  };

  const handleSaveRuntime = async (e) => {
    e.preventDefault();
    setSavingRt(true);
    try {
      const payload = {
        execution_mode: rtForm.execution_mode,
        muse2api_url: rtForm.muse2api_url.trim(),
        flow2api_url: rtForm.flow2api_url.trim(),
        flow2api_admin_user: rtForm.flow2api_admin_user.trim(),
        worker_concurrency: Number(rtForm.worker_concurrency) || 2,
      };
      if (rtForm.muse2api_key.trim()) {
        payload.muse2api_key = rtForm.muse2api_key.trim();
      }
      if (rtForm.flow2api_key.trim()) {
        payload.flow2api_key = rtForm.flow2api_key.trim();
      }
      if (rtForm.flow2api_admin_pass.trim()) {
        payload.flow2api_admin_pass = rtForm.flow2api_admin_pass.trim();
      }
      const updated = await api.updateRuntimeSettings(payload);
      setRtForm((prev) => ({
        ...prev,
        muse2api_key: '',
        muse2api_key_set: updated.muse2api_key_set,
        flow2api_key: '',
        flow2api_key_set: updated.flow2api_key_set,
        flow2api_admin_pass: '',
        flow2api_admin_pass_set: updated.flow2api_admin_pass_set,
      }));
      onRuntimeSaved?.(updated);
      onToast?.('Đã cập nhật cấu hình thực thi trên Bridge Server!', 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setSavingRt(false);
    }
  };

  const handleTestMuse2Api = async () => {
    setTestingM2a(true);
    setM2aHealth(null);
    try {
      const res = await api.muse2apiRequest('GET', 'health');
      setM2aHealth(res);
      if (res?.ok) {
        onToast?.('Kết nối tới muse2api thành công!', 'success');
      } else {
        onToast?.(res?.error || 'muse2api chưa phản hồi', 'warn');
      }
    } catch (err) {
      setM2aHealth({ ok: false, error: String(err) });
      onToast?.(String(err), 'error');
    } finally {
      setTestingM2a(false);
    }
  };

  const handleTestFlow2Api = async () => {
    setTestingFlow(true);
    setFlowHealth(null);
    try {
      const res = await api.flow2apiRequest('GET', 'health');
      setFlowHealth(res);
      if (res?.ok) {
        onToast?.('Kết nối tới flow2api thành công!', 'success');
      } else {
        onToast?.(res?.error || 'flow2api chưa phản hồi', 'warn');
      }
    } catch (err) {
      setFlowHealth({ ok: false, error: String(err) });
      onToast?.(String(err), 'error');
    } finally {
      setTestingFlow(false);
    }
  };

  const handleSaveQueueTimeout = async () => {
    setSavingQueue(true);
    try {
      const clampedMax = Math.max(1, Math.min(16, Number(maxConcurrency) || 2));
      const clampedPerAcc = Math.max(1, Math.min(10, Number(perAccountConcurrency) || 2));
      const res = await api.muse2apiRequest('PUT', 'generation-queue', {
        queue_timeout: Number(queueTimeout) || 0,
        max_concurrency: clampedMax,
        per_account_concurrency: clampedPerAcc,
      });
      if (typeof res?.queue_timeout === 'number') setQueueTimeout(res.queue_timeout);
      if (typeof res?.max_concurrency === 'number') setMaxConcurrency(res.max_concurrency);
      if (typeof res?.per_account_concurrency === 'number') {
        setPerAccountConcurrency(res.per_account_concurrency);
      }
      // Also sync Bridge Worker concurrency live without restart!
      const updatedRt = await api
        .updateRuntimeSettings({ worker_concurrency: clampedMax })
        .catch(() => null);
      if (updatedRt) {
        setRtForm((prev) => ({ ...prev, worker_concurrency: updatedRt.worker_concurrency }));
        onRuntimeSaved?.(updatedRt);
      }
      onToast?.(
        `Đã áp dụng ngay: ${clampedPerAcc} luồng/acc · tối đa ${clampedMax} luồng song song (không cần restart)!`,
        'success'
      );
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setSavingQueue(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const h = await api.checkHealth(form.bridge_url);
      if (h?.ok) {
        onToast?.('Kết nối Bridge /healthz thành công!', 'success');
        const md = await api.previewBootstrap(form.bridge_url).catch(() => '');
        setBootstrapMd(md);
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setTesting(false);
    }
  };

  const handlePickOutput = async () => {
    const dir = await api.pickOutputFolder();
    if (dir && typeof dir === 'string') {
      setForm((prev) => ({ ...prev, output_dir: dir }));
    }
  };

  const handlePickLocalDataDir = async () => {
    const dir = await api.pickOutputFolder();
    if (dir && typeof dir === 'string') {
      setForm((prev) => ({ ...prev, local_data_dir: dir }));
    }
  };

  return (
    <div className="h-full overflow-y-auto pr-1 max-w-3xl flex flex-col gap-5 pb-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">
          Cài Đặt Local, Thư Mục & Bridge
        </h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Chạy 100% trên máy (không cần Railway / Cloudinary), tùy chọn thư mục lưu trữ dữ liệu & tải về, hoặc kết nối Bridge Server bên ngoài.
        </p>
      </div>

      {/* SECTION 0: 100% LOCAL MODE & STORAGE FOLDERS */}
      <form
        onSubmit={handleSave}
        className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-5 flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
            <HardDrive className="w-4 h-4" /> Chế độ Local 100% & Thư mục lưu trữ
          </h2>
          <button
            type="button"
            disabled={savingLocal}
            onClick={handleSwitchToLocal100}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {savingLocal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
            Kích hoạt Local 100% ngay
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={form.local_mode ?? true}
              onChange={(e) => setForm({ ...form, local_mode: e.target.checked })}
              className="mt-0.5 accent-zinc-950"
            />
            <div>
              <div className="text-xs font-bold text-zinc-900">Chạy Local 100%</div>
              <div className="text-[11px] text-zinc-500">
                Lưu trực tiếp ảnh/video lên ổ cứng (không dùng Cloudinary hay Railway).
              </div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={form.auto_start_local ?? true}
              onChange={(e) => setForm({ ...form, auto_start_local: e.target.checked })}
              className="mt-0.5 accent-zinc-950"
            />
            <div>
              <div className="text-xs font-bold text-zinc-900">Tự khởi chạy khi mở App</div>
              <div className="text-[11px] text-zinc-500">
                Tự bật Bridge + Muse2API + Flow2API khi mở app và tự tắt sạch khi đóng.
              </div>
            </div>
          </label>
        </div>

        {/* Folder 1: Server Data (DB + Generated Media) */}
        <div>
          <label className="text-xs font-bold text-zinc-900 block mb-1">
            1. Thư mục lưu dữ liệu Server (Ảnh/Video gốc & Database SQLite)
          </label>
          <p className="text-[11px] text-zinc-500 mb-1.5">
            Chứa <code>bridge.db</code> và thư mục <code>files/</code>. Đổi thư mục và bấm Lưu sẽ tự khởi động lại Bridge Server.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.local_data_dir || ''}
              onChange={(e) => setForm({ ...form, local_data_dir: e.target.value })}
              placeholder="C:\Users\...\Documents\MuseBridge_Data"
              className="flex-1 bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none font-mono"
            />
            <button
              type="button"
              onClick={handlePickLocalDataDir}
              title="Chọn thư mục dữ liệu Server"
              className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Chọn
            </button>
            {form.local_data_dir && (
              <button
                type="button"
                onClick={() => api.openLocalPath(form.local_data_dir).catch(() => {})}
                title="Mở thư mục trong Explorer"
                className="px-2.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Folder 2: User Downloads */}
        <div>
          <label className="text-xs font-bold text-zinc-900 block mb-1">
            2. Thư mục tải về (khi bấm nút Tải về trên Ảnh/Video)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.output_dir || ''}
              onChange={(e) => setForm({ ...form, output_dir: e.target.value })}
              placeholder="C:\Users\...\Desktop\MuseBridge_Output"
              className="flex-1 bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none font-mono"
            />
            <button
              type="button"
              onClick={handlePickOutput}
              title="Chọn thư mục tải về"
              className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Chọn
            </button>
            {form.output_dir && (
              <button
                type="button"
                onClick={() => api.openLocalPath(form.output_dir).catch(() => {})}
                title="Mở thư mục trong Explorer"
                className="px-2.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingLocal}
            className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {savingLocal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Lưu cài đặt Local & Thư mục
          </button>
        </div>
      </form>

      {/* SECTION 1: EXECUTION MODE & MUSE2API SERVER CONFIG */}
      <form
        onSubmit={handleSaveRuntime}
        className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-5 flex flex-col gap-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
            <Cpu className="w-4 h-4" /> Chế độ thực thi & Kết nối `muse2api`
          </h2>
          <button
            type="button"
            onClick={handleTestMuse2Api}
            disabled={testingM2a}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            {testingM2a ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
            Test muse2api
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setRtForm((p) => ({ ...p, execution_mode: 'muse2api' }))}
            className={`text-left p-3 rounded-xl border cursor-pointer transition ${
              rtForm.execution_mode === 'muse2api'
                ? 'bg-zinc-950 text-white border-zinc-950'
                : 'bg-white text-zinc-800 border-zinc-200 hover:border-zinc-400'
            }`}
          >
            <div className="text-xs font-bold">muse2api (Mặc định · Khuyên dùng)</div>
            <div
              className={`text-[11px] mt-0.5 ${
                rtForm.execution_mode === 'muse2api' ? 'text-zinc-300' : 'text-zinc-500'
              }`}
            >
              Chạy tức thì, hỗ trợ 2 bước Ảnh→Duyệt→Video, ảnh gốc full-res, Proxy riêng từng nick & Video Hedging.
            </div>
          </button>

          <button
            type="button"
            onClick={() => setRtForm((p) => ({ ...p, execution_mode: 'agent_poll' }))}
            className={`text-left p-3 rounded-xl border cursor-pointer transition ${
              rtForm.execution_mode === 'agent_poll'
                ? 'bg-zinc-950 text-white border-zinc-950'
                : 'bg-white text-zinc-800 border-zinc-200 hover:border-zinc-400'
            }`}
          >
            <div className="text-xs font-bold">Agent Poll (Dự phòng cũ)</div>
            <div
              className={`text-[11px] mt-0.5 ${
                rtForm.execution_mode === 'agent_poll' ? 'text-zinc-300' : 'text-zinc-500'
              }`}
            >
              Giữ nguyên quy trình `muse-bootstrap.md` không tốn RAM Chromium khi cần dự phòng.
            </div>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1">
              URL `muse2api` (Docker nội bộ hoặc VPS ngoài)
            </label>
            <input
              type="text"
              value={rtForm.muse2api_url}
              onChange={(e) => setRtForm({ ...rtForm, muse2api_url: e.target.value })}
              placeholder="http://muse2api:18610 hoặc http://127.0.0.1:18610"
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1">
              MUSE2API_KEY {rtForm.muse2api_key_set ? '(Đã lưu · để trống nếu giữ nguyên)' : ''}
            </label>
            <input
              type="password"
              value={rtForm.muse2api_key}
              onChange={(e) => setRtForm({ ...rtForm, muse2api_key: e.target.value })}
              placeholder={rtForm.muse2api_key_set ? '•••••••• (giữ nguyên)' : 'Nhập MUSE2API_KEY...'}
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
            />
          </div>
        </div>

        {/* FLOW2API SERVER CONFIG */}
        <div className="border-t border-zinc-200 pt-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-extrabold text-zinc-950">
              Kết nối `flow2api` (Google Flow · Railway / Docker)
            </div>
            <button
              type="button"
              onClick={handleTestFlow2Api}
              disabled={testingFlow}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {testingFlow ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wifi className="w-3.5 h-3.5" />
              )}
              Test flow2api
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-zinc-900 block mb-1">
                URL `flow2api` (nhập `local` để chạy tự động ngay trên máy này)
              </label>
              <input
                type="text"
                value={rtForm.flow2api_url}
                onChange={(e) => setRtForm({ ...rtForm, flow2api_url: e.target.value })}
                placeholder="local (khuyên dùng) hoặc https://flow2api-xxx.up.railway.app"
                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-zinc-900 block mb-1">
                FLOW2API_KEY {rtForm.flow2api_key_set ? '(Đã lưu · để trống nếu giữ nguyên)' : ''}
              </label>
              <input
                type="password"
                value={rtForm.flow2api_key}
                onChange={(e) => setRtForm({ ...rtForm, flow2api_key: e.target.value })}
                placeholder={rtForm.flow2api_key_set ? '•••••••• (giữ nguyên)' : 'Mặc định: han1234'}
                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-zinc-900 block mb-1">
                Admin Username `flow2api`
              </label>
              <input
                type="text"
                value={rtForm.flow2api_admin_user}
                onChange={(e) => setRtForm({ ...rtForm, flow2api_admin_user: e.target.value })}
                placeholder="admin"
                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-zinc-900 block mb-1">
                Admin Password `flow2api`{' '}
                {rtForm.flow2api_admin_pass_set ? '(Đã lưu · để trống nếu giữ nguyên)' : ''}
              </label>
              <input
                type="password"
                value={rtForm.flow2api_admin_pass}
                onChange={(e) => setRtForm({ ...rtForm, flow2api_admin_pass: e.target.value })}
                placeholder={
                  rtForm.flow2api_admin_pass_set ? '•••••••• (giữ nguyên)' : 'Mặc định: admin'
                }
                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
              />
            </div>
          </div>

          {flowHealth && (
            <div
              className={`rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-2 border ${
                flowHealth.ok
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {flowHealth.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {flowHealth.ok
                  ? `Kết nối OK (${flowHealth.flow2api_url}) · Active tokens: ${
                      flowHealth.status?.has_active_tokens ? 'Có' : 'Chưa có'
                    }`
                  : flowHealth.error}
              </span>
            </div>
          )}
        </div>

        {/* Visual Live Concurrency & Queue Panel (applies immediately without restart) */}
        <div className="rounded-xl bg-white border border-zinc-200 p-4 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-zinc-950">
                Điều chỉnh luồng chạy song song trực quan (Áp dụng ngay không cần restart)
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5">
                Hỗ trợ chạy nhiều tab song song trên cùng 1 nick Muse và ưu tiên dàn đều nhiều nick khi có.
              </div>
            </div>
            <button
              type="button"
              onClick={handleSaveQueueTimeout}
              disabled={savingQueue}
              className="px-3.5 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {savingQueue ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Áp dụng ngay
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Per-account concurrency */}
            <div className="flex flex-col gap-2 bg-zinc-50 border border-zinc-200/80 rounded-xl p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-zinc-900">Luồng song song / 1 nick</span>
                <span className="px-2 py-0.5 rounded-md bg-zinc-950 text-white font-bold">
                  {perAccountConcurrency} tab/acc
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={5}
                value={perAccountConcurrency}
                onChange={(e) => setPerAccountConcurrency(Number(e.target.value))}
                className="w-full accent-zinc-950 cursor-pointer"
              />
              <div className="grid grid-cols-5 gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPerAccountConcurrency(n)}
                    className={`py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      perAccountConcurrency === n
                        ? 'bg-zinc-950 text-white border-zinc-950'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* Total max concurrency */}
            <div className="flex flex-col gap-2 bg-zinc-50 border border-zinc-200/80 rounded-xl p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-zinc-900">Tổng luồng song song tối đa</span>
                <span className="px-2 py-0.5 rounded-md bg-zinc-950 text-white font-bold">
                  {maxConcurrency} luồng
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                value={maxConcurrency}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setMaxConcurrency(v);
                  setRtForm((p) => ({ ...p, worker_concurrency: v }));
                }}
                className="w-full accent-zinc-950 cursor-pointer"
              />
              <div className="grid grid-cols-6 gap-1">
                {[1, 2, 3, 4, 6, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      setMaxConcurrency(n);
                      setRtForm((p) => ({ ...p, worker_concurrency: n }));
                    }}
                    className={`py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      maxConcurrency === n
                        ? 'bg-zinc-950 text-white border-zinc-950'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="text-xs font-semibold text-zinc-700 flex items-center gap-1 shrink-0">
              <Clock className="w-3.5 h-3.5" /> Queue Timeout (giây, 0 = vô hạn):
            </label>
            <input
              type="number"
              min={0}
              value={queueTimeout}
              onChange={(e) => setQueueTimeout(Number(e.target.value))}
              className="w-32 bg-zinc-50 border border-zinc-200 focus:border-zinc-900 rounded-lg px-2.5 py-1.5 text-xs outline-none"
            />
          </div>
        </div>

        {m2aHealth && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs flex items-center gap-2 ${
              m2aHealth.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {m2aHealth.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span>
              {m2aHealth.ok
                ? `Kết nối muse2api OK (${m2aHealth.muse2api_url})`
                : m2aHealth.error || 'Không kết nối được tới muse2api'}
            </span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingRt}
            className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            {savingRt ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            Lưu cấu hình Server
          </button>
        </div>
      </form>

      {/* SECTION 2: DESKTOP -> BRIDGE CONNECTION */}
      <form
        onSubmit={handleSave}
        className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-5 flex flex-col gap-4"
      >
        <h2 className="text-sm font-extrabold text-zinc-950">Kết nối Desktop tới Bridge Server</h2>

        <div>
          <label className="text-xs font-bold text-zinc-900 block mb-1.5">
            Bridge Server Base URL
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.bridge_url || ''}
              onChange={(e) => setForm({ ...form, bridge_url: e.target.value })}
              placeholder="http://127.0.0.1:8080 hoặc https://musebridge.domain.com"
              className="flex-1 bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 outline-none"
            />
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
              Test /healthz
            </button>
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-zinc-900 block mb-1.5">
            MUSE_BRIDGE_TOKEN (Bearer Token)
          </label>
          <input
            type="password"
            value={form.bridge_token || ''}
            onChange={(e) => setForm({ ...form, bridge_token: e.target.value })}
            placeholder="Nhập chuỗi giống biến MUSE_BRIDGE_TOKEN trên Server..."
            className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 outline-none font-mono"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1.5">
              Thư mục lưu file tải về
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={form.output_dir || ''}
                onChange={(e) => setForm({ ...form, output_dir: e.target.value })}
                className="flex-1 bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none"
              />
              <button
                type="button"
                onClick={handlePickOutput}
                className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1.5">
              Chu kỳ làm mới giao diện (giây)
            </label>
            <input
              type="number"
              min={2}
              max={60}
              value={form.poll_interval_sec || 6}
              onChange={(e) => setForm({ ...form, poll_interval_sec: Number(e.target.value) })}
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Lưu cấu hình Desktop
          </button>
        </div>
      </form>

      {bootstrapMd && (
        <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4">
          <div className="text-xs font-bold text-zinc-800 mb-2 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> Xem trước /muse-bootstrap.md (Chế độ Agent Poll dự phòng)
          </div>
          <pre className="text-[11px] text-zinc-600 whitespace-pre-wrap max-h-48 overflow-y-auto font-mono">
            {bootstrapMd}
          </pre>
        </div>
      )}
    </div>
  );
}
