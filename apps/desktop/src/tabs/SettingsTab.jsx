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

  // Server-side Runtime settings (muse2api vs agent_poll + external URL)
  const [rtForm, setRtForm] = useState({
    execution_mode: runtimeSettings?.execution_mode || 'muse2api',
    muse2api_url: runtimeSettings?.muse2api_url || 'http://muse2api:18610',
    muse2api_key: '',
    muse2api_key_set: runtimeSettings?.muse2api_key_set || false,
    worker_concurrency: runtimeSettings?.worker_concurrency || 2,
  });
  const [savingRt, setSavingRt] = useState(false);
  const [m2aHealth, setM2aHealth] = useState(null);
  const [testingM2a, setTestingM2a] = useState(false);
  const [queueTimeout, setQueueTimeout] = useState(3600);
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
        worker_concurrency: runtimeSettings.worker_concurrency || 2,
      }));
    }
  }, [runtimeSettings]);

  useEffect(() => {
    api
      .muse2apiRequest('GET', 'generation-queue')
      .then((res) => {
        if (typeof res?.queue_timeout === 'number') setQueueTimeout(res.queue_timeout);
      })
      .catch(() => {});
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const saved = await api.saveSettings({
        ...form,
        poll_interval_sec: Number(form.poll_interval_sec) || 6,
      });
      onSaved?.(saved);
      onToast?.('Đã lưu cấu hình kết nối Desktop!', 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleSaveRuntime = async (e) => {
    e.preventDefault();
    setSavingRt(true);
    try {
      const payload = {
        execution_mode: rtForm.execution_mode,
        muse2api_url: rtForm.muse2api_url.trim(),
        worker_concurrency: Number(rtForm.worker_concurrency) || 2,
      };
      if (rtForm.muse2api_key.trim()) {
        payload.muse2api_key = rtForm.muse2api_key.trim();
      }
      const updated = await api.updateRuntimeSettings(payload);
      setRtForm((prev) => ({ ...prev, muse2api_key: '', muse2api_key_set: updated.muse2api_key_set }));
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

  const handleSaveQueueTimeout = async () => {
    setSavingQueue(true);
    try {
      const res = await api.muse2apiRequest('PUT', 'generation-queue', {
        queue_timeout: Number(queueTimeout) || 0,
      });
      if (typeof res?.queue_timeout === 'number') setQueueTimeout(res.queue_timeout);
      onToast?.('Đã lưu thời gian chờ hàng đợi (queue_timeout) lên muse2api!', 'success');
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

  return (
    <div className="h-full overflow-y-auto pr-1 max-w-3xl flex flex-col gap-5 pb-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">
          Cài Đặt Bridge & muse2api
        </h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Kết nối Desktop App tới Bridge Server, chọn chế độ chạy <strong>muse2api</strong> (mặc định) hoặc <strong>Agent Poll</strong> dự phòng, và tùy chỉnh URL muse2api bên ngoài nếu cần.
        </p>
      </div>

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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1">
              Số luồng Worker đồng thời (1–16)
            </label>
            <input
              type="number"
              min={1}
              max={16}
              value={rtForm.worker_concurrency}
              onChange={(e) => setRtForm({ ...rtForm, worker_concurrency: Number(e.target.value) })}
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs outline-none"
            />
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="text-xs font-bold text-zinc-900 mb-1 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> Queue Timeout muse2api (giây, 0 = vô hạn)
              </label>
              <input
                type="number"
                min={0}
                value={queueTimeout}
                onChange={(e) => setQueueTimeout(Number(e.target.value))}
                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleSaveQueueTimeout}
              disabled={savingQueue}
              className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-300 text-xs font-bold cursor-pointer"
            >
              Lưu Queue
            </button>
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
