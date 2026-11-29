# Muse Bridge Studio (Rust + Tauri v2 + `muse2api`)

Hệ thống quản lý tạo ảnh & video Muse hàng loạt xây dựng bằng **Rust (Axum + SQLite WAL)** + **Desktop Tool (Tauri v2 + React)**, tích hợp sẵn **`czg86389-hub/muse2api` (v1.6.14)** trong `services/muse2api/`.

## Điểm nổi bật

- **1 lệnh `docker compose up -d --build` chạy trọn bộ**: Tự động dựng `muse2api` (Chromium Headless + FFmpeg) và `bridge-server` nối mạng nội bộ Docker (`http://muse2api:18610`), vẫn cho phép trỏ sang URL `muse2api` trên VPS ngoài ngay trong tab **Cài Đặt Bridge**.
- **Luồng 2 bước: Tạo Ảnh → Duyệt chọn nhiều ảnh → Tạo Video** (gắn chặt theo từng Task):
  - Mỗi lệnh gửi lên là **1 Task độc lập**, nhập sẵn cả **Prompt Ảnh** & **Prompt Video**, chọn tạo **1–4 ảnh/Task**, hỗ trợ đính kèm tối đa 10 file tham chiếu (Ảnh, Video, Audio, PDF/DOCX).
  - Ảnh gốc full-res trả về đúng Task → tick chọn **1 hoặc nhiều ảnh** (theo thứ tự, ảnh #1 làm khung mở đầu) + tùy chọn kèm file gốc của Task → chỉnh sửa Prompt Video, thời lượng (`5/6/8/10s`), tỉ lệ (`9:16`, `16:9`, `1:1`, `4:3`, `3:4`) rồi bấm **Duyệt & Tạo Video** (đơn lẻ hoặc hàng loạt).
  - Nút **Tạo lại ảnh** giữ nguyên ảnh cũ của Task để so sánh, kèm nút **Xóa từng ảnh**, **Xóa từng Task** và **Dọn lịch sử**.
- **Quản lý Tài khoản, Proxy từng nick & Quota ngay trên Desktop App**:
  - Nhập Cookie đơn lẻ / hàng loạt (`hatch_sess`), tải **Chrome Extension (.zip)** trực tiếp từ app.
  - Cấu hình **HTTP / SOCKS5 Proxy riêng cho từng nick**, **Test Proxy** (xem IP đầu ra & session), xem **% Quota tuần**, **Keepalive toàn pool**.
- **Lưu trữ Cloud giữ nguyên**: Toàn bộ ảnh & video kết quả từ `muse2api` được `bridge-server` đẩy thẳng lên **Cloudflare R2 / Cloudinary** (hoặc Local Storage).
- **Dự phòng Agent Poll**: Chế độ `Agent Poll` (`muse-bootstrap.md`) cũ vẫn được giữ nguyên làm tùy chọn dự phòng trong tab **Cài Đặt Bridge** và **Tài Khoản & Proxy**.

## Chạy nhanh bằng Docker Compose (Khuyên dùng)

```bash
cp .env.example .env
# Sửa MUSE_BRIDGE_TOKEN, MUSE2API_KEY và thông số R2/Cloudinary (nếu dùng) trong .env
docker compose up -d --build
```

- `bridge-server` lắng nghe tại `http://127.0.0.1:8080`
- `muse2api` chạy nội bộ tại `http://muse2api:18610` (và bind cục bộ `127.0.0.1:18610`)

## Chạy Desktop App (Tauri v2)

```powershell
cd apps/desktop
npm install
npm run tauri dev
```

## Kiểm thử

```powershell
cargo test -p muse-bridge-server
cargo check -p muse-bridge-desktop
npm --prefix apps/desktop run build
```
