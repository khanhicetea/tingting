# 🔔 TingTing

**Trình quản lý & đối soát biến động số dư ngân hàng cá nhân tự host (self-hosted)** — tiếp nhận tin nhắn/thông báo ngân hàng qua Webhook, tự động phân tích đa ngân hàng nhờ AI, chống trùng lặp tuyệt đối, tự tạo mã VietQR chờ chuyển khoản kèm callback tự động, và trực quan hóa dòng tiền trên giao diện WebUI gọn nhẹ.

- **100% Self-Hosted, không CDN, không theo dõi**: Dữ liệu nằm hoàn toàn trong tệp SQLite trên máy chủ của bạn; toàn bộ giao diện (DaisyUI + Tailwind CSS) được đóng gói và serve trực tiếp từ server, không tải bất kỳ tài nguyên nào từ CDN hay bên thứ ba.
- **Nhẹ & Không phụ thuộc thư viện ngoài**: Bản Node.js (`>= 22.5`) dùng sẵn `node:sqlite`, **0 npm dependencies**, khởi chạy trong tích tắc.
- **Thêm ngân hàng không cần biết Regex**: Copy prompt mẫu có sẵn, gửi cho AI (ChatGPT / Gemini / Claude) rồi dán JSON kết quả vào WebUI.
- **Sẵn sàng tích hợp với AI Coding Agent**: Tích hợp sẵn trang xuất `llms.txt` giúp Claude Code, Cursor, Codex, Antigravity, Copilot... viết code tích hợp API chính xác ngay lần đầu.

---

## Mục lục

- [✨ Tính năng nổi bật](#-tính-năng-nổi-bật)
- [⚙️ Cách hoạt động](#️-cách-hoạt-động)
- [🚀 Hướng dẫn triển khai](#-hướng-dẫn-triển-khai)
- [📱 Hướng dẫn tự động chuyển tiếp thông báo ngân hàng trên iOS](#-hướng-dẫn-tự-động-chuyển-tiếp-thông-báo-ngân-hàng-trên-ios)
- [🤖 Hướng dẫn sử dụng AI để tích hợp](#-hướng-dẫn-sử-dụng-ai-để-tích-hợp)
- [📁 Cấu trúc dự án & Tài liệu kỹ thuật](#-cấu-trúc-dự-án--tài-liệu-kỹ-thuật)
- [⚠️ Lưu ý quan trọng & Miễn trừ trách nhiệm](#️-lưu-ý-quan-trọng--miễn-trừ-trách-nhiệm)
- [📜 Giấy phép](#-giấy-phép)

---

## ✨ Tính năng nổi bật

### 1. Tiếp nhận Webhook thô & Chống trùng lặp tuyệt đối
- Hỗ trợ nhận dữ liệu qua `POST /webhook/raw` ở nhiều định dạng: `text/plain`, `application/json` (hỗ trợ các trường `raw`, `text`, `message`, `body`, `content`), và `application/x-www-form-urlencoded`.
- Tự động chuẩn hóa nội dung và tính mã băm **SHA-256** (`raw_hash` duy nhất). Nếu điện thoại hoặc công cụ chuyển tiếp gửi trùng cùng một tin nhắn nhiều lần, hệ thống vẫn trả `200 OK` (tránh retry vô hạn), ghi log `duplicate` và chỉ giữ duy nhất 1 giao dịch.
- Lưu toàn bộ lịch sử webhook vào bảng `hook_events` với trạng thái rõ ràng: `parsed`, `unmatched`, `duplicate`, `error`.
- Hỗ trợ tùy chọn **`ignore_unmatched_events`** theo từng ngân hàng để tự động bỏ qua tin nhắn không phải giao dịch (như mã OTP, thông báo khuyến mãi).

### 2. Tự động phân tích đa ngân hàng với sự hỗ trợ của AI
- Không cần viết tay biểu thức chính quy (Regex). Hệ thống tự sinh **AI Prompt** từ tin nhắn thô thực tế để bạn dán vào ChatGPT / Gemini / Claude.
- Nếu tin nhắn không ghi rõ tên ngân hàng, AI sẽ chủ động hỏi lại bạn trước khi xuất cấu hình JSON hoàn chỉnh.
- Hỗ trợ **Test Regex trực tiếp** trước khi lưu, xử lý tốt số dư bị che (`.... VND`, `***` → `null`), chuẩn hóa tiền tệ về số nguyên (VND), và **Re-parse** lại toàn bộ tin nhắn `unmatched` cũ chỉ bằng một cú bấm.

### 3. Chờ chuyển khoản (Awaiting Transactions), VietQR & Auto-Webhook
- Tạo đơn chờ nhận tiền kèm mã đối soát tự sinh (`Alphanum{12}`) hoặc mã tùy chọn, đặt thời hạn hiệu lực (mặc định 1 giờ).
- Tự động sinh ảnh mã **VietQR** (chuẩn NAPAS, tích hợp danh mục 78 ngân hàng Việt Nam) điền sẵn số tài khoản, số tiền và nội dung chuyển khoản.
- Khi có giao dịch tiền vào (`direction = "in"`) khớp **mã chuyển khoản + số tiền** (và ngân hàng nếu chỉ định), TingTing tự động chuyển trạng thái đơn sang `matched` và **bắn HTTP Callback Webhook** (tùy chỉnh URL, Method, Headers) về ứng dụng/bot/website cá nhân của bạn.

### 4. Giao diện WebUI quản trị gọn nhẹ (`/web`)
Xây dựng bằng HTML/JS thuần + DaisyUI/Tailwind đóng gói sẵn trong mã nguồn (không cần bước build, **không gọi CDN ngoài**, tự nén gzip & cache cục bộ), hỗ trợ **Sáng/Tối (Light/Dark)** và tối ưu cho cả máy tính lẫn điện thoại với 6 màn hình chính:
1. **Thống kê**: KPI Tiền vào / Tiền ra / Ròng / Số giao dịch, biểu đồ dòng tiền theo thời gian (`Hôm nay`, `Hôm qua`, `7 ngày`, `30 ngày`, `Tháng này`, `Tháng trước`, `Năm nay`, `Tất cả`, tùy chọn ngày) và bảng tổng hợp theo từng ngân hàng.
2. **Giao dịch**: Tra cứu, lọc theo ngân hàng/chiều giao dịch/từ khóa (nội dung, mã GD, người gửi, STK), xem chi tiết tin nhắn gốc.
3. **Chờ CK**: Tạo đơn chờ chuyển khoản, xem/tải mã VietQR, theo dõi trạng thái khớp lệnh & log phản hồi của outgoing webhook.
4. **Hook Events**: Xem nhật ký webhook đến, bấm **Copy AI Prompt**, **Re-parse** từng sự kiện hoặc toàn bộ sự kiện chưa khớp, và **Test Webhook** giả lập trực tiếp ngay trên giao diện.
5. **Cài đặt**: Thiết lập múi giờ/tiền tệ mặc định, dán JSON từ AI để thêm ngân hàng, khai báo STK & tên chủ tài khoản nhận VietQR, dọn dẹp dữ liệu riêng theo từng ngân hàng.
6. **LLMs / API**: Tạo nhanh tài liệu chuẩn `llms.txt` theo từng mục đích để copy/tải về đưa cho AI Coding Agent.

### 5. Bảo mật tách biệt 2 lớp
- **`API_KEY`**: Chỉ có quyền gửi dữ liệu vào `POST /webhook/raw` (hỗ trợ qua header `X-Api-Key`, `Authorization: Bearer`, hoặc query `?api_key=`). **Không thể** dùng để truy cập `/api/*` hay WebUI.
- **`ADMIN_PASSWORD`**: Dành riêng cho đăng nhập WebUI (`/web` dùng cookie `HttpOnly` ký HMAC-SHA256 không lưu trạng thái trong DB) và gọi các API quản trị (`/api/*` qua cookie hoặc header `X-Admin-Password`).
- Tự động che (redact) toàn bộ header nhạy cảm (`x-api-key`, `x-admin-password`, `authorization`, `cookie`) trước khi lưu log.

---

## ⚙️ Cách hoạt động

### 1. Luồng tiếp nhận & xử lý thông báo ngân hàng

```mermaid
flowchart TD
    A["Thông báo App ngân hàng / SMS (iPhone iOS 27+, Android)"] -->|"POST /webhook/raw (X-Api-Key)"| B["TingTing Server"]
    B --> C{"Kiểm tra trùng lặp (SHA-256 raw_hash)"}
    C -->|"Đã tồn tại"| D["Ghi log duplicate & trả 200 OK"]
    C -->|"Tin mới"| E["Chạy Bank Regex theo độ ưu tiên"]
    E -->|"Khớp cấu hình"| F["Lưu transactions & hook_events (parsed)"]
    E -->|"Chưa có ngân hàng"| G["Lưu hook_events (unmatched)"]
    G -.->|"Copy AI Prompt → Import JSON"| E
    F --> H["WebUI (/web): Thống kê & Tra cứu"]
    F -->|"Giao dịch tiền vào (in)"| I{"Khớp đơn Chờ CK (Mã + Số tiền)?"}
    I -->|"Khớp"| J["Cập nhật matched & bắn Callback Webhook"]
```

### 2. Luồng đối soát chuyển khoản tự động bằng VietQR

```mermaid
sequenceDiagram
    participant App as Ứng dụng / Bot của bạn
    participant TT as TingTing Server
    participant User as Người chuyển khoản
    participant Bank as Ngân hàng & Điện thoại

    App->>TT: POST /api/awaiting-transactions (số tiền, webhook_url)
    TT-->>App: Trả về mã code (VD: A7B9K2M4P6Q8) + ảnh VietQR (base64 PNG)
    App->>User: Hiển thị mã VietQR & nội dung chuyển khoản
    User->>Bank: Quét QR & chuyển khoản thành công
    Bank->>TT: Điện thoại forward thông báo App / SMS → POST /webhook/raw
    TT->>TT: Parse giao dịch + Đối soát mã code & số tiền
    TT->>App: Bắn Outgoing Webhook xác nhận đã nhận tiền
    App-->>User: Kích hoạt dịch vụ / Xác nhận đơn hàng
```

---

## 🚀 Hướng dẫn triển khai

> [!IMPORTANT]
> Khi triển khai thực tế để nhận webhook từ iPhone/điện thoại, hãy đặt TingTing sau một **Reverse Proxy có HTTPS** (như **Cloudflare Tunnel**, **Caddy**, hoặc **Nginx + Let's Encrypt**) và luôn đổi `API_KEY` lẫn `ADMIN_PASSWORD` thành chuỗi ngẫu nhiên mạnh.

### Cách 1: Triển khai 1 chạm lên Cloudflare Workers + D1 (Miễn phí, có sẵn HTTPS)

Không cần thuê VPS hay cấu hình Reverse Proxy — bấm nút bên dưới để tự động tạo database **Cloudflare D1**, chạy migration và triển khai kèm WebUI trên hạ tầng Cloudflare (gói Free đã đủ cho nhu cầu cá nhân):

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/khanhicetea/tingting/tree/main/cloudflare)

> Trong bước cấu hình trên Cloudflare Dashboard, hãy nhập `API_KEY` (dùng cho Webhook), `ADMIN_PASSWORD` (đăng nhập `/web`), và tùy chọn `SESSION_SECRET`. Xem thêm hướng dẫn chạy local / CLI tại [cloudflare/README.md](./cloudflare/README.md).

### Cách 2: Chạy nhanh bằng Docker Image có sẵn (Self-hosted VPS)

Ảnh Docker đa kiến trúc (`linux/amd64`, `linux/arm64`) được build tự động trên GitHub Container Registry:

```bash
docker pull ghcr.io/khanhicetea/tingting:latest

docker run -d --name tingting \
  --restart unless-stopped \
  -p 3000:3000 \
  -v tingting-data:/data \
  -e API_KEY="thay-bang-webhook-api-key-manh" \
  -e ADMIN_PASSWORD="thay-bang-mat-khau-admin-manh" \
  -e DEFAULT_TIMEZONE="+07:00" \
  -e DEFAULT_CURRENCY="VND" \
  ghcr.io/khanhicetea/tingting:latest
```

Hoặc dùng **`docker-compose.yml`**:

```yaml
services:
  tingting:
    image: ghcr.io/khanhicetea/tingting:latest
    container_name: tingting
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - ./data:/data
    environment:
      API_KEY: "thay-bang-webhook-api-key-manh"
      ADMIN_PASSWORD: "thay-bang-mat-khau-admin-manh"
      SESSION_SECRET: "chuoi-ngau-nhien-ky-cookie-tuy-chon"
      DEFAULT_TIMEZONE: "+07:00"
      DEFAULT_CURRENCY: "VND"
```

Khởi chạy:

```bash
docker compose up -d
```

### Cách 3: Tự build Docker từ mã nguồn

Build từ **thư mục gốc của repository** (bắt buộc để đóng gói kèm `db/schema.sql`):

```bash
git clone https://github.com/khanhicetea/tingting.git
cd tingting
docker build -f node/Dockerfile -t tingting:latest .
```

### Cách 4: Chạy trực tiếp với Node.js (`>= 22.5`)

Không cần `npm install` vì không dùng bất kỳ package bên ngoài nào:

```bash
git clone https://github.com/khanhicetea/tingting.git
cd tingting/node
cp .env.example .env
# Mở file .env để chỉnh API_KEY và ADMIN_PASSWORD
npm start
```

Chạy bộ test kiểm tra:

```bash
npm test
```

### Bảng biến môi trường

| Biến môi trường | Mặc định | Mô tả |
|---|---|---|
| `HOST` | `127.0.0.1` (`0.0.0.0` trong Docker) | Địa chỉ lắng nghe của HTTP server |
| `PORT` | `3000` | Cổng dịch vụ |
| `API_KEY` | *(bắt buộc)* | Khóa bí mật chỉ dùng cho `POST /webhook/raw` |
| `ADMIN_PASSWORD` | *(bắt buộc)* | Mật khẩu đăng nhập `/web` và gọi `/api/*` |
| `SESSION_SECRET` | *(tùy chọn)* | Chuỗi muối (salt) bổ sung để ký cookie phiên đăng nhập |
| `SESSION_TTL_SECONDS` | `604800` (7 ngày) | Thời gian sống của phiên đăng nhập WebUI (tính bằng giây) |
| `DB_PATH` | `./data/tingting.sqlite` (`/data/tingting.sqlite` trong Docker) | Đường dẫn tệp cơ sở dữ liệu SQLite |
| `DEFAULT_TIMEZONE` | `+07:00` | Múi giờ mặc định để phân tích thời gian & gom nhóm thống kê |
| `DEFAULT_CURRENCY` | `VND` | Đơn vị tiền tệ mặc định khi tin nhắn không ghi rõ |
| `IOS_SHORTCUT_ICLOUD_URL` | *(tùy chọn)* | Liên kết iCloud Share (`https://www.icloud.com/shortcuts/...`) để cài nhanh Shortcut 1 chạm từ WebUI (cũng có thể chỉnh trực tiếp trên WebUI) |
| `IOS_SHORTCUT_NAME` | `TingTing-Forward` | Tên phím tắt được gọi bởi Auto-Config URL scheme (`shortcuts://run-shortcut`) |

### Kiểm tra sau khi triển khai

1. Mở trình duyệt tại `http://localhost:3000/web` (hoặc `https://domain-cua-ban/web`) và đăng nhập bằng `ADMIN_PASSWORD`.
2. Gửi thử một tin nhắn mẫu qua `curl`:

```bash
curl -X POST http://localhost:3000/webhook/raw \
  -H "X-Api-Key: thay-bang-webhook-api-key-manh" \
  -H "Content-Type: text/plain; charset=utf-8" \
  --data-raw 'Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD 0000ICBVC000DEMO QR - NGUYEN VAN A chuyen tien; tai iPay'
```

3. Kiểm tra lại trên WebUI ở tab **Hook Events** hoặc **Giao dịch**.

---

## 📱 Hướng dẫn tự động chuyển tiếp thông báo ngân hàng trên iOS

Hiện nay hầu hết ngân hàng đều gửi biến động số dư qua **thông báo ứng dụng (App Push Notification / OTT)** thay vì SMS Banking. Từ **iOS 27+**, ứng dụng **Phím tắt (Shortcuts)** tích hợp sẵn điều kiện kích hoạt theo **Thông báo (Notification)**, cho phép iPhone tự động chuyển tiếp nội dung thông báo từ App ngân hàng về TingTing hoàn toàn trong nền mà không cần cài ứng dụng bên thứ ba hay jailbreak.

### Cách nhanh nhất (Khuyên dùng): Cài nhanh từ WebUI trên iPhone (iCloud Link + Auto-Config)

TingTing tích hợp sẵn bảng **Cài nhanh iOS Shortcut** ngay trong tab **Cài đặt & Bank** (`/web#ios-shortcut`) giúp bạn cài phím tắt dùng chung **`TingTing-Forward`** và tự động nạp Webhook URL + `API_KEY` mà **không cần gõ tay**:

1. **Mở TingTing WebUI trên Safari iPhone**:
   - Truy cập `https://<domain-cua-ban>/web#ios-shortcut` trên iPhone *(hoặc mở `/web` trên máy tính → tab **Cài đặt & Bank** rồi dùng Camera iPhone quét mã QR hiện sẵn)* và đăng nhập quản trị.
2. **Bước 1 — Bấm `📲 Cài đặt Shortcut`**:
   - Nếu server đã gắn **iCloud Share Link** (`IOS_SHORTCUT_ICLOUD_URL` hoặc dán trực tiếp trong WebUI), Safari mở thẳng màn hình **Thêm phím tắt (Add Shortcut)** chỉ với 1 chạm.
   - Nếu chưa gắn iCloud Link, bạn có thể bấm tải trực tiếp file [`TingTing-Forward.shortcut`](./shortcuts/TingTing-Forward.shortcut) đã được ký Apple sẵn *(mở trong app Tệp/Files trên iPhone để thêm vào Shortcuts)* — hoặc mở file đó trên Mac/iPhone → **Chia sẻ → Sao chép liên kết iCloud** rồi dán vào mục cấu hình iOS Shortcut trên WebUI để lần sau cài 1 chạm.
3. **Bước 2 — Bấm `⚡ Tự động cấu hình Shortcut`**:
   - WebUI tự gọi `shortcuts://run-shortcut` truyền Webhook URL + `API_KEY` vào **`TingTing-Forward`**.
   - Phím tắt tự lưu cấu hình vào `iCloud Drive/Shortcuts/tingting-config.txt` và hiện thông báo xác nhận *"TingTing đã cấu hình xong!"*.
   - Bạn có thể bấm thêm **`🧪 Gửi thử 1 tin nhắn từ iPhone`** để kiểm tra ngay kết nối về tab **Hook Events**.
4. **Bước 3 — Gắn vào Tự động hóa Thông báo (iOS 27+)**:
   *(Do giới hạn của Apple, Tự động hóa cá nhân cần tạo trực tiếp trên iPhone 1 lần cho mỗi App ngân hàng.)*
   - Mở **Phím tắt (Shortcuts)** → tab **Tự động hóa (Automation)** → nhấn **`+`**.
   - Chọn **Thông báo (Notification)** *(When I receive a notification)* → chọn **App ngân hàng** (VD: *VietinBank iPay*, *VCB Digibank*, *Techcombank Mobile*, *MB Bank*, *ACB ONE*...).
   - *(Khuyên dùng)* Thêm **Bộ lọc (Filter)** theo **Nội dung (Body)** hoặc **Tiêu đề (Title)** chứa từ khóa giao dịch (VD: `VND`, `Biến động`, `Giao dịch`, `Số dư`...) để tránh gửi thông báo quảng cáo.
   - Chọn **Chạy ngay lập tức (Run Immediately)**, tắt **Thông báo khi chạy (Notify When Run)** → **Tiếp (Next)** → **Tự động hóa trống mới**.
   - Thêm duy nhất 1 tác vụ: **Chạy phím tắt (Run Shortcut)** → chọn **`TingTing-Forward`** → mở rộng mũi tên (`>`) chọn **Đầu vào (Input)** = **Thông báo → Nội dung (Body)** → nhấn **Xong (Done)**.

> [!TIP]
> **Tự build & ký lại file Shortcut (trên macOS):** Mã nguồn tạo file `.shortcut` nằm tại [shortcuts/build-shortcut.mjs](./shortcuts/build-shortcut.mjs). Bạn có thể chạy `node shortcuts/build-shortcut.mjs` trên macOS để sinh lại và ký số (`shortcuts sign --mode anyone`) file `TingTing-Forward.shortcut` bất cứ lúc nào.

### Cách thủ công (không dùng Shortcut mẫu): Tự tạo Automation trực tiếp trên iOS 27+

Nếu bạn muốn tự cấu hình trực tiếp từng bước trong Automation mà không cài `TingTing-Forward`:

1. **Tạo Tự động hóa mới**
   - Mở ứng dụng **Phím tắt (Shortcuts)** → tab **Tự động hóa (Automation)** → nhấn **`+`** → chọn **Thông báo (Notification)**.
   - Chọn **Ứng dụng (App)** ngân hàng, thiết lập **Bộ lọc (Filter)** (VD: `VND`), chọn **Chạy ngay lập tức (Run Immediately)** → **Tiếp (Next)** → **Tự động hóa trống mới**.
2. **Thêm tác vụ gửi Webhook**
   - Nhấn **Thêm tác vụ (Add Action)** → chọn **Lấy nội dung của URL (Get Contents of URL)**.
   - **URL**: `https://<domain-cua-ban>/webhook/raw`
   - Mở rộng (`>`):
     - **Phương thức (Method)**: **`POST`**
     - **Tiêu đề (Headers)**: `X-Api-Key` = `<API_KEY của bạn>`
     - **Nội dung yêu cầu (Request Body)**: **`JSON`** → thêm trường kiểu **Văn bản (Text)**:
       - Khóa (Key): `raw`
       - Văn bản (Text): chọn **Đầu vào phím tắt (Shortcut Input)** / **Thông báo (Notification)** → thuộc tính **Nội dung (Body)** *(hoặc ghép `Title` + xuống dòng + `Body` nếu cần)*.
3. **Lưu & Kiểm tra**
   - Nhấn **Xong (Done)**, đảm bảo App ngân hàng đã bật **Cho phép thông báo (Allow Notifications)**, sau đó thử chuyển khoản nhỏ (VD: 10.000đ) và kiểm tra tab **Hook Events**.

### Cách phụ (Tùy chọn): Chuyển tiếp từ SMS (iOS 17+), Email hoặc Android

SMS Banking hiện ít được dùng do phát sinh phí hàng tháng, nhưng vẫn có thể dùng làm nguồn thay thế nếu bạn chưa lên iOS 27 hoặc ngân hàng hỗ trợ SMS/Email:

- **SMS trên iOS 17+**: Vào **Phím tắt → Tự động hóa → `+` → Tin nhắn (Message)**, chọn **Người gửi (Sender)** là đầu số/tên ngân hàng (VD: `VietinBank`, `VCB`, `MBBank`...) hoặc **Tin nhắn chứa (Message Contains)** là `VND`, chọn **Chạy ngay lập tức (Run Immediately)**, rồi thêm tác vụ **Lấy nội dung của URL (Get Contents of URL)** tương tự trên với trường `raw` lấy từ **Đầu vào phím tắt (Shortcut Input → Nội dung / Content)**.
- **Email trên iOS 17+**: Nếu ngân hàng gửi biến động số dư qua email, dùng trigger **Email** theo địa chỉ người gửi của ngân hàng và forward nội dung về `POST /webhook/raw`.
- **Android**: Dùng các ứng dụng đọc thông báo hệ thống (như *MacroDroid*, *Tasker*, *Notification Forwarder*) để tự động gửi nội dung thông báo App ngân hàng (hoặc SMS) qua `POST /webhook/raw`.

---

## 🤖 Hướng dẫn sử dụng AI để tích hợp

TingTing được thiết kế xoay quanh AI ở cả **hai khâu**: khai báo ngân hàng mới (cho người dùng phổ thông) và viết code tích hợp API vào hệ thống khác (cho lập trình viên / AI Coding Agent).

### 1. Dùng AI để thêm ngân hàng mới (Không cần biết Regex)

```mermaid
flowchart LR
    S1["1. Tin nhắn mẫu về Hook Events (unmatched)"] --> S2["2. Bấm Copy AI Prompt"]
    S2 --> S3["3. Dán vào ChatGPT / Gemini / Claude"]
    S3 --> S4["4. Copy JSON dán vào Cài đặt"]
    S4 --> S5["5. Test Regex → Lưu → Re-parse"]
```

1. Gửi một tin nhắn giao dịch thật từ điện thoại (hoặc mở tab **Hook Events** → bấm **Test Webhook** rồi dán nguyên văn 1 tin nhắn mẫu vào).
2. Ở dòng sự kiện vừa tạo (trạng thái `unmatched`), bấm **Copy AI Prompt** (hoặc **Xem Prompt**).
3. Dán toàn bộ prompt đó vào **ChatGPT**, **Gemini** hoặc **Claude**.
   - *Lưu ý*: Nếu tin nhắn mẫu không thể hiện rõ tên ngân hàng, AI sẽ hỏi lại bạn tên ngân hàng trước rồi mới tạo JSON để bạn không phải tự sửa tay.
4. Copy khối JSON mà AI trả về → vào tab **Cài đặt** → dán vào ô **Import JSON từ AI**.
5. Bấm **Test Regex** để xem trước kết quả tách (số tiền, chiều vào/ra, thời gian, số dư, nội dung, mã giao dịch...).
6. Bấm **Lưu ngân hàng**, sau đó bấm **Re-parse unmatched** để hệ thống tự động phân tích lại các tin nhắn cũ chưa khớp.
7. *(Tùy chọn)* Nhấn chỉnh sửa ngân hàng vừa thêm để nhập **Số tài khoản (STK)** và **Tên chủ tài khoản** nhằm bật tính năng tạo mã **VietQR** trong tab **Chờ CK**.

### 2. Dùng AI Coding Agent tích hợp API với `llms.txt`

Nếu bạn muốn tích hợp TingTing vào website bán hàng cá nhân, bot Telegram/Discord, Notion, Google Sheets hay ứng dụng riêng bằng các AI Coding Agent (**Claude Code**, **Cursor**, **OpenAI Codex**, **Antigravity**, **GitHub Copilot**...):

1. Mở WebUI TingTing (`/web`) → chuyển sang tab **LLMs / API**.
2. Kiểm tra/nhập đúng **Base URL** thực tế của server TingTing (VD: `https://tingting.yourdomain.com`).
3. Chọn **Chế độ tài liệu (Preset)** phù hợp nhu cầu:
   - **`Full API (llms.txt)`**: Đầy đủ toàn bộ tài liệu API (thống kê, giao dịch, chờ chuyển khoản, webhook).
   - **`Tra cứu & Đối soát GD`**: Tập trung vào luồng tạo đơn chờ chuyển khoản (`POST /api/awaiting-transactions`), hiển thị ảnh VietQR và nhận callback webhook xác nhận thanh toán.
   - **`Gửi Webhook Forwarder`**: Tập trung vào cách gửi `POST /webhook/raw` từ script, bot hoặc app di động.
4. Bấm **Copy llms.txt** (hoặc **Tải llms.txt** để lưu vào thư mục dự án của bạn).
5. Đưa nội dung đó cho AI Coding Agent kèm yêu cầu, ví dụ:
   > *"Dựa theo tài liệu `llms.txt` của TingTing đính kèm, hãy viết giúp tôi API tạo đơn chờ chuyển khoản VietQR kèm endpoint nhận callback webhook để tự động cập nhật trạng thái đơn hàng khi nhận đủ tiền."*

---

## 📁 Cấu trúc dự án & Tài liệu kỹ thuật

| Đường dẫn | Mô tả |
|---|---|
| [SPEC.md](./SPEC.md) | Tài liệu đặc tả sản phẩm, lược đồ CSDL, định dạng Bank Regex JSON và chuẩn HTTP API |
| [AGENTS.md](./AGENTS.md) | Hướng dẫn kỹ thuật & quy tắc đồng bộ giữa các runtime port |
| [db/schema.sql](./db/schema.sql) | Lược đồ SQLite / Cloudflare D1 chuẩn duy nhất dùng chung |
| [./node](./node) | **Phiên bản Node.js** (sẵn sàng chạy, 0 npm dependencies, Node `>= 22.5`) |
| [./php](./php) | Phiên bản PHP (`>= 8.2`, PDO SQLite) *(đang lên kế hoạch)* |
| [./cloudflare](./cloudflare) | **Phiên bản Cloudflare Workers + D1** (sẵn sàng chạy, hỗ trợ 1-click Deploy) |

---

## ⚠️ Lưu ý quan trọng & Miễn trừ trách nhiệm

> [!CAUTION]
> Vui lòng đọc kỹ trước khi triển khai và sử dụng:
>
> 1. **Chỉ dành cho mục đích sử dụng cá nhân (Personal Use Only)**: TingTing là dự án mã nguồn mở được phát triển nhằm phục vụ nhu cầu theo dõi biến động số dư và tự động hóa tác vụ **cá nhân**. Dự án không phải là cổng thanh toán thương mại được cấp phép hay dịch vụ tài chính trung gian.
> 2. **Không theo dõi, không thu thập dữ liệu, không CDN ngoài (No Tracking)**: Dự án không chứa bất kỳ mã theo dõi (analytics/telemetry) nào và không gửi hay tải bất kỳ tài nguyên nào từ máy chủ của tác giả hay CDN bên thứ ba. Toàn bộ dữ liệu giao dịch và tài nguyên WebUI (DaisyUI, Tailwind CSS) đều được phục vụ 100% từ chính máy chủ do bạn tự vận hành.
> 3. **Miễn trừ trách nhiệm (Disclaimer)**: Phần mềm được cung cấp theo nguyên trạng (**"AS IS"**), không kèm bất kỳ cam kết bảo đảm nào. Tác giả và những người đóng góp **không liên quan và không chịu bất kỳ trách nhiệm nào** đối với mục đích sử dụng của người dùng, cũng như mọi rủi ro, tổn thất, sai lệch đối soát, sự cố bảo mật máy chủ, hoặc vấn đề tuân thủ pháp luật / điều khoản sử dụng của ngân hàng phát sinh trong quá trình bạn tự triển khai và sử dụng dự án này. Bạn hoàn toàn tự chịu trách nhiệm bảo vệ `API_KEY`, `ADMIN_PASSWORD`, máy chủ và dữ liệu tài chính của chính mình.

---

## 📜 Giấy phép

Dự án được phát hành theo giấy phép **MIT License**.

```text
MIT License

Copyright (c) 2026 TingTing Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
