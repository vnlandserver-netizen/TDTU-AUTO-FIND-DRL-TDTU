# TDTU HUB – Không gian tiện ích sinh viên

**Phiên bản: v1.5.0 – Social Source Discovery & Bulk Onboarding.** Đây là dự án cộng đồng độc lập, không phải sản phẩm chính thức hoặc hệ thống được TDTU bảo trợ. Dự án không có trang Hồ sơ và không tái sử dụng tài khoản, API hay dữ liệu riêng của HUB thuộc trường khác.

## Bắt đầu kết nối

Làm theo [`CONNECTION_HANDOFF.md`](CONNECTION_HANDOFF.md) để tạo Supabase, deploy Vercel, cấu hình GitHub Actions và chạy preflight/kiểm tra kết nối. Không gửi service-role key hoặc Cron secret qua chat.

## 1. Tổng quan

TDTU HUB là ứng dụng web tĩnh có API serverless, tập trung vào tiện ích cá nhân và hiển thị metadata tin công khai. Các nhóm chức năng chính:

- **Tổng quan:** điểm tự ghi nhận theo khung tham khảo, tin đã lưu và sự kiện sắp tới.
- **Tin tức & hoạt động:** kết hợp metadata công khai do crawler thu thập với nội dung người dùng tự thêm; lọc, tìm kiếm, sắp xếp, mở bài gốc và lưu sự kiện vào lịch.
- **Điểm rèn luyện và lịch cá nhân:** quản lý theo học kỳ, ghi nhận thủ công, xác nhận tham gia theo nghĩa người dùng tự đánh dấu, lịch sử xóa/khôi phục.
- **Sao lưu:** xuất/nhập dữ liệu cá nhân dạng JSON.
- **PWA/responsive:** giao diện cho desktop/điện thoại, có cache app shell để hỗ trợ offline.

Dữ liệu điểm, học kỳ, lịch cá nhân và góp ý chỉ lưu trong trình duyệt (`localStorage`); hiện chưa có đăng nhập hoặc đồng bộ dữ liệu cá nhân nhiều thiết bị. Backend Supabase lưu tin công khai, nguồn social và trạng thái vận hành crawler. Admin token/Meta token chỉ nằm phía máy chủ hoặc bộ nhớ tab quản trị; không lưu vào localStorage.

## 2. Kiến trúc v1.5.0

```text
Vercel Cron / GitHub Actions
      |                       |
      v                       v
/api/cron/collect       /api/cron/social-collect
 (TDTU domain)             (Meta Graph Page API)
          |
          v
PostgreSQL lease lock (atomic)
          |
          v
Crawler: robots -> sitemap/RSS/Atom/listing -> article pages
          |
          v
Normalize -> validate -> deduplicate -> merge provenance
          |
          v
PostgreSQL RPC transaction:
  news upsert + retry/DLQ + success cleanup + checkpoints
          |
          v
/api/news (public metadata) + /api/cron/status (protected monitoring)
```

Các thành phần:

- `api/_lib/news.js`: thu thập, parse nhẹ, chuẩn hóa URL/ngày, chia lịch công bằng, retry, metadata provenance, deadline và Supabase RPC.
- `api/cron/collect.js`: xác thực Cron, lấy distributed lock, chạy crawler và commit một batch nguyên tử.
- `api/cron/status.js`: endpoint monitoring có bảo vệ bằng `CRON_SECRET`.
- `api/news.js`: API công khai chỉ trả metadata tin đã lưu, không truy cập nguồn bên thứ ba từ trình duyệt.
- `supabase/schema.sql`: bảng tin, trạng thái/cursor, distributed lock, retry queue/dead-letter và lịch sử chạy.
- `news-sources.json`: domain nguồn mặc định và giới hạn vận hành.
- `api/_lib/social.js`: xác thực URL Facebook, nhận diện ứng viên hoạt động và chuẩn hóa bài đăng Page.
- Giao diện quản trị có các truy vấn khám phá Page/Group/bài viết theo chủ đề TDTU và nhập danh sách tối đa 100 nguồn/lần.
- `api/social/sources.js`: API quản trị nguồn Facebook, bắt buộc Admin token; hỗ trợ nhập hàng loạt, kiểm tra toàn bộ lô trước khi ghi và bỏ qua URL trùng.
- `api/cron/social-collect.js`: đọc bài từ Page qua Meta Graph API, lọc ứng viên hoạt động và upsert theo permalink để chống trùng.
- `.github/workflows/news-collector.yml`: lịch gọi API tùy chọn mỗi 30 phút.

Không cần thư viện npm bên ngoài. Parser HTML/XML trong phiên bản này là các hàm nhẹ, tự viết và không phụ thuộc thư viện lớn. Yêu cầu Node.js 20 trở lên.

## 3. Thiết lập Supabase

1. Tạo một Supabase project thuộc quyền quản lý của bạn.
2. Mở **SQL Editor → New query**.
3. Sao lưu database hiện tại nếu đã có dữ liệu.
4. Với cài đặt mới, chạy toàn bộ `supabase/schema.sql` trong ZIP v1.5.0. Nếu bạn đã chạy schema v1.4.0 thành công thì v1.5.0 không thêm bảng/cột/RPC mới, không cần chạy lại SQL chỉ để nâng phiên bản.
5. Script tạo/cập nhật các bảng và RPC:
   - `tdtu_news`: tin, `field_provenance` và `content_hash`.
   - `tdtu_news_crawler_state`: cursor bài viết, candidate window, sitemap, listing page, group và lease lock.
   - `tdtu_news_retry_queue`: bài lỗi chờ thử lại hoặc đã chuyển dead-letter.
   - `tdtu_news_crawl_runs`: lịch sử lần chạy, bao gồm lỗi nguồn.
   - `tdtu_social_sources`: danh mục Facebook Page/Group; chỉ Page có chế độ tự động qua Meta Graph API.
   - RPC: `tdtu_news_acquire_lock`, `tdtu_news_release_lock`, `tdtu_news_retry_enqueue`, `tdtu_news_retry_complete`, `tdtu_news_upsert`, `tdtu_news_commit_crawl_batch`.
6. Trong **Project Settings → API Keys**, lấy Project URL và giá trị đầy đủ ở mục **Secret keys** (`sb_secret_...`). Dùng key này ở server-side; không dùng Publishable key cho backend.

Các bảng bật Row Level Security và không mở policy cho `anon`/`authenticated`. Vercel Functions dùng giá trị Secret key của Supabase qua biến `SUPABASE_SERVICE_ROLE_KEY` để gọi REST/RPC. Đây là khóa quyền cao: không đưa vào HTML, `app.js`, `data.js`, workflow hoặc repository public.

**Lưu ý migration:** script có `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` và định nghĩa RPC. Tuy vậy, mình chưa chạy script trên Supabase project thật của bạn; cần chạy trong SQL Editor và xác nhận không có lỗi trước khi deploy. Giữ bản sao lưu để có thể khôi phục nếu project đang có schema tùy biến.

## 4. Environment Variables

Thiết lập trong **Vercel → Project → Settings → Environment Variables**:

**Supabase API key mới:** Trong Project Settings → API Keys, dùng giá trị đầy đủ ở mục **Secret keys** (`sb_secret_...`), không dùng Publishable key. Đặt giá trị đó vào biến `SUPABASE_SERVICE_ROLE_KEY` như bảng bên dưới. v1.5.0 tiếp tục nhận diện `sb_secret_` và chỉ gửi qua header `apikey`, không coi nó là JWT Bearer. Không chia sẻ khóa này và không đưa vào frontend/GitHub.

| Biến | Bắt buộc | Giá trị |
|---|---:|---|
| `SUPABASE_URL` | Có | URL project Supabase, HTTPS |
| `SUPABASE_SERVICE_ROLE_KEY` | Có | Secret key mới `sb_secret_...` từ mục Secret keys |
| `CRON_SECRET` | Có | Secret ngẫu nhiên tối thiểu 32 ký tự |
| `TDTU_NEWS_BASE_URL` | Không | Mặc định `https://tdtu.edu.vn/`; phải là HTTPS trên domain `tdtu.edu.vn` hoặc subdomain |
| `TDTU_NEWS_EXTRA_SEEDS` | Không | URL trang danh mục/sitemap cùng host với `TDTU_NEWS_BASE_URL`, phân cách bằng dấu phẩy hoặc xuống dòng |
| `TDTU_HUB_ADMIN_TOKEN` | Khi quản trị nguồn | Secret ngẫu nhiên tối thiểu 32 ký tự; bảo vệ API thêm/sửa/xóa nguồn social |
| `META_GRAPH_ACCESS_TOKEN` | Khi tự động quét Page | Page/User access token do ứng dụng Meta của bạn cấp, có quyền truy cập các Page được thêm |
| `META_GRAPH_API_VERSION` | Khi tự động quét Page | Phiên bản Graph API còn được hỗ trợ trong Meta App Dashboard, định dạng `vXX.X` |
| `META_SOCIAL_MAX_SOURCES` | Không | Số Page tối đa mỗi lượt; mặc định 5, giới hạn trên 8 |

Tạo secret bằng Node.js:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Có thể dùng `.env.example` làm mẫu local, nhưng không commit secret thật. Sau khi thay đổi Environment Variables trên Vercel, redeploy project.

## 5. Deploy lên Vercel

1. Đưa toàn bộ nội dung thư mục dự án lên GitHub.
2. Import repository vào Vercel.
3. Framework Preset: **Other**; Build Command để trống; Output Directory: `.`.
4. Thêm Environment Variables từ mục 4.
5. Chạy `supabase/schema.sql` trên Supabase trước khi gọi Cron.
6. Deploy và kiểm tra `/api/news` trả JSON. Nếu Supabase chưa có cấu hình hoặc chưa chạy schema, API sẽ trả lỗi thay vì dữ liệu giả.
7. Kiểm tra Cron Jobs có `/api/cron/collect` (`0 1 * * *`) và `/api/cron/social-collect` (`30 1 * * *`). Lịch dự phòng tương ứng 08:00 và 08:30 giờ Việt Nam.

### Lịch chạy mỗi 30 phút bằng GitHub Actions (tùy chọn)

Vercel Cron trong cấu hình này chạy hằng ngày làm lịch dự phòng. Để gọi thường xuyên hơn, có thể bật workflow `.github/workflows/news-collector.yml`:

1. Push thư mục `.github/workflows/` lên GitHub.
2. Mở **GitHub repository → Settings → Secrets and variables → Actions**.
3. Tạo repository secret `TDTU_HUB_URL` bằng URL deploy HTTPS, ví dụ `https://ten-du-an.vercel.app`.
4. Tạo repository secret `CRON_SECRET` có cùng giá trị với Vercel.
5. Mở tab **Actions** và chạy workflow thủ công một lần để xác minh.

Workflow được lên lịch ở phút 15 và 45 mỗi giờ UTC (cách nhau 30 phút). GitHub có thể trì hoãn scheduled workflow khi tải cao; đây không phải cam kết chạy đúng từng phút. Cả hai collector được gọi theo thứ tự trong cùng workflow; crawler website có PostgreSQL lease lock riêng. Facebook collector dùng upsert theo permalink để giảm tác động nếu hai lịch chạy chồng nhau.

## 6. API và kiểm tra vận hành

| Endpoint | Quyền | Công dụng |
|---|---|---|
| `GET /api/news?limit=80` | Công khai | Đọc metadata tin đã lưu |
| `GET /api/cron/collect` | Bearer `CRON_SECRET` | Chạy một lượt thu thập |
| `POST /api/cron/collect` | Bearer `CRON_SECRET` | Tương tự GET, dùng được từ workflow |
| `GET /api/cron/status` | Bearer `CRON_SECRET` | Lịch sử chạy và số lượng retry/dead-letter |
| `GET /api/social/sources` | `X-TDTU-ADMIN-TOKEN` | Liệt kê nguồn Facebook đã cấu hình |
| `POST /api/social/sources` | `X-TDTU-ADMIN-TOKEN` | Thêm một nguồn hoặc nhập hàng loạt tối đa 100 Page/Group; URL trùng được bỏ qua |
| `PATCH /api/social/sources` | `X-TDTU-ADMIN-TOKEN` | Bật/tắt nguồn |
| `DELETE /api/social/sources?id=...` | `X-TDTU-ADMIN-TOKEN` | Xóa nguồn |
| `GET/POST /api/cron/social-collect` | Bearer `CRON_SECRET` | Chạy thu thập Facebook Page qua Meta Graph API |

Chạy lượt crawl đầu tiên sau khi deploy:

```bash
curl -H "Authorization: Bearer YOUR_CRON_SECRET" \
  https://YOUR-DOMAIN/api/cron/collect
```

Xem monitoring:

```bash
curl -H "Authorization: Bearer YOUR_CRON_SECRET" \
  "https://YOUR-DOMAIN/api/cron/status?limit=20"
```

Không dán URL có secret vào ảnh chụp, chat công khai hoặc issue GitHub. `/api/cron/status` cũng được bảo vệ; API này không trả secret hay khóa Supabase.

## 7. Nguồn Facebook và hoạt động ĐRL (v1.5.0)

Mở **Dữ liệu & cài đặt → Quản lý nguồn Facebook**. Nhập `TDTU_HUB_ADMIN_TOKEN`. Mục **Khám phá nguồn Facebook TDTU** cung cấp truy vấn tìm kiếm Pages/Groups/Posts theo chủ đề; quản trị viên phải tự kiểm tra kết quả và nhập URL đã xác minh. **Hệ thống chưa tự tìm hoặc lập chỉ mục toàn bộ Page/Group trên Facebook**; Meta Graph API cũng không phải công cụ tìm kiếm tất cả Page và quyền truy cập phụ thuộc từng ứng dụng/Page. Token quản trị chỉ tồn tại trong bộ nhớ tab hiện tại và được gửi trong header `X-TDTU-ADMIN-TOKEN`; không được ghi vào localStorage.

**Fanpage:** chọn chế độ Meta Graph API, nhập URL Page và Page ID/username nếu hệ thống không tự tách được từ URL. Bộ thu thập gọi endpoint Page posts qua `META_GRAPH_API_VERSION`, dùng `META_GRAPH_ACCESS_TOKEN` phía server. Page phải thuộc phạm vi mà token/app của bạn được cấp quyền. Việc kết nối thành công tùy cấu hình và quyền của Meta App; mã nguồn không tự tạo quyền hoặc lấy token thay bạn.

**Group:** hiện chỉ lưu URL, tên, trạng thái và cho phép quản trị viên theo dõi thủ công. Connector không đọc bài đăng từ Group, không vượt qua màn hình đăng nhập và không giả lập quyền API. Bài từ Group có thể được bổ sung bằng nút “Thêm nội dung” hiện có.

**Lọc hoạt động:** collector dùng bộ từ khóa tiếng Việt/Anh để tìm dấu hiệu như ĐRL, tình nguyện, hiến máu, hội thảo, cuộc thi, ngày hội, đăng ký tham gia và hoạt động Đoàn–Hội. Bộ lọc này là heuristic, có thể bỏ sót hoặc nhận nhầm; mọi bài Facebook được đánh dấu là nguồn social và phải mở permalink để kiểm tra. Không tự suy đoán số điểm hoặc xác nhận hoạt động chắc chắn được công nhận ĐRL.

**Chạy định kỳ:** GitHub Actions gọi cả crawler website và Facebook collector mỗi 30 phút; Vercel Cron cung cấp lượt dự phòng hằng ngày. Collector Page đọc tối đa 100 bài gần nhất theo từng nguồn trong một lượt, mặc định tối đa 5 Page/lượt. Bản ghi được upsert theo permalink duy nhất để giảm trùng lặp.

**Migration:** v1.5.0 chỉ thay đổi frontend/API quản trị nguồn, không thay đổi cấu trúc database so với schema v1.4.0. Nếu đã chạy schema v1.4.0 thành công thì không cần chạy lại SQL. Cài đặt mới dùng schema đi kèm v1.5.0.

## 8. Khám phá nguồn và nhập hàng loạt (v1.5.0)

Trong **Dữ liệu & cài đặt → Quản lý nguồn Facebook**, mục **Khám phá nguồn Facebook TDTU** tạo liên kết tìm kiếm Facebook theo chủ đề Đoàn–Hội, ĐRL, tình nguyện, hiến máu, sự kiện, CLB và Khoa/Viện. Liên kết mở kết quả tìm kiếm Pages, Groups hoặc Posts trong Facebook; người quản trị phải tự kiểm tra kết quả, xác nhận đúng đơn vị và sao chép URL nguồn. Công cụ này không tự động lập chỉ mục toàn Facebook và không bảo đảm nhìn thấy nội dung yêu cầu đăng nhập/nhóm riêng tư.

Mục **Nhập hàng loạt nguồn đã tìm được** nhận tối đa 100 dòng/lần. Mỗi dòng có thể chỉ là URL, hoặc `Tên | URL | page/group | PageID`. Hỗ trợ văn bản phân tách bằng dấu `|`, tab hoặc dấu phẩy. Server xác thực toàn bộ lô trước khi ghi; nếu có dòng sai, không nguồn nào trong lô được lưu. URL trùng trong lô hoặc đã có trong database được bỏ qua, không ghi đè nguồn đang tồn tại. Mặc định lưu Fanpage ở chế độ thủ công; chỉ chọn Meta Graph API khi Meta App của bạn có quyền phù hợp. Group luôn là nguồn thủ công.

**Giới hạn:** Facebook Search không phải API khám phá đầy đủ và có thể thay đổi theo tài khoản, vị trí, đăng nhập và quyền riêng tư. v1.5.0 chưa tự tìm/tự xác minh mọi trang social; đây là công cụ hỗ trợ khám phá + nhập nguồn có kiểm soát, không phải crawler quét toàn bộ Facebook.

## 9. Cơ chế crawler website TDTU


### Khám phá nguồn

Nguồn gốc mặc định là `https://tdtu.edu.vn/`. Crawler kiểm tra `robots.txt`, sitemap XML, RSS/Atom alternate links và một số liên kết bài viết/danh mục cùng host. Chưa hard-code RSS/API chưa xác minh. Nếu `robots.txt` gặp lỗi mạng, timeout hoặc lỗi server, crawler dừng an toàn; HTTP 404/410 được coi là không có file robots.

URL bài viết, sitemap con, feed và redirect phải thuộc cùng host nguồn đang cấu hình. `TDTU_NEWS_BASE_URL` phải là HTTPS trên domain TDTU. Việc lưu dữ liệu Supabase cũng chỉ chấp nhận URL HTTPS trong domain `tdtu.edu.vn` hoặc subdomain.

### Lập lịch công bằng và candidate windows

- Phân phối lượt giữa từng sitemap/nhóm nguồn theo vòng; có cursor luân phiên nguồn.
- Dành tối đa một nửa ngân sách bài cho kiểm tra nhóm bài mới nhất, phần còn lại phục vụ tiến độ tuần tự.
- Candidate pool tối đa 2.000 URL mỗi lượt được chia công bằng giữa các nhóm trước khi cắt giới hạn.
- Mỗi nhóm giữ candidate cursor riêng để cửa sổ 2.000 URL dịch chuyển qua các lượt. Việc chỉ nạp URL vào bộ nhớ không được coi là tiến độ.
- Sitemap khai báo trực tiếp trong `robots.txt`, sitemap con và trang danh mục đều có cơ chế luân phiên riêng; các nguồn vượt giới hạn mỗi lượt không bị kẹt ở nhóm đầu.
- `listing_cursor_url` là checkpoint riêng cho trang danh mục, được cập nhật trong cùng transaction với tin, retry và candidate cursor.
- Checkpoint bài chỉ tiến qua chuỗi URL tuần tự đã được lưu tin thành công hoặc được ghi bền vững vào retry/dead-letter queue trong cùng transaction.

### Retry và Dead Letter Queue

- Lỗi HTTP tạm thời như timeout, 408, 425, 429 và 5xx được đưa vào retry queue.
- 404/410, robots chặn hoặc nội dung không được nhận diện là bài hợp lệ sẽ không retry vô hạn; chúng được chuyển sang trạng thái dead-letter để có thể kiểm tra.
- Retry dùng exponential backoff, giới hạn số lần thử; mặc định tối đa 7 lần, khoảng chờ từ 60 giây đến 6 giờ.
- Tối đa 6 retry items được chọn trong mỗi lượt theo cấu hình mặc định; tổng số bài chi tiết không vượt 20/lượt.
- Bài retry thành công sẽ bị xóa khỏi queue. Queue được xử lý trong cùng transaction với dữ liệu tin và checkpoint.

### Metadata provenance và chống trùng

Các bản ghi RSS/Atom và trang bài viết được gộp theo URL chuẩn hóa. Giá trị rỗng không ghi đè dữ liệu có sẵn; các trường có provenance/score, source `lastmod` và nội dung đầy đủ hơn được dùng để chọn metadata. `content_hash` là fingerprint MD5 của các trường hiển thị sau khi merge, chỉ phục vụ phát hiện nội dung thay đổi, **không dùng cho xác thực hoặc bảo mật**.

### Giới hạn mặc định

Các giá trị trong `news-sources.json`:

| Giới hạn | Giá trị |
|---|---:|
| Tổng thời gian crawler | 30 giây |
| Sitemap đọc mỗi lượt | 3 |
| Trang danh mục | 4 |
| Bài chi tiết tối đa | 20 |
| Candidate URL pool | 2.000 |
| Nhóm bài ưu tiên mới nhất/nguồn | 5 (tối đa 50% ngân sách bài) |
| Số request bài đồng thời | 6 |
| Timeout mỗi request | 4,5 giây |
| Kích thước response tối đa | 4 MiB |
| Redirect tối đa | 4 |
| Retry items tối đa/lượt | 6 |
| Số lần thử tối đa cho một bài | 7 |
| Backoff | 60 giây đến 6 giờ |

Crawler có deadline tổng thể để dành thời gian cho transaction, lưu lịch sử và giải phóng lock. Vercel Function được khai báo `maxDuration: 60`; giới hạn thực tế phụ thuộc gói và cấu hình Vercel. Nếu đổi cấu hình, không tăng số request/timeout vượt quá execution budget mà chưa chạy kiểm thử tải.

### Preflight trước khi kết nối và sau khi deploy

Chạy kiểm tra tĩnh trước khi đưa mã nguồn lên GitHub:

```bash
npm run preflight
```

Sau khi tạo `.env` cục bộ (copy từ `.env.example`) và điền credentials của chính bạn, kiểm tra schema/quyền Supabase và các endpoint đã deploy:

```bash
npm run verify:connection
```

Lệnh này kiểm tra các bảng, RPC chấm điểm provenance, thử acquire/release distributed lock và xác thực `/api/news` cùng `/api/cron/status` nếu có `TDTU_HUB_URL`. Mặc định **không gọi crawler** và không ghi bài viết thử nghiệm. Chỉ dùng `npm run verify:connection -- --collect` khi bạn chủ động muốn chạy lượt thu thập đầu tiên. Script không in API key hoặc Cron secret ra terminal. Không gửi secrets vào chat hoặc commit `.env`.

### Parser và giới hạn nội dung

Parser hiện là bộ xử lý nhẹ tự viết, không kéo thêm Cheerio hoặc fast-xml-parser. Nó xử lý các cấu trúc thường gặp của RSS/Atom/sitemap, một số namespace XML phổ biến, CDATA, thuộc tính HTML đảo thứ tự và các metadata phổ biến. Đây **không phải** parser HTML5/XML đầy đủ chuẩn; markup lồng bất thường, nội dung render hoàn toàn bằng JavaScript hoặc trang cần cookie có thể không được đọc chính xác. Khi gặp nguồn như vậy, cần xây adapter riêng hoặc worker trình duyệt độc lập; không tự động vượt CAPTCHA, đăng nhập hay biện pháp chặn truy cập.

Crawler chỉ lấy metadata/mô tả, không cố tải toàn văn. Chưa xác minh live rằng mọi chuyên mục TDTU đều được sitemap công khai liệt kê; các site khoa/subdomain hoặc Facebook chưa được tích hợp. Nội dung phân loại tự động có thể sai; bài gốc luôn là nguồn cần đối chiếu.

## 10. Kiểm thử

Chạy tại thư mục dự án bằng Node.js 20 trở lên:

```bash
npm test
```

Lệnh chạy 7 nhóm:

1. `static-audit.js`: HTML ID, đường dẫn asset, cấu hình JSON, version, security headers và secret không xuất hiện trong frontend.
2. `startup-smoke.js`: khởi tạo app, backup sai cấu trúc và ngày dữ liệu.
3. `news-collector-smoke.js`: robots, redirect, giới hạn response, sitemap/RSS/Atom, XML namespace, HTML attribute order, sitemap con lỗi và retry.
4. `api-smoke.js`: API, auth, Supabase RPC mock, Cron, distributed lock, atomic commit và status endpoint.
5. `sw-smoke.js`: service worker, cache và offline fallback.
6. `v130-regression.js`: candidate window qua 2.505 URL, fairness đa nguồn, retry rotation, metadata provenance và execution deadline.
7. `sql-contract-smoke.js`: đối chiếu tên tham số JavaScript/RPC, retry queue, backoff, lease, provenance và schema SQL.

Các kiểm thử này là Node.js/HTTP mock và static SQL/API contract. Chúng **không thay thế** việc thực thi migration trên PostgreSQL thật, crawl website TDTU thật, kiểm thử Chrome end-to-end hoặc kiểm thử tải production. Trước khi phát hành công khai, cần chạy schema trên Supabase project riêng và kiểm tra lượt crawl đầu tiên.

## 11. Dữ liệu cá nhân và điểm rèn luyện

- Học kỳ, điểm tự ghi nhận, minh chứng, sự kiện và góp ý được lưu trên trình duyệt, không gửi lên Supabase.
- “Đã ghi nhận” nghĩa là người dùng tự đánh dấu đã tham gia; không có nghĩa TDTU đã xác nhận hoặc duyệt điểm.
- Cấu trúc tiêu chí/mức điểm trong `data.js` là khung tham khảo, không phải biểu mẫu hay thang điểm chính thức hiện hành của TDTU.
- Dữ liệu có thể mất khi xóa dữ liệu website, đổi trình duyệt hoặc thiết bị. Hãy xuất file JSON định kỳ.
- Chưa có đăng nhập, đồng bộ dữ liệu cá nhân nhiều thiết bị hoặc hệ thống nhận góp ý phía máy chủ.

## 12. Bảo mật và quyền riêng tư

- `SUPABASE_SERVICE_ROLE_KEY` và `CRON_SECRET` chỉ được đọc từ biến môi trường server-side.
- Cron dùng Bearer secret tối thiểu 32 ký tự và so sánh token constant-time.
- PostgreSQL lease lock ngăn Vercel Cron và GitHub Actions chạy crawler đồng thời; batch RPC gộp upsert, retry/dead-letter và checkpoint trong một transaction.
- Vercel cấu hình CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` và `Permissions-Policy`.
- Service worker không cache API; app shell tải mạng trước và dùng cache làm phương án offline.
- Nội dung nguồn cần được escape trước khi render; URL ngoài được kiểm tra giao thức.

Tuân thủ `robots.txt`, điều khoản nguồn, quyền tác giả và giới hạn truy cập hợp lý. Duy trì liên kết nguồn gốc để người đọc kiểm chứng.
