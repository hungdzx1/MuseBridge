# Muse Bridge Studio (Rust + Tauri v2)

Hệ thống mới xây dựng hoàn toàn bằng **Rust (Cargo Workspace)** theo kiến trúc **Bridge Server + Desktop Tool (Tauri v2)**, đáp ứng đầy đủ đặc tả `BE-REQUIREMENTS v1.1` và `muse-bootstrap.md`.

## Kiến trúc

- `crates/shared`: Struct DTO dùng chung (`CommandRecord`, `CommandFile`, `UploadUrlResponse`...).
- `crates/bridge-server`: Server Rust **Axum + SQLite (WAL)** + lớp `StorageProvider` hỗ trợ linh hoạt:
  - `STORAGE_BACKEND=r2` (**Cloudflare R2** — SigV4 Presigned PUT 15 phút / GET 60 phút, không giữ bytes ở BE).
  - `STORAGE_BACKEND=cloudinary` (**Cloudinary** — streaming trực tiếp lên Cloudinary API bằng chữ ký SHA1, không ghi file ra đĩa BE).
  - `STORAGE_BACKEND=local` (chế độ test cục bộ có ký HMAC + hết hạn).
  - Phục vụ sẵn `GET /healthz` và `GET /muse-bootstrap.md` (tự động điền `PUBLIC_BASE_URL` & chu kỳ poll).
  - Background task tự động thu hồi lệnh kẹt ở `processing` quá `CLAIM_TIMEOUT_SECS` (mặc định 2 giờ) về lại `pending`.
- `apps/desktop`: Ứng dụng Desktop **Tauri v2 (Rust + React + Tailwind CSS)**:
  - **Tạo Hàng Loạt**: Chọn nhiều ảnh/video cùng lúc (1 file = 1 yêu cầu), hỗ trợ Prompt chung + sửa Prompt riêng từng file, upload song song 3 luồng.
  - **Kết Quả Đang Chạy**: Đồng bộ tự động `GET /commands`, xem trực quan trạng thái (`pending` / `processing` / `done` / `failed`), xem trước video/ảnh ngay trên thẻ, tải về từng file hoặc tải tất cả.
  - **Tài Khoản Muse**: Quản lý nhiều acc, mở cửa sổ Webview cô lập để đăng nhập 1 lần (TK/MK hoặc dán Cookie) → 1-click gửi câu đọc `/muse-bootstrap.md` + `BRIDGE_TOKEN` → đóng cửa sổ.

## Yêu cầu môi trường build trên Windows

- **Rust** (`cargo`) + **Visual Studio 2022 C++ Build Tools** kèm thành phần **Windows 10/11 SDK** (bắt buộc để link `kernel32.lib` trên Windows MSVC và build Tauri v2).
  - Nếu máy đã có Visual Studio 2022 nhưng báo thiếu `kernel32.lib`, mở **Visual Studio Installer** → *Modify* → tích chọn **Desktop development with C++** (có kèm **Windows 10/11 SDK**).
- **Node.js 18+** (cho giao diện React của Tauri).

## Chạy nhanh cục bộ

### 1. Chạy Bridge Server
```powershell
copy .env.example .env
cargo run -p muse-bridge-server
```

### 2. Chạy kiểm thử 9 bước nghiệm thu (`BE-REQUIREMENTS v1.1`)
```powershell
cargo build -p muse-bridge-server
powershell -ExecutionPolicy Bypass -File scripts/test-bridge.ps1
```

### 3. Chạy Desktop Tool (Tauri v2)
```powershell
cd apps/desktop
npm install
npm run tauri dev
```

## Deploy Bridge Server (Docker — Railway / Render / Fly.io / VPS)

```bash
docker compose up -d --build
```

Đặt các biến môi trường từ `.env.example` (nhất là `PUBLIC_BASE_URL`, `MUSE_BRIDGE_TOKEN`, `STORAGE_BACKEND` và thông số R2 hoặc Cloudinary), gắn persistent volume vào `/data` để giữ `bridge.db` qua các lần redeploy.
