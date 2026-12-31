# TDTU HUB v1.3.3 – Hướng dẫn kết nối để kích hoạt production

Mã nguồn đã được kiểm tra cục bộ. Các bước dưới đây là phần cần thao tác trong tài khoản Supabase, GitHub và Vercel của bạn. Chat không cần và không nên nhận bất kỳ secret nào.

## A. Kiểm tra mã nguồn trên máy

1. Tải và giải nén `TDTU_HUB_TDTU_v1.3.3.zip`.
2. Mở terminal tại đúng thư mục gốc chứa `index.html`, `package.json`, `api/` và `supabase/`.
3. Cần Node.js 20 trở lên.
4. Chạy:

```bash
npm test
npm run preflight
```

`npm run preflight` hiện báo thiếu ba biến kết nối nếu bạn chưa cấu hình. Đây là cảnh báo dự kiến, không phải lỗi mã nguồn.

## B. Tạo và chuẩn bị Supabase

1. Tạo một project Supabase do bạn sở hữu. Chọn region gần người dùng của bạn nếu có lựa chọn phù hợp.
2. Chờ database khởi tạo xong, mở **SQL Editor → New query**.
3. Mở file `supabase/schema.sql` trong dự án, sao chép toàn bộ nội dung và chạy một lần trong SQL Editor.
4. Chỉ tiếp tục khi Supabase báo query hoàn tất không có lỗi. Nếu có lỗi, giữ nguyên thông báo lỗi và chưa deploy crawler.
5. Mở **Project Settings → API Keys**, lấy:
   - Project URL → `SUPABASE_URL`
   - Secret key mới (`sb_secret_...`) trong mục **Secret keys** → `SUPABASE_SERVICE_ROLE_KEY`

**Bảo mật:** `SUPABASE_SERVICE_ROLE_KEY` là khóa quyền cao. Chỉ lưu ở Vercel Environment Variables và file `.env` cục bộ không đưa lên Git. Không dùng khóa này trong frontend hoặc GitHub Actions. Không gửi khóa vào chat.

## C. Đưa mã nguồn lên GitHub

1. Tạo repository mới. Có thể để private trong thời gian thiết lập.
2. Đưa **nội dung bên trong** thư mục dự án lên root repository. Root phải nhìn thấy ngay `index.html`, `package.json`, `vercel.json`, `api/`, `supabase/` và `.github/`; không để thêm một thư mục lồng `TDTU_HUB/TDTU_HUB/`.
3. Kiểm tra `.env` không được commit. `.gitignore` đã loại trừ `.env*` và chỉ cho phép `.env.example`.
4. Push nhánh chính lên GitHub.

## D. Deploy Vercel

1. Trong Vercel, Import Git Repository vừa tạo.
2. Root Directory: root repository.
3. Framework Preset: **Other**.
4. Build Command: để trống. Output Directory: `.`. Install Command có thể để mặc định; dự án dùng Node.js built-in và không yêu cầu thư viện ngoài.
5. Trong **Project → Settings → Environment Variables**, thêm các biến cho Production:

**Supabase API key mới:** Trong Project Settings → API Keys, dùng giá trị đầy đủ ở mục **Secret keys** (`sb_secret_...`), không dùng Publishable key. Đặt giá trị đó vào biến `SUPABASE_SERVICE_ROLE_KEY` như bảng bên dưới. v1.3.3 nhận diện `sb_secret_` và chỉ gửi qua header `apikey`, không coi nó là JWT Bearer. Không chia sẻ khóa này và không đưa vào frontend/GitHub.

| Tên | Giá trị |
|---|---|
| `SUPABASE_URL` | Project URL từ Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key mới `sb_secret_...` từ mục Secret keys |
| `CRON_SECRET` | Chuỗi ngẫu nhiên tối thiểu 32 ký tự |
| `TDTU_NEWS_BASE_URL` | `https://tdtu.edu.vn/` (có thể bỏ trống để dùng mặc định) |
| `TDTU_NEWS_EXTRA_SEEDS` | Để trống ở lần đầu; chỉ thêm URL danh mục/sitemap đã xác minh sau |

Tạo `CRON_SECRET` ở máy bạn bằng lệnh:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Lưu giá trị vừa tạo trực tiếp vào Vercel; không gửi giá trị đó trong chat. Dùng cùng giá trị cho GitHub Actions ở bước E.

6. Redeploy sau khi thêm Environment Variables.
7. Mở `https://<domain-vercel>/api/news?limit=1`. Endpoint cần trả JSON với `configured: true`. Danh sách tin rỗng ở lần đầu là bình thường nếu crawler chưa chạy.

## E. Bật lịch chạy mỗi 30 phút (GitHub Actions)

Vercel Cron trong dự án là lịch dự phòng hằng ngày. Lịch mỗi 30 phút do GitHub Actions gọi endpoint Vercel.

1. Trong GitHub repository, mở **Settings → Secrets and variables → Actions**.
2. Tạo hai Repository Secrets:
   - `TDTU_HUB_URL`: URL deploy HTTPS, ví dụ `https://ten-du-an.vercel.app`.
   - `CRON_SECRET`: cùng secret đã lưu trong Vercel.
3. Mở tab **Actions**, cho phép workflow chạy nếu GitHub yêu cầu.
4. Chọn workflow **TDTU HUB news collector** → **Run workflow** để chạy thử.
5. Kiểm tra bước “Trigger scheduled news collection” thành công.

Không đặt `SUPABASE_SERVICE_ROLE_KEY` trong GitHub Actions. Workflow chỉ cần URL deploy và Cron secret.

## F. Kiểm tra kết nối và lượt thu thập đầu tiên

Để chạy `verify:connection` ở máy cá nhân, tạo `.env` từ `.env.example`:

PowerShell:

```powershell
Copy-Item .env.example .env
```

Điền trong `.env` ở máy cá nhân (không commit):

```dotenv
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<secret-service-role-key>
CRON_SECRET=<same-cron-secret-as-vercel>
TDTU_HUB_URL=https://<your-vercel-domain>
TDTU_NEWS_BASE_URL=https://tdtu.edu.vn/
```

Sau đó chạy:

```bash
npm run verify:connection
```

Lệnh này kiểm tra các bảng, RPC, acquire/release lock, endpoint tin công khai và endpoint status có bảo vệ. Nó **không** tự thu thập tin.

Khi tất cả kiểm tra PASS, chạy lượt đầu tiên có chủ đích:

```bash
npm run verify:connection -- --collect
```

Lượt này gọi `/api/cron/collect` trên Vercel. Sau đó xem:

- `https://<your-vercel-domain>/api/news?limit=80`
- `https://<your-vercel-domain>/api/cron/status?limit=20` (cần Authorization Bearer CRON_SECRET, nên xem qua công cụ verify hoặc gọi bằng terminal)
- Vercel → Functions → logs để đọc lỗi nếu có.

## G. Khi nào nên báo lại để tiếp tục

Chỉ cần báo trạng thái, ví dụ:

- “Đã chạy schema Supabase thành công.”
- “Vercel deploy xong, `/api/news` trả `configured: true`.”
- “`npm run verify:connection` báo lỗi …” (xóa/redact mọi token, key và URL có secret trước khi gửi).

Không gửi `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, file `.env`, ảnh chụp hiển thị secrets hoặc URL chứa token. Nếu kiểm tra thất bại, chỉ cần gửi phần thông báo lỗi đã che thông tin nhạy cảm.

## Giới hạn hiện tại

- Đây là dự án cộng đồng độc lập, không phải sản phẩm chính thức của TDTU.
- Tin tức được lấy từ nguồn công khai trên cùng host `tdtu.edu.vn`; chưa tích hợp Facebook hoặc tự động truy cập site khoa/viện ở domain độc lập.
- Đã kiểm thử mã bằng Node.js/HTTP mocks và SQL contract; migration trên Supabase thật và crawl live chỉ được xác nhận sau khi bạn kết nối.
- Điểm, học kỳ, lịch cá nhân vẫn lưu trên trình duyệt; chưa có đăng nhập hoặc đồng bộ dữ liệu cá nhân giữa thiết bị.
