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
        <h1 className="text-lg font-extrabold text-white">Cài Đặt Kết Nối Bridge Server</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Trỏ Desktop Tool tới Rust Bridge Server đã deploy (Railway, Render, Fly.io, VPS hoặc chạy Local).
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-[#121b17] border border-emerald-950 rounded-2xl p-5 flex flex-col gap-4"
      >
        <div>
          <label className="text-xs font-bold text-emerald-300 block mb-1.5">
            Bridge Server Base URL (HTTPS)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.bridge_url || ''}
              onChange={(e) => setForm({ ...form, bridge_url: e.target.value })}
              placeholder="https://your-bridge-server.example.com"
              className="flex-1 bg-[#0d1210] border border-emerald-950 focus:border-emerald-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
            />
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="px-3.5 py-2 rounded-xl bg-emerald-950 hover:bg-emerald-900 border border-emerald-800 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
              Test /healthz
            </button>
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-emerald-300 block mb-1.5">
            MUSE_BRIDGE_TOKEN (Bearer Token bí mật của Server)
          </label>
          <input
            type="password"
            value={form.bridge_token || ''}
            onChange={(e) => setForm({ ...form, bridge_token: e.target.value })}
            placeholder="Nhập chuỗi >= 32 ký tự giống biến MUSE_BRIDGE_TOKEN trên Server..."
            className="w-full bg-[#0d1210] border border-emerald-950 focus:border-emerald-500 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none font-mono"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-emerald-300 block mb-1.5">
              Link cổng Muse mặc định
            </label>
            <input
              type="text"
              value={form.default_muse_url || 'https://muse.ai'}
              onChange={(e) => setForm({ ...form, default_muse_url: e.target.value })}
              className="w-full bg-[#0d1210] border border-emerald-950 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-emerald-300 block mb-1.5">
              Tự động làm mới Live Monitor (giây)
            </label>
            <input
              type="number"
              min={2}
              max={60}
              value={form.poll_interval_sec ?? 6}
              onChange={(e) => setForm({ ...form, poll_interval_sec: e.target.value })}
              className="w-full bg-[#0d1210] border border-emerald-950 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-emerald-300 block mb-1.5">
            Thư mục lưu file kết quả tải về máy
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.output_dir || ''}
              onChange={(e) => setForm({ ...form, output_dir: e.target.value })}
              className="flex-1 bg-[#0d1210] border border-emerald-950 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none"
            />
            <button
              type="button"
              onClick={handlePickOutput}
              className="px-3.5 py-2 rounded-xl bg-[#16211c] hover:bg-[#1e2d26] border border-emerald-900 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Chọn
            </button>
          </div>
        </div>

        <div className="pt-1">
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" /> Lưu Cài Đặt
          </button>
        </div>
      </form>

      {bootstrapMd && (
        <div className="bg-[#121b17] border border-emerald-950 rounded-2xl p-4 flex flex-col gap-2">
          <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
            <FileText className="w-4 h-4" /> Xem trước <code>/muse-bootstrap.md</code> từ Server
          </div>
          <pre className="text-[11px] text-slate-300 bg-[#0d1210] border border-emerald-950 rounded-xl p-3 overflow-x-auto whitespace-pre-wrap max-h-64">
            {bootstrapMd}
          </pre>
        </div>
      )}
    </div>
  );
}
