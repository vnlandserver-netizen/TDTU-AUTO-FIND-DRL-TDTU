# TDTU HUB v1.6.6 – Hướng dẫn kết nối production, Admin Session và Facebook collector

Mã nguồn v1.6.6 đã được kiểm tra cục bộ. Bản này kế thừa các tính năng và cấu hình database của v1.6.5, đồng thời sửa Service Worker để chỉ dọn cache thuộc TDTU HUB; không thay đổi schema và không cần migration mới khi nâng từ v1.6.5. Với database cũ hơn, áp dụng đúng migration theo phiên bản đang chạy như hướng dẫn bên dưới. Cài đặt mới có thể chạy toàn bộ `supabase/schema.sql`. Các bước dưới đây là phần cần thao tác trong tài khoản Supabase, GitHub và Vercel của bạn. Chat không cần và không nên nhận bất kỳ secret nào.

## A. Kiểm tra mã nguồn trên máy

1. Tải và giải nén `TDTU_HUB_TDTU_v1.6.6.zip`.
2. Mở terminal tại đúng thư mục gốc chứa `index.html`, `package.json`, `api/` và `supabase/`.
3. Cần Node.js 20 trở lên.
4. Chạy:

```bash
npm test
npm run preflight
```

`npm run preflight` sẽ cảnh báo những biến kết nối hoặc Meta API còn thiếu nếu bạn chưa cấu hình. Đây là cảnh báo dự kiến, không phải lỗi mã nguồn.

## B. Tạo và chuẩn bị Supabase

- Nếu bạn đang chạy v1.6.0/v1.6.1 và migration Activity Intelligence đã chạy thành công: chạy migration Groq (nếu chưa chạy), sau đó migration Activity Reanalysis.
- Nếu nâng trực tiếp từ v1.5.0: chạy migration Activity Intelligence, migration Groq, rồi Activity Reanalysis.
- Nếu nâng từ v1.6.2: chạy `supabase/migrations/20261231_activity_reanalysis.sql`. Nếu cài mới: chạy toàn bộ `supabase/schema.sql`; không cần chạy riêng các migration trên.

1. Dùng Supabase project đã xác nhận dành cho TDTU HUB hoặc tạo project riêng. Sao lưu dữ liệu trước mọi migration.
2. Chờ database khởi tạo xong, mở **SQL Editor → New query**.
3. Chọn đúng cách nâng cấp: **cài mới** thì chạy toàn bộ `supabase/schema.sql`; **đang chạy v1.5.0** thì chạy lần lượt `supabase/migrations/20261231_activity_intelligence.sql`, `supabase/migrations/20261231_groq_ai_provider.sql` và `supabase/migrations/20261231_activity_reanalysis.sql`; **đang chạy v1.6.0 hoặc v1.6.1** thì chạy migration Groq nếu chưa có, sau đó Activity Reanalysis; **đang chạy v1.6.2** thì chỉ chạy Activity Reanalysis. Không chạy lại toàn bộ schema tùy tiện trên database đang có dữ liệu nếu chưa sao lưu/kiểm tra.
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

**Supabase API key mới:** Trong Project Settings → API Keys, dùng giá trị đầy đủ ở mục **Secret keys** (`sb_secret_...`), không dùng Publishable key. Đặt giá trị đó vào biến `SUPABASE_SERVICE_ROLE_KEY` như bảng bên dưới. v1.6.6 nhận diện `sb_secret_` và chỉ gửi qua header `apikey`, không coi nó là JWT Bearer. Không chia sẻ khóa này và không đưa vào frontend/GitHub.

| Tên | Giá trị |
|---|---|
| `SUPABASE_URL` | Project URL từ Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key mới `sb_secret_...` từ mục Secret keys |
| `CRON_SECRET` | Chuỗi ngẫu nhiên tối thiểu 32 ký tự |
| `TDTU_NEWS_BASE_URL` | `https://tdtu.edu.vn/` (có thể bỏ trống để dùng mặc định) |
| `TDTU_NEWS_EXTRA_SEEDS` | Để trống ở lần đầu; chỉ thêm URL danh mục/sitemap đã xác minh sau |
| `TDTU_HUB_ADMIN_TOKEN` | Secret đăng nhập quản trị, tối thiểu 32 ký tự; server cấp cookie HttpOnly 8 giờ |
| `META_GRAPH_ACCESS_TOKEN` | Token Meta có quyền truy cập các Fanpage đã thêm (để trống nếu chưa sẵn sàng) |
| `META_GRAPH_API_VERSION` | Phiên bản còn hỗ trợ trong Meta App Dashboard, dạng `vXX.X` (để trống nếu chưa sẵn sàng) |
| `META_SOCIAL_MAX_SOURCES` | Tùy chọn, mặc định 5 Page mỗi lượt |
| `AI_PROVIDER` | Tùy chọn: `auto` (mặc định), `groq` hoặc `gemini`; quyết định provider ưu tiên |
| `GROQ_API_KEY` | Tùy chọn; chỉ cấu hình phía server để bật Groq |
| `GROQ_MODEL` | Model ID Groq được cấp cho tài khoản và hỗ trợ JSON Object mode (`response_format=json_object`) |
| `GEMINI_API_KEY` | Tùy chọn; chỉ cấu hình phía server để bật Gemini |
| `GEMINI_MODEL` | Model ID Gemini mà tài khoản của bạn được phép dùng |

Tạo `CRON_SECRET` ở máy bạn bằng lệnh:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Lưu giá trị vừa tạo trực tiếp vào Vercel; không gửi giá trị đó trong chat. Dùng cùng giá trị cho GitHub Actions ở bước E.

### Bật quản trị nguồn Facebook và thu thập Page

1. Tạo `TDTU_HUB_ADMIN_TOKEN` bằng lệnh `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` (tối thiểu 32 ký tự) và lưu riêng trong Vercel.
2. Khi muốn tự thu thập Fanpage, tạo/cấu hình Meta App và lấy access token được cấp quyền cho các Page mà bạn có quyền quản lý. Thêm `META_GRAPH_ACCESS_TOKEN` vào Vercel.
3. Chọn phiên bản Graph API còn được Meta hỗ trợ trong Meta App Dashboard, rồi đặt vào `META_GRAPH_API_VERSION` theo dạng `vXX.X`. Không dùng phiên bản ví dụ nếu đã hết hỗ trợ.
4. Với Group Facebook, hệ thống chỉ lưu nguồn và theo dõi thủ công; không bật tự động scrape Group.
5. Sau khi deploy, mở **Dữ liệu & cài đặt → Quản lý nguồn Facebook** trong website, đăng nhập một lần bằng Admin Token rồi thêm Page/Group. Thêm Page ID thực tế nếu URL không tự trích được.

Không gửi `TDTU_HUB_ADMIN_TOKEN` hoặc `META_GRAPH_ACCESS_TOKEN` cho chat và không commit vào GitHub.

6. Redeploy sau khi thêm Environment Variables.
7. Mở `https://<domain-vercel>/api/news?limit=1`. Endpoint cần trả JSON với `configured: true`. Danh sách tin rỗng ở lần đầu là bình thường nếu crawler chưa chạy.

## E. Bật lịch chạy mỗi 30 phút (GitHub Actions)

Vercel Cron trong dự án là lịch dự phòng hằng ngày. Lịch mỗi 30 phút do GitHub Actions gọi endpoint Vercel.

1. Trong GitHub repository, mở **Settings → Secrets and variables → Actions**.
2. Tạo hai Repository Secrets:
   - `TDTU_HUB_URL`: URL deploy HTTPS, ví dụ `https://ten-du-an.vercel.app`.
   - `CRON_SECRET`: cùng secret đã lưu trong Vercel.
3. Mở tab **Actions**, cho phép workflow chạy nếu GitHub yêu cầu.
4. Chọn workflow **TDTU HUB news and social collectors** → **Run workflow** để chạy thử.
5. Kiểm tra ba bước thu thập tin, thu thập Facebook Page và phân tích hoạt động đều chạy thành công hoặc trả trạng thái bỏ qua hợp lệ.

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
TDTU_HUB_ADMIN_TOKEN=<your-admin-token>
META_GRAPH_ACCESS_TOKEN=
META_GRAPH_API_VERSION=
AI_PROVIDER=auto
GROQ_API_KEY=
GROQ_MODEL=
GEMINI_API_KEY=
GEMINI_MODEL=
```

Điền cặp key/model cho ít nhất một provider nếu muốn dùng AI thật. `AI_PROVIDER=auto` ưu tiên Groq rồi fallback Gemini; không cấu hình provider nào thì chạy bộ quy tắc. Chọn model ID đang được bật trong tài khoản Groq/Google của bạn; model Groq phải hỗ trợ JSON Object mode (`response_format=json_object`). Không gửi file `.env` cho người khác.

Sau đó chạy:

```bash
npm run verify:connection
```

Lệnh này kiểm tra các bảng/RPC, bảng kết quả phân tích, endpoint tin công khai và endpoint status. Nếu `.env` có `TDTU_HUB_ADMIN_TOKEN`, nó kiểm tra thêm API quản trị nguồn. Nó **không** tự thu thập tin hoặc Facebook.

Khi tất cả kiểm tra PASS, chạy lượt đầu tiên có chủ đích:

```bash
npm run verify:connection -- --collect
```

Lượt này gọi `/api/cron/collect` trên Vercel.

Nếu Meta Graph API đã được cấu hình, chạy thêm lượt Facebook bằng lệnh riêng:

```bash
npm run verify:connection -- --collect-social
```

Lệnh này gọi `/api/cron/social-collect`; nếu chưa có Meta token, endpoint sẽ trả trạng thái bỏ qua thay vì giả vờ đã quét.

Sau đó xem:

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
- Tự động thu thập TDTU từ domain `tdtu.edu.vn`; Facebook Page collector chỉ hoạt động với Page đã được thêm và Meta token có quyền. Phiên bản này có các liên kết hỗ trợ khám phá Facebook Search và nhập nguồn hàng loạt, nhưng chưa tự lập chỉ mục toàn Facebook; chưa tự thu thập Group và chưa tự truy cập site khoa/viện ở domain độc lập. AI Activity Intelligence chỉ phân tích các bài Page đã thu thập; chưa tự khám phá toàn Facebook.
- Đã kiểm thử mã bằng Node.js/HTTP mocks và SQL contract; migration trên Supabase thật và crawl live chỉ được xác nhận sau khi bạn kết nối.
- Điểm, học kỳ, lịch cá nhân vẫn lưu trên trình duyệt; chưa có đăng nhập hoặc đồng bộ dữ liệu cá nhân giữa thiết bị.


## H. Khám phá và nhập danh sách nguồn

1. Mở **Dữ liệu & cài đặt → Quản lý nguồn Facebook** và đăng nhập bằng `TDTU_HUB_ADMIN_TOKEN` (chỉ cần nhập một lần trong mỗi phiên).
2. Trong **Khám phá nguồn Facebook TDTU**, chọn truy vấn phù hợp và mở Pages, Groups hoặc Posts.
3. Tự xác minh nguồn thuộc TDTU; sao chép URL Page/Group thực tế, không lấy URL bài đăng cá nhân làm URL nguồn.
4. Dán nhiều nguồn vào **Nhập hàng loạt**. Mỗi dòng: `Tên | URL | page/group | PageID`. Có thể chỉ dán URL nếu muốn hệ thống suy ra tên gần đúng và loại Group từ đường dẫn.
5. Để chế độ thủ công ở lần đầu. Chỉ chọn Meta Graph API cho Page mà token/app đã được cấp quyền.
6. Nhấn **Kiểm tra và nhập danh sách**. Nếu có dòng sai, server từ chối cả lô và báo số dòng cần sửa; nguồn trùng được bỏ qua.

Facebook Search có thể hiển thị kết quả khác nhau theo tài khoản và trạng thái đăng nhập. Các liên kết tìm kiếm không chứng minh nguồn đã được xác minh và không cho phép đọc nội dung riêng tư.


## I. Thiết lập AI Activity Intelligence

1. Sau khi đã chạy schema/migration Activity Intelligence và migration Groq khi nâng từ phiên bản cũ, thêm cặp `GROQ_API_KEY` + `GROQ_MODEL` và/hoặc `GEMINI_API_KEY` + `GEMINI_MODEL` vào Vercel Environment Variables. Mặc định `AI_PROVIDER=auto` thử Groq trước rồi Gemini; có thể chọn `groq` hoặc `gemini` để đổi thứ tự ưu tiên. Có thể để trống cả hai provider để chạy bộ quy tắc dự phòng.
2. API key Groq/Gemini không cần đưa vào GitHub Actions và không được đặt trong frontend. Groq key gửi bằng Authorization Bearer header; Gemini key gửi bằng x-goog-api-key header; không truyền key trên URL. Mỗi provider có timeout 8 giây, sau đó hệ thống thử provider dự phòng hoặc bộ quy tắc.
3. Redeploy Vercel sau khi thêm biến môi trường.
4. Workflow GitHub Actions sẽ gọi `/api/cron/analyze-activities` sau Facebook collector; Vercel Cron có lịch dự phòng hằng ngày.
5. Trong TDTU HUB mở **Dữ liệu & cài đặt → Phân tích hoạt động bằng AI**. Nếu phiên quản trị còn hiệu lực, có thể chạy thẳng; nếu chưa, đăng nhập một lần bằng Admin Token. Chọn **Phân tích bài mới** và xem hàng chờ. Chỉ bài được quản trị viên đánh dấu phù hợp mới được đưa lên Campus Feed công khai.
6. Kết quả AI là gợi ý. Không dùng phân loại, tiêu chí hoặc điểm do AI gợi ý làm xác nhận chính thức ĐRL.


## J. Phiên quản trị v1.6.6 và quét Facebook ngay

v1.6.6 không đưa `TDTU_HUB_ADMIN_TOKEN` từ Vercel ra frontend. Quản trị viên nhập secret một lần ở form đăng nhập; `/api/admin/session` so sánh ở server, ký cookie HMAC và gửi cookie `HttpOnly`, `Secure`, `SameSite=Strict`, Path `/api`, thời hạn 8 giờ. Các API nguồn và AI chấp nhận phiên này. Header Admin token cũ vẫn được giữ tương thích cho công cụ cũ, nhưng giao diện mới không gửi header này nữa. Khi đổi Admin Token trong Vercel và redeploy, các phiên cũ tự mất hiệu lực.

Trong **Quản lý nguồn Facebook**, nhấn **Quét Facebook ngay** để gọi `POST /api/social/collect-now`. Endpoint yêu cầu phiên quản trị và cùng origin, sau đó gọi lại collector dùng bởi Cron với `CRON_SECRET` phía server. Endpoint hiển thị diagnostics theo từng Page. Cần có `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `META_GRAPH_ACCESS_TOKEN`, `META_GRAPH_API_VERSION` hợp lệ và ít nhất một Page đang bật `meta_graph`. Nếu chưa có Meta token/version, API trả `configured: false` và giải thích cần cấu hình.

Không cần migration database mới cho v1.6.6. Deploy code và bảo đảm đã có `TDTU_HUB_ADMIN_TOKEN` trên Vercel Production; sau khi thay Environment Variables phải redeploy.
