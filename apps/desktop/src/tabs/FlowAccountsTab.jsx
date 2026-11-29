import React, { useState, useEffect, useCallback } from 'react';
import {
  Sparkles,
  Plus,
  RefreshCw,
  Trash2,
  Power,
  PowerOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Coins,
  KeyRound,
  ShieldCheck,
  Save,
} from 'lucide-react';
import { api } from '../api.js';

export default function FlowAccountsTab({ runtimeSettings, onToast }) {
  const [tokens, setTokens] = useState([]);
  const [stats, setStats] = useState(null);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');

  // Add token form
  const [stInput, setStInput] = useState('');
  const [googleCookies, setGoogleCookies] = useState('');
  const [remark, setRemark] = useState('');
  const [imageEnabled, setImageEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [adding, setAdding] = useState(false);

  // Captcha quick config
  const [captchaCfg, setCaptchaCfg] = useState(null);
  const [savingCaptcha, setSavingCaptcha] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [h, list, st, cap] = await Promise.all([
        api.flow2apiRequest('GET', 'health').catch((e) => ({ ok: false, error: String(e) })),
        api.flow2apiRequest('GET', 'tokens').catch(() => []),
        api.flow2apiRequest('GET', 'stats').catch(() => null),
        api.flow2apiRequest('GET', 'captcha/config').catch(() => null),
      ]);
      setHealth(h);
      setTokens(Array.isArray(list) ? list : []);
      setStats(st);
      if (cap && typeof cap === 'object') setCaptchaCfg(cap);
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleAddToken = async (e) => {
    e.preventDefault();
    if (!stInput.trim() && !googleCookies.trim()) {
      onToast?.('Vui lòng nhập Session Token (ST) hoặc Google Cookies.', 'warn');
      return;
    }
    setAdding(true);
    try {
      await api.flow2apiRequest('POST', 'tokens', {
        st: stInput.trim(),
        google_cookies: googleCookies.trim() || null,
        remark: remark.trim() || null,
        image_enabled: imageEnabled,
        video_enabled: videoEnabled,
      });
      setStInput('');
      setGoogleCookies('');
      setRemark('');
      onToast?.('Đã thêm tài khoản Flow thành công!', 'success');
      await loadAll();
    } catch (err) {
      onToast?.(`Thêm tài khoản Flow lỗi: ${err}`, 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleToggleToken = async (tok) => {
    setBusyId(`toggle-${tok.id}`);
    try {
      const action = tok.is_active ? 'disable' : 'enable';
      await api.flow2apiRequest('POST', `tokens/${tok.id}/${action}`);
      onToast?.(
        tok.is_active ? `Đã tắt tài khoản #${tok.id}` : `Đã bật tài khoản #${tok.id}`,
        'success'
      );
      await loadAll();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleRefreshCredits = async (tok) => {
    setBusyId(`credits-${tok.id}`);
    try {
      const res = await api.flow2apiRequest('POST', `tokens/${tok.id}/refresh-credits`);
      onToast?.(
        `Tài khoản #${tok.id}: ${res?.credits ?? 'Đã cập nhật'} credits`,
        'success'
      );
      await loadAll();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleRefreshAt = async (tok) => {
    setBusyId(`at-${tok.id}`);
    try {
      await api.flow2apiRequest('POST', `tokens/${tok.id}/refresh-at`);
      onToast?.(`Đã làm mới Access Token cho #${tok.id}!`, 'success');
      await loadAll();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteToken = async (tok) => {
    if (!window.confirm(`Xóa tài khoản Flow #${tok.id} (${tok.email || tok.remark || 'không tên'})?`)) {
      return;
    }
    setBusyId(`del-${tok.id}`);
    try {
      await api.flow2apiRequest('DELETE', `tokens/${tok.id}`);
      onToast?.(`Đã xóa tài khoản Flow #${tok.id}.`, 'success');
      await loadAll();
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleSaveCaptcha = async (e) => {
    e.preventDefault();
    if (!captchaCfg) return;
    setSavingCaptcha(true);
    try {
      await api.flow2apiRequest('POST', 'captcha/config', captchaCfg);
      onToast?.('Đã lưu cấu hình Captcha cho flow2api!', 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    } finally {
      setSavingCaptcha(false);
    }
  };

  const activeCount = tokens.filter((t) => t.is_active).length;
  const totalCredits = tokens.reduce((sum, t) => sum + (Number(t.credits) || 0), 0);

  return (
    <div className="h-full overflow-y-auto pr-1 flex flex-col gap-5 pb-6 max-w-5xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950 flex items-center gap-2">
            <Sparkles className="w-6 h-6" /> Quản Lý Google Flow (`flow2api`)
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Thêm Session Token / Cookie Google Flow, theo dõi VideoFX Credits và cấu hình Captcha trực tiếp từ công cụ.
          </p>
        </div>

        <button
          type="button"
          onClick={loadAll}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Làm mới
        </button>
      </div>

      {/* Status & Summary Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-4 flex items-center gap-3">
          {health?.ok ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-zinc-500">Trạng thái flow2api</div>
            <div className="text-xs font-bold text-zinc-950 truncate">
              {health?.ok
                ? `Đang hoạt động (${runtimeSettings?.flow2api_url || health.flow2api_url})`
                : health?.error || 'Chưa kết nối (kiểm tra Cài Đặt Bridge)'}
            </div>
          </div>
        </div>

        <div className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-4 flex items-center gap-3">
          <KeyRound className="w-5 h-5 text-zinc-800 shrink-0" />
          <div>
            <div className="text-[11px] font-semibold text-zinc-500">Tài khoản hoạt động</div>
            <div className="text-lg font-extrabold text-zinc-950">
              {activeCount} / {tokens.length}
            </div>
          </div>
        </div>

        <div className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-4 flex items-center gap-3">
          <Coins className="w-5 h-5 text-amber-600 shrink-0" />
          <div>
            <div className="text-[11px] font-semibold text-zinc-500">Tổng VideoFX Credits</div>
            <div className="text-lg font-extrabold text-zinc-950">
              {stats?.total_credits ?? totalCredits}
            </div>
          </div>
        </div>
      </div>

      {/* Add Token Form */}
      <form
        onSubmit={handleAddToken}
        className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-5 flex flex-col gap-3.5"
      >
        <div className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
          <Plus className="w-4 h-4" /> Thêm tài khoản Google Flow mới
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1">
              Session Token (`__Secure-next-auth.session-token`) *
            </label>
            <textarea
              rows={2}
              value={stInput}
              onChange={(e) => setStInput(e.target.value)}
              placeholder="Dán Session Token (ST) lấy từ labs.google / flow.google.com..."
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none resize-none"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-zinc-900 block mb-1">
              Google Cookies đầy đủ (tùy chọn — để tự làm mới ST)
            </label>
            <textarea
              rows={2}
              value={googleCookies}
              onChange={(e) => setGoogleCookies(e.target.value)}
              placeholder="Cookie string đầy đủ hoặc JSON (có thể bỏ trống nếu chỉ dùng ST)..."
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none resize-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px]">
            <input
              type="text"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="Ghi chú / tên nick (tùy chọn)"
              className="flex-1 min-w-[180px] bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs outline-none"
            />
            <label className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={imageEnabled}
                onChange={(e) => setImageEnabled(e.target.checked)}
                className="accent-zinc-950"
              />
              Tạo ảnh
            </label>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={videoEnabled}
                onChange={(e) => setVideoEnabled(e.target.checked)}
                className="accent-zinc-950"
              />
              Tạo video
            </label>
          </div>

          <button
            type="submit"
            disabled={adding}
            className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Thêm tài khoản Flow
          </button>
        </div>
      </form>

      {/* Token List */}
      <div className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-5 flex flex-col gap-3">
        <div className="text-sm font-extrabold text-zinc-950">
          Danh sách tài khoản Flow ({tokens.length})
        </div>

        {tokens.length === 0 ? (
          <div className="text-xs text-zinc-500 py-8 text-center border border-dashed border-zinc-300 rounded-xl bg-white">
            Chưa có tài khoản Flow nào. Hãy dán Session Token ở khung trên để bắt đầu.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {tokens.map((tok) => (
              <div
                key={tok.id}
                className="bg-white border border-zinc-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-extrabold text-zinc-950">
                      #{tok.id} · {tok.email || tok.remark || 'Google Flow Account'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        tok.is_active
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-zinc-100 text-zinc-500 border-zinc-200'
                      }`}
                    >
                      {tok.is_active ? 'Đang bật' : 'Đang tắt'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                      {tok.credits ?? 0} credits
                    </span>
                    {tok.user_paygate_tier && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-zinc-100 text-zinc-700 border border-zinc-200">
                        {tok.user_paygate_tier}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-1 flex flex-wrap gap-3">
                    {tok.remark && <span>Ghi chú: {tok.remark}</span>}
                    <span>Ảnh: {tok.image_count ?? 0}</span>
                    <span>Video: {tok.video_count ?? 0}</span>
                    {tok.error_count > 0 && (
                      <span className="text-rose-600 font-semibold">Lỗi: {tok.error_count}</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => handleRefreshCredits(tok)}
                    disabled={busyId === `credits-${tok.id}`}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-[11px] font-semibold text-zinc-800 flex items-center gap-1 cursor-pointer"
                    title="Kiểm tra lại số dư VideoFX Credits"
                  >
                    {busyId === `credits-${tok.id}` ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Coins className="w-3 h-3" />
                    )}
                    Credits
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRefreshAt(tok)}
                    disabled={busyId === `at-${tok.id}`}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-[11px] font-semibold text-zinc-800 flex items-center gap-1 cursor-pointer"
                    title="Làm mới Access Token (AT)"
                  >
                    {busyId === `at-${tok.id}` ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3 h-3" />
                    )}
                    Refresh AT
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleToken(tok)}
                    disabled={busyId === `toggle-${tok.id}`}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-[11px] font-semibold text-zinc-800 flex items-center gap-1 cursor-pointer"
                  >
                    {tok.is_active ? (
                      <>
                        <PowerOff className="w-3 h-3 text-amber-600" /> Tắt
                      </>
                    ) : (
                      <>
                        <Power className="w-3 h-3 text-emerald-600" /> Bật
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteToken(tok)}
                    disabled={busyId === `del-${tok.id}`}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[11px] font-semibold text-rose-700 flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" /> Xóa
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Captcha Config */}
      {captchaCfg && (
        <form
          onSubmit={handleSaveCaptcha}
          className="bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-5 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" /> Cấu hình giải Captcha (`flow2api`)
            </div>
            <button
              type="submit"
              disabled={savingCaptcha}
              className="px-3.5 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {savingCaptcha ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              Lưu Captcha
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-zinc-900 block mb-1">
                Phương thức giải Captcha
              </label>
              <select
                value={captchaCfg.captcha_method || 'yescaptcha'}
                onChange={(e) =>
                  setCaptchaCfg({ ...captchaCfg, captcha_method: e.target.value })
                }
                className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-semibold outline-none cursor-pointer"
              >
                <option value="flow2api_team">Flow2API Team (Mặc định tích hợp)</option>
                <option value="yescaptcha">YesCaptcha</option>
                <option value="capsolver">CapSolver</option>
                <option value="capmonster">CapMonster</option>
                <option value="ezcaptcha">EzCaptcha</option>
                <option value="twocaptcha">2Captcha</option>
                <option value="captcharun">CaptchaRun</option>
                <option value="personal">Personal Browser</option>
                <option value="browser">Headed Browser</option>
              </select>
            </div>

            {captchaCfg.captcha_method === 'yescaptcha' && (
              <div>
                <label className="text-xs font-bold text-zinc-900 block mb-1">
                  YesCaptcha API Key
                </label>
                <input
                  type="password"
                  value={captchaCfg.yescaptcha_api_key || ''}
                  onChange={(e) =>
                    setCaptchaCfg({ ...captchaCfg, yescaptcha_api_key: e.target.value })
                  }
                  placeholder="Nhập YesCaptcha clientKey..."
                  className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
                />
              </div>
            )}

            {captchaCfg.captcha_method === 'capsolver' && (
              <div>
                <label className="text-xs font-bold text-zinc-900 block mb-1">
                  CapSolver API Key
                </label>
                <input
                  type="password"
                  value={captchaCfg.capsolver_api_key || ''}
                  onChange={(e) =>
                    setCaptchaCfg({ ...captchaCfg, capsolver_api_key: e.target.value })
                  }
                  placeholder="Nhập CapSolver API Key..."
                  className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
                />
              </div>
            )}

            {captchaCfg.captcha_method === 'capmonster' && (
              <div>
                <label className="text-xs font-bold text-zinc-900 block mb-1">
                  CapMonster API Key
                </label>
                <input
                  type="password"
                  value={captchaCfg.capmonster_api_key || ''}
                  onChange={(e) =>
                    setCaptchaCfg({ ...captchaCfg, capmonster_api_key: e.target.value })
                  }
                  placeholder="Nhập CapMonster API Key..."
                  className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
                />
              </div>
            )}

            {captchaCfg.captcha_method === 'twocaptcha' && (
              <div>
                <label className="text-xs font-bold text-zinc-900 block mb-1">
                  2Captcha API Key
                </label>
                <input
                  type="password"
                  value={captchaCfg.twocaptcha_api_key || ''}
                  onChange={(e) =>
                    setCaptchaCfg({ ...captchaCfg, twocaptcha_api_key: e.target.value })
                  }
                  placeholder="Nhập 2Captcha API Key..."
                  className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-xl px-3 py-2 text-xs font-mono outline-none"
                />
              </div>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
