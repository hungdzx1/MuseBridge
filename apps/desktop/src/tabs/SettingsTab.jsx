import React, { useState, useEffect } from 'react';
import { Save, FolderOpen, Wifi, FileText, Loader2 } from 'lucide-react';
import { api } from '../api.js';

export default function SettingsTab({ settings, onSaved, onToast }) {
  const [form, setForm] = useState(settings);
  const [testing, setTesting] = useState(false);
  const [bootstrapMd, setBootstrapMd] = useState('');

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const saved = await api.saveSettings({
        ...form,
        poll_interval_sec: Number(form.poll_interval_sec) || 6,
      });
      onSaved?.(saved);
      onToast?.('Đã lưu cấu hình Bridge Server!', 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const h = await api.checkHealth(form.bridge_url);
      if (h?.ok) {
        onToast?.('Kết nối /healthz thành công (ok: true)!', 'success');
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
    <div className="h-full overflow-y-auto pr-1 max-w-3xl flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">
          Cài Đặt Bridge Server
        </h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Kết nối Desktop Tool tới Rust Bridge Server đã deploy (Railway, Render, Fly.io, VPS hoặc chạy Local).
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-5 flex flex-col gap-4"
      >
        <div>
          <label className="text-xs font-bold text-zinc-900 block mb-1.5">
            Bridge Server Base URL (HTTPS)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.bridge_url || ''}
              onChange={(e) => setForm({ ...form, bridge_url: e.target.value })}
              placeholder="https://musebridge-production.up.railway.app"
              className="flex-1 bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 outline-none"
            />
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {testing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wifi className="w-3.5 h-3.5" />
              )}
              Test /healthz
            </button>
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-zinc-900 block mb-1.5">
            MUSE_BRIDGE_TOKEN (Bearer Token bí mật của Server)
          </label>
          <input
            type="password"
            value={form.bridge_token || ''}
            onChange={(e) => setForm({ ...form, bridge_token: e.target.value })}
            placeholder="Nhập chuỗi >= 32 ký tự giống biến MUSE_BRIDGE_TOKEN trên Server..."
            className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 outline-none font-mono"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1.5">
              Link cổng Muse mặc định
            </label>
            <input
              type="text"
              value={form.default_muse_url || 'https://muse.ai'}
              onChange={(e) => setForm({ ...form, default_muse_url: e.target.value })}
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 outline-none"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1.5">
              Tự động làm mới Kết Quả (giây)
            </label>
            <input
              type="number"
              min={2}
              max={60}
              value={form.poll_interval_sec ?? 6}
              onChange={(e) => setForm({ ...form, poll_interval_sec: e.target.value })}
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 outline-none"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-zinc-900 block mb-1.5">
            Thư mục lưu file kết quả tải về máy
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.output_dir || ''}
              onChange={(e) => setForm({ ...form, output_dir: e.target.value })}
              className="flex-1 bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 outline-none"
            />
            <button
              type="button"
              onClick={handlePickOutput}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Chọn
            </button>
          </div>
        </div>

        <div className="pt-1">
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition"
          >
            <Save className="w-4 h-4" /> Lưu Cài Đặt
          </button>
        </div>
      </form>

      {bootstrapMd && (
        <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 flex flex-col gap-2">
          <div className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
            <FileText className="w-4 h-4" /> Xem trước <code>/muse-bootstrap.md</code> từ Server
          </div>
          <pre className="text-[11px] text-zinc-700 bg-white border border-zinc-200 rounded-xl p-3 overflow-x-auto whitespace-pre-wrap max-h-64">
            {bootstrapMd}
          </pre>
        </div>
      )}
    </div>
  );
}
