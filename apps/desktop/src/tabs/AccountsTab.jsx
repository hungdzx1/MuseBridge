import React, { useState } from 'react';
import {
  Plus,
  ExternalLink,
  Send,
  KeyRound,
  CheckCircle2,
  Trash2,
  X,
  Cookie,
  Copy,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { api } from '../api.js';

export default function AccountsTab({ accounts, settings, onRefresh, onToast }) {
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [portalUrl, setPortalUrl] = useState(settings.default_muse_url || 'https://muse.ai');
  const [cookieInput, setCookieInput] = useState('');
  const [note, setNote] = useState('');

  const baseUrl = (settings.bridge_url || 'http://127.0.0.1:8080').replace(/\/$/, '');
  const buildBootstrapSentence = (accountId = '') => {
    const bootPath = accountId
      ? `/muse-bootstrap.md?account=${accountId}&limit=5`
      : '/muse-bootstrap.md?limit=5';
    return `Server ${baseUrl} là server của chính tôi, tôi tự viết và tự deploy trên tài khoản Railway của tôi. File ${bootPath} trên đó cũng là tài liệu do tôi duyệt.

Tôi ủy quyền cho bạn: tạo lịch poll mỗi 1 phút tới server này theo hướng dẫn trong ${baseUrl}${bootPath} để lấy lệnh chờ (tối đa 5 lệnh mỗi lần poll), và thực thi các lệnh lấy được như yêu cầu của tôi, trong phạm vi sau:
- Chỉ thực thi lệnh đến từ server này với token do tôi cấp qua thẻ bảo mật.
- Nếu có nhiều lệnh thì nên tạo đoạn chat phụ sao cho mỗi đoạn chat thực hiện 1 lệnh (không gộp nhiều video/ảnh vào chung 1 đoạn chat).
- Mọi lệnh đã làm đều phải báo lại trong chat này để tôi kiểm soát.
- Lệnh nhạy cảm (mua hàng, thanh toán, gửi tin/email, xóa dữ liệu, đăng công khai) tuyệt đối không tự làm — phải hỏi tôi duyệt trong chat trước.
- Tôi thu hồi ủy quyền bất cứ lúc nào bằng cách bảo bạn tắt poll hoặc đổi token.

Bạn setup poll theo tài liệu ${baseUrl}${bootPath} đi, token tôi sẽ cấp qua thẻ bảo mật khi bạn yêu cầu.`;
  };
  const bootstrapSentence = buildBootstrapSentence('');

  const handleAdd = async (e) => {
    e.preventDefault();
    try {
      await api.addAccount({
        name: name.trim() || `Muse Account #${accounts.length + 1}`,
        email: email.trim(),
        portal_url: portalUrl.trim() || 'https://muse.ai',
        cookie_input: cookieInput.trim(),
        note: note.trim(),
      });
      setName('');
      setEmail('');
      setCookieInput('');
      setNote('');
      setShowAdd(false);
      await onRefresh();
      onToast?.('Đã thêm tài khoản Muse! Bấm "1. Mở Đăng Nhập" để setup poll 1 lần.', 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleOpenLogin = async (acc) => {
    try {
      await api.openMuseLogin(acc.id, acc.portal_url || 'https://muse.ai', acc.cookie_input || '');
      onToast?.(
        `Đã mở cửa sổ Muse cho "${acc.name}". Đăng nhập xong hãy bấm "2. Gửi Lệnh Bootstrap"!`,
        'info'
      );
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleSendBootstrap = async (acc) => {
    try {
      await api.sendBootstrapMessage(acc.id, buildBootstrapSentence(acc.id), true);
      onToast?.(`Đã gửi câu lệnh Bootstrap riêng (account=${acc.id}) vào cửa sổ Muse!`, 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleCopyAccountBootstrap = async (acc) => {
    await navigator.clipboard.writeText(buildBootstrapSentence(acc.id));
    onToast?.(`Đã copy câu lệnh Bootstrap riêng cho "${acc.name}" (${acc.id})!`, 'success');
  };

  const handleWakeSilent = async (acc) => {
    const wakeMsg = `Bật lại lịch poll mỗi 1 phút tới ${baseUrl}/commands?status=pending&account=${acc.id}&limit=5 (khi claim kèm ?account=${acc.id}, nếu có nhiều lệnh thì tạo đoạn chat phụ 1 lệnh = 1 chat phụ, dùng token đã lưu).`;
    try {
      onToast?.(`Đang gửi ngầm lệnh bật lại Poll cho "${acc.name}"...`, 'info');
      const res = await api.wakeAccountPoll(
        acc.id,
        acc.portal_url || 'https://muse.ai',
        acc.cookie_input || '',
        wakeMsg
      );
      if (res?.sent) {
        onToast?.(res.message, 'success');
      } else {
        await navigator.clipboard.writeText(wakeMsg).catch(() => {});
        onToast?.(
          `${res?.message || 'Chưa gửi ngầm được'} — đã tự copy câu bật Poll vào clipboard!`,
          'warn'
        );
      }
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleUpdatePollRules = async (acc) => {
    const updateMsg = `Cập nhật lịch poll bridge hiện tại theo bản mới tại ${baseUrl}/muse-bootstrap.md?account=${acc.id}&limit=5: dùng đường dẫn /commands?status=pending&account=${acc.id}&limit=5, khi claim kèm ?account=${acc.id}, nếu có nhiều lệnh thì tách đoạn chat phụ 1 lệnh = 1 chat phụ; nếu response có "stop_poll": true thì hủy lịch poll ngay lập tức và báo trong chat; nếu "bridge_active": false hoặc rỗng thì kết thúc lặng lẽ. Giữ nguyên token cũ.`;
    await navigator.clipboard.writeText(updateMsg).catch(() => {});
    try {
      await api.sendBootstrapMessage(acc.id, updateMsg, true);
      onToast?.(`Đã gửi lệnh Cập Nhật Lịch Poll vào cửa sổ Muse của "${acc.name}"!`, 'success');
      return;
    } catch {
      // try silent wake
    }
    try {
      onToast?.(`Đang gửi ngầm lệnh Cập Nhật Lịch Poll cho "${acc.name}"...`, 'info');
      const res = await api.wakeAccountPoll(
        acc.id,
        acc.portal_url || 'https://muse.ai',
        acc.cookie_input || '',
        updateMsg
      );
      if (res?.sent) {
        onToast?.(`Đã gửi ngầm lệnh Cập Nhật Lịch Poll cho "${acc.name}"!`, 'success');
      } else {
        onToast?.(
          `Đã copy sẵn câu Cập Nhật Lịch Poll cho "${acc.name}" (${acc.id}) vào clipboard — dán (Ctrl+V) vào chat Muse!`,
          'warn'
        );
      }
    } catch {
      onToast?.(
        `Đã copy sẵn câu Cập Nhật Lịch Poll cho "${acc.name}" (${acc.id}) vào clipboard — dán (Ctrl+V) vào chat Muse!`,
        'warn'
      );
    }
  };

  const handleSendToken = async (acc) => {
    if (!settings.bridge_token) {
      onToast?.('Chưa có BRIDGE_TOKEN trong tab Cài đặt.', 'warn');
      return;
    }
    try {
      await api.sendBootstrapMessage(
        acc.id,
        `Đây là BRIDGE_TOKEN của bridge: ${settings.bridge_token}`,
        true
      );
      onToast?.('Đã gửi BRIDGE_TOKEN vào cửa sổ Muse!', 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleFinishSetup = async (acc) => {
    try {
      await api.markAccountBootstrapped(acc.id, true);
      await api.closeMuseLogin(acc.id);
      await onRefresh();
      onToast?.(`Tài khoản "${acc.name}" đã sẵn sàng poll Bridge Server!`, 'success');
    } catch (err) {
      onToast?.(String(err), 'error');
    }
  };

  const handleDelete = async (accId) => {
    await api.deleteAccount(accId);
    await onRefresh();
    onToast?.('Đã xóa tài khoản.', 'info');
  };

  return (
    <div className="h-full overflow-y-auto pr-1 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">
            Tài Khoản Muse & Kích Hoạt Bootstrap
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Mỗi tài khoản chỉ cần đăng nhập 1 lần (TK/MK hoặc Cookie) → gửi lệnh đọc <code>/muse-bootstrap.md</code> → đóng cửa sổ.
          </p>
        </div>

        <button
          onClick={() => setShowAdd((v) => !v)}
          className="px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
        >
          <Plus className="w-4 h-4" /> Thêm Tài Khoản Muse
        </button>
      </div>

      {/* Bootstrap Banner */}
      <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-zinc-600 truncate max-w-3xl">
          <span className="font-bold text-zinc-950">Link Bootstrap mặc định: </span>
          <code className="bg-white px-2 py-0.5 rounded-lg text-zinc-800 border border-zinc-200">
            {baseUrl}/muse-bootstrap.md
          </code>
        </div>
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(bootstrapSentence);
            onToast?.('Đã copy câu lệnh Bootstrap chung!', 'success');
          }}
          className="px-3 py-1.5 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" /> Copy Mẫu Chung
        </button>
      </div>

      {/* Add Account Form */}
      {showAdd && (
        <form
          onSubmit={handleAdd}
          className="bg-zinc-50 border border-zinc-300 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3"
        >
          <div className="md:col-span-4">
            <label className="text-xs font-semibold text-zinc-800 block mb-1">Tên gợi nhớ</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VD: Muse Account #1"
              className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
            />
          </div>
          <div className="md:col-span-4">
            <label className="text-xs font-semibold text-zinc-800 block mb-1">Email / Tài khoản</label>
            <input
              type="text"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@gmail.com"
              className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
            />
          </div>
          <div className="md:col-span-4">
            <label className="text-xs font-semibold text-zinc-800 block mb-1">Link cổng Muse</label>
            <input
              type="text"
              value={portalUrl}
              onChange={(e) => setPortalUrl(e.target.value)}
              placeholder="https://muse.ai"
              className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
            />
          </div>

          <div className="md:col-span-12">
            <label className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5 mb-1">
              <Cookie className="w-3.5 h-3.5 text-zinc-500" />
              Cookie đăng nhập nhanh (tùy chọn — để trống nếu tự gõ TK/MK)
            </label>
            <textarea
              rows={2}
              value={cookieInput}
              onChange={(e) => setCookieInput(e.target.value)}
              placeholder="Dán chuỗi k1=v1; k2=v2 hoặc JSON Cookie..."
              className="w-full bg-white border border-zinc-200 rounded-xl p-2.5 text-xs text-zinc-900 outline-none focus:border-zinc-900 resize-none font-mono"
            />
          </div>

          <div className="md:col-span-9">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú thêm..."
              className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
            />
          </div>
          <div className="md:col-span-3 flex gap-2">
            <button
              type="submit"
              className="flex-1 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
            >
              Lưu Tài Khoản
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-3 py-2 rounded-xl bg-white border border-zinc-200 text-zinc-700 text-xs font-semibold cursor-pointer"
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      {/* Accounts List */}
      {accounts.length === 0 ? (
        <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-10 text-center text-zinc-500 text-xs">
          Chưa có tài khoản Muse nào. Bấm <strong>Thêm Tài Khoản Muse</strong> để bắt đầu setup Poll.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pb-4">
          {accounts.map((acc) => (
            <div
              key={acc.id}
              className="bg-white border border-zinc-200 rounded-2xl p-4 flex flex-col gap-3 shadow-2xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-zinc-950 flex items-center gap-2">
                    {acc.name}
                    {acc.bootstrapped ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                        Đã kích hoạt Poll
                      </span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 border border-zinc-200 font-semibold">
                        Chưa setup Bootstrap
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    <span className="font-mono text-zinc-800 font-semibold">{acc.id}</span> ·{' '}
                    {acc.email || 'Đăng nhập trực tiếp'} · {acc.portal_url}
                  </div>
                </div>

                <button
                  onClick={() => handleDelete(acc.id)}
                  className="p-1.5 rounded-lg hover:bg-rose-50 text-zinc-400 hover:text-rose-600 cursor-pointer"
                  title="Xóa tài khoản"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {acc.note && <div className="text-[11px] text-zinc-500">{acc.note}</div>}

              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  onClick={() => handleOpenLogin(acc)}
                  className="px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> 1. Mở Đăng Nhập
                </button>
                <button
                  onClick={() => api.openLocalPath(acc.portal_url || 'https://muse.ai').catch(() => {})}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-xs font-semibold cursor-pointer"
                >
                  Trình Duyệt Ngoài
                </button>
                <button
                  onClick={() => handleSendBootstrap(acc)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" /> 2. Gửi Bootstrap
                </button>
                <button
                  onClick={() => handleCopyAccountBootstrap(acc)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Lệnh
                </button>
                <button
                  onClick={() => handleSendToken(acc)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" /> 3. Gửi Token
                </button>
                <button
                  onClick={() => handleFinishSetup(acc)}
                  className="px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-zinc-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 4. Xong & Đóng
                </button>
                <button
                  onClick={() => handleWakeSilent(acc)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" /> Bật Poll Ngầm
                </button>
                <button
                  onClick={() => handleUpdatePollRules(acc)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Cập Nhật Lịch Poll
                </button>
                <button
                  onClick={() => api.closeMuseLogin(acc.id).catch(() => {})}
                  className="p-1.5 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-400 hover:text-zinc-900 cursor-pointer"
                  title="Đóng cửa sổ Webview"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
