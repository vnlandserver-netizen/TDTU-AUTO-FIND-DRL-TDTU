## v1.6.5 – Visual Refresh & Documentation Cleanup

- Làm mới hệ thống thiết kế: màu sắc, typography, spacing, card, form, dialog và điều hướng thống nhất.
- Tăng độ dễ đọc; chuẩn hóa cỡ chữ nhỏ trong news feed, lịch, danh sách hoạt động và màn hình quản trị.
- Cải thiện responsive desktop/tablet/mobile, safe-area trên điện thoại, focus-visible và reduced-motion.
- Giữ nguyên các ID/selector được JavaScript sử dụng; không thay đổi luồng nghiệp vụ hoặc API.
- Tăng Service Worker cache từ v16 lên v17 để người dùng nhận CSS và app shell mới.
- Dọn tài liệu cũ/trùng: giữ README, CONNECTION_HANDOFF, CHANGELOG và audit report mới.
- Thêm style audit vào npm test.

## v1.6.4 – Admin Session & Social Collection Control

- Admin Token chỉ cần nhập khi đăng nhập; server cấp cookie HttpOnly/Secure/SameSite=Strict có thời hạn 8 giờ.
- Thêm login/check/logout API, same-origin checks và giữ legacy header compatibility.
- Thêm nút Quét Facebook ngay, server gọi lại collector qua CRON_SECRET và hiển thị diagnostics từng Fanpage.
- Bổ sung test phiên quản trị và cập nhật CI/preflight/tài liệu; không cần migration Supabase.

## v1.6.3 – Data Integrity & CI Hardening

- Thêm trigger Supabase tự xóa kết quả AI và duyệt cũ khi nội dung bài Facebook thay đổi; bài sẽ được phân tích và duyệt lại từ đầu.
- Khi quản trị viên đưa kết quả về `pending`, xóa `reviewed_at`; luôn cập nhật `updated_at`.
- Thêm GitHub Actions CI chạy test và preflight trên push/pull request.
- Giảm timeout public news API từ 9 giây xuống 7,5 giây để chừa ngân sách phản hồi trong function 10 giây.
- Bump PWA cache v14 → v15 và đồng bộ phiên bản.

### Kiểm thử v1.6.3

- `npm test`: 10 nhóm kiểm thử PASS.
- `npm run preflight`: PASS.
- Toàn bộ JavaScript `node --check`: PASS.
- Parse JSON/manifest và ZIP giải nén sạch: PASS.
- Chưa kiểm thử migration hoặc API bên thứ ba trên production do không có credentials.

# Changelog – TDTU HUB

## v1.6.2 – Groq AI Provider & Full-Project Hardening

- Thêm Groq Chat Completions server-side; hỗ trợ `AI_PROVIDER=auto|groq|gemini`, auto ưu tiên Groq rồi fallback Gemini, cuối cùng dùng bộ quy tắc.
- API key Groq chỉ gửi qua Authorization Bearer; Gemini qua `x-goog-api-key`; không đưa secrets vào URL hoặc frontend. Timeout mỗi provider 8 giây, batch tối đa 6 bài.
- Public API và frontend giữ đúng nhãn provider `groq`; thêm migration cập nhật constraint database từ `gemini/rules` thành `gemini/groq/rules`.
- Giảm timeout mỗi provider còn 8 giây, tăng ngân sách dự phòng cho batch sáu bài và fallback. Siết system prompt chống prompt injection nằm trong bài đăng mạng xã hội.
- Siết điều kiện gợi ý tiêu chí ĐRL: chỉ giữ tiêu chí nếu bài gốc có tín hiệu văn bản tương ứng; nội dung không phải hoạt động không mang gợi ý tiêu chí.
- Meta token chuyển khỏi query string sang Authorization Bearer; giới hạn Page mỗi lượt được đồng bộ tối đa 8.
- Bump Service Worker cache v13 → v14.

### Kiểm thử v1.6.2
- `npm test`: kiểm tra 9 nhóm test, bao gồm Groq JSON/API-key safety, fallback Groq → Gemini, public provider metadata và migration SQL.
- `npm run preflight`: kiểm tra phiên bản, cấu trúc, PWA, migrations và cấu hình provider.
- Chưa xác minh live Groq/Gemini/Meta/Supabase/Vercel do chưa có thông tin kết nối production.

## v1.6.1 – Reliability & AI Evidence Hardening

- Tách truy vấn API tin công khai: bài Facebook chưa duyệt không còn chiếm giới hạn dữ liệu và làm thiếu tin TDTU.
- Giữ đúng nhãn nguồn thủ công; đổi nhãn tổng điểm thành “Tự ghi nhận” để tránh hiểu nhầm là điểm đã được trường xác nhận.
- Giảm batch AI tối đa còn 6 bài/lượt và timeout Gemini 12 giây để phù hợp ngân sách Vercel Function 60 giây.
- Kiểm tra evidence, ngày, URL và các trường văn bản AI trả về có căn cứ trong bài gốc; sửa trường hợp ngày hạn đăng ký bị hiểu thành ngày sự kiện.
- Bổ sung định nghĩa tiêu chí tham khảo vào prompt, bump cache Service Worker v12 → v13 và tăng timeout workflow.
- Không thay đổi schema Supabase; không cần migration mới khi nâng từ v1.6.0.

### Kiểm thử v1.6.1
- `npm test`: 9 nhóm test PASS, gồm kiểm tra API tách truy vấn, nguồn thủ công, deadline-first date extraction và xác minh bằng chứng AI.
- `npm run preflight`: PASS; chưa xác minh Supabase/Meta/Gemini live.

## v1.6.0 – AI Activity Intelligence

- Thêm bộ phân tích bài hoạt động Facebook: phân loại, trích xuất ngày diễn ra, hạn đăng ký, địa điểm, đơn vị tổ chức, điều kiện và URL đăng ký.
- Hỗ trợ Gemini server-side qua `GEMINI_API_KEY`/`GEMINI_MODEL`; key gửi trong header, không đưa vào frontend hoặc query string. Có bộ quy tắc dự phòng khi AI chưa cấu hình/lỗi.
- Thêm bảng `tdtu_activity_intelligence`, liên kết bài gốc, content hash, evidence, confidence, provider/model và trạng thái rà soát biên tập.
- Thêm cron phân tích định kỳ và API quản trị hàng chờ; mỗi lượt xử lý tối đa 10 bài, không phân tích lại bài đã có kết quả.
- Facebook candidate chỉ được công khai trong Campus Feed sau khi quản trị viên đánh dấu phù hợp; bài chưa xem xét vẫn nằm trong hàng chờ.
- Hiển thị kết quả trích xuất trong chi tiết bài; lưu lịch sử dụng ngày sự kiện nếu AI tìm được.
- Bổ sung migration từ v1.5.0, verify connection, kiểm thử AI/rules/review và bump PWA cache.
- Chạy `supabase/migrations/20261231_activity_intelligence.sql` khi nâng từ v1.5.0; cài mới chạy toàn bộ schema.

### Kiểm thử v1.6.0
- `npm test`: 9 nhóm test PASS.
- `npm run preflight`: PASS với cảnh báo expected khi thiếu secrets/Meta/Gemini.
- Chưa xác minh live Meta/Gemini/Supabase/Vercel; cần credentials và project thật.

## v1.5.0 – Social Source Discovery & Bulk Onboarding

- Thêm bộ truy vấn khám phá Facebook theo nhóm chủ đề TDTU; mở riêng kết quả Pages, Groups và Posts để quản trị viên rà nguồn thực tế.
- Thêm nhập hàng loạt tối đa 100 Page/Group từ URL hoặc dòng `Tên | URL | page/group | PageID`.
- API kiểm tra toàn bộ lô trước khi ghi, chuẩn hóa và loại trùng URL trong cùng lô; database dùng `ON CONFLICT DO NOTHING` để không ghi đè nguồn đã tồn tại.
- Mặc định nguồn mới nhập ở chế độ thủ công; chỉ bật Meta Graph cho Fanpage khi quản trị viên xác nhận đã có quyền truy cập.
- Bổ sung kiểm thử API bulk, trường hợp một dòng sai làm hủy toàn bộ lô và bỏ qua nguồn trùng. Bump PWA cache và đồng bộ phiên bản.
- Facebook search được mở trong tài khoản của người dùng; không tuyên bố tự tìm toàn bộ Facebook hoặc đọc Group riêng tư.


## v1.3.2 – Deployment Readiness & Regression Hardening
- Bổ sung kiểm thử tích hợp thật bằng HTTP mock cho sitemap khai báo trực tiếp trong `robots.txt` vượt giới hạn mỗi lượt và trang danh mục vượt giới hạn mỗi lượt; xác nhận cursor xoay vòng qua toàn bộ nguồn.
- Sửa test hợp đồng API để xác nhận `listing_cursor_url` được đọc đúng từ Supabase.
- Sửa preflight PWA: chấp nhận tên ứng dụng đầy đủ có chứa `TDTU HUB` và kiểm tra mọi icon được tham chiếu thực sự tồn tại.
- Bump cache Service Worker để buộc trình duyệt nhận app shell mới; đồng bộ version package, giao diện, User-Agent, schema và hướng dẫn bàn giao.
- Bổ sung hướng dẫn kết nối theo từng bước và script `npm run verify:connection` để kiểm tra Supabase/Vercel mà không hiển thị secrets.

### Kiểm thử v1.3.2
- `npm test`: 7 nhóm test PASS, bao gồm kiểm thử integration cho direct sitemap rotation và listing page cursor.
- `npm run preflight`: PASS trên Node.js 22; chỉ cảnh báo còn thiếu thông tin kết nối Supabase khi chưa cấu hình.
- Chưa thực thi schema trên Supabase thật, chưa deploy lên Vercel và chưa xác minh crawler live TDTU; các bước này cần tài khoản/hạ tầng của người dùng.

## v1.3.1 – Deployment Readiness & Source Rotation
- Bổ sung luân phiên sitemap trực tiếp từ `robots.txt` và sitemap con để không bỏ đói nguồn vượt giới hạn mỗi lượt.
- Bổ sung `listing_cursor_url` riêng, lưu nguyên tử cùng dữ liệu tin và checkpoint trong PostgreSQL.
- Thêm bộ công cụ preflight local/remote: kiểm tra cấu hình, quyền truy cập bảng/RPC và endpoint deploy mà không in secrets; không tự chạy lượt crawl khi chưa có `--collect`.
- Mở rộng kiểm thử tích hợp cho sitemap/listing vượt giới hạn và hướng dẫn bàn giao kết nối.

## v1.3.0 – Production Reliability Rewrite

### Retry queue và phục hồi nguồn lỗi
- Tách lỗi tải bài viết khỏi tiến độ sitemap. Timeout, HTTP 408/425/429 và 5xx được lưu vào `tdtu_news_retry_queue` với exponential backoff; lỗi vĩnh viễn hoặc đã vượt số lần thử chuyển sang `dead` để không khóa tiến độ toàn nguồn.
- Retry được chọn công bằng theo `source_group`. Khi thử lại thành công, URL được xóa khỏi queue; khi thất bại, số lần thử và thời điểm tiếp theo được cập nhật.
- Sitemap con lỗi tạm thời được ghi nhận là nguồn lỗi và crawler xoay qua sitemap kế tiếp; vòng index sẽ quay lại thử nguồn đó ở chu kỳ sau.

### Candidate windows và checkpoint
- Bổ sung candidate cursor cho từng sitemap/nhóm nguồn để duyệt dần sitemap lớn hơn giới hạn 2.000 URL mà không chỉ giữ mãi cửa sổ đầu.
- Việc chỉ nạp URL vào bộ nhớ không còn được xem là tiến độ. Cursor chỉ tiến qua chuỗi URL tuần tự đã được lưu thành công hoặc đã được ghi bền vững vào retry/dead-letter.
- Dữ liệu tin, retry/dead-letter, xóa retry thành công và checkpoint được commit bằng RPC `tdtu_news_commit_crawl_batch` trong một transaction PostgreSQL. Nếu lease hết hạn hoặc token không còn sở hữu khóa, transaction rollback.
- Thêm deadline tổng thể 30 giây cho crawler, dành ngân sách còn lại cho commit, ghi lịch sử và giải phóng lock.

### Parser và chuẩn hóa metadata
- Cải thiện parser nhẹ để xử lý RSS/Atom/sitemap có namespace prefix phổ biến, CDATA, link Atom và thuộc tính HTML đảo thứ tự.
- Chuẩn hóa `lastmod` thành ISO UTC; giữ ngày đăng là `null` nếu nguồn không cung cấp ngày đáng tin cậy.
- Thêm `field_provenance` để đánh giá metadata theo trường; giá trị rỗng không xóa dữ liệu tốt đã lưu.
- Thêm `content_hash` dạng MD5 trên các trường hiển thị sau merge, chỉ dùng phát hiện thay đổi nội dung, không dùng làm cơ chế xác thực.

### Vận hành và quan sát
- Bổ sung `source_failure_count` vào lịch sử crawl và endpoint protected `/api/cron/status`.
- Vercel Cron mỗi ngày làm lịch dự phòng; GitHub Actions tùy chọn gọi mỗi 30 phút. PostgreSQL lease lock ngăn hai scheduler thực thi crawler cùng lúc.
- Cập nhật cache PWA và nhãn phiên bản thành v1.3.1.

### Kiểm thử v1.3.1
- Mở rộng thành 7 nhóm test: static audit, startup, crawler, API/Cron, service worker, regression và SQL/API contract.
- Bổ sung tình huống 2.505 URL qua nhiều candidate windows, fairness nhiều nguồn, retry lỗi tạm thời, sitemap con HTTP 503, XML namespace, Atom namespace, HTML attribute order, metadata provenance, execution deadline và payload atomic RPC.
- Kiểm tra cú pháp JavaScript, JSON, assets, HTML IDs và CSS.
- Các test SQL/API là kiểm tra hợp đồng tĩnh/mock; chưa thực thi `schema.sql` trên PostgreSQL/Supabase thật. Chưa xác minh crawl live TDTU hoặc browser E2E production.

## v1.2.2 – Core Crawler Rewrite
- Phân phối lượt crawl bằng Fair Round-Robin và cursor nguồn.
- Lưu checkpoint theo từng sitemap, khóa lease phân tán và RPC commit checkpoint.
- Gộp metadata RSS/HTML, tránh thay thế trường có dữ liệu bằng chuỗi rỗng.
- Bổ sung kiểm thử retry HTTP 503, lock bận, release lock và checkpoint RPC.

## v1.2.1 – Cursor Isolation & Release Hardening
- Tách con trỏ bài viết riêng theo từng sitemap/trang danh mục; chuẩn hóa ngày theo múi giờ Việt Nam.
- Siết kiểm tra domain, robots, redirect, CSP và dữ liệu backup.
- Bổ sung kiểm thử service worker, ngày đăng qua nửa đêm UTC và domain guard.

## v1.1.1 – Stability & Security Hardening
- Chặn redirect và URL trong feed/sitemap/canonical ra ngoài host đang crawl; không cho HTTPS chuyển xuống HTTP.
- Crawler dừng an toàn khi không xác minh được `robots.txt` do lỗi mạng/server; giới hạn byte, timeout, redirect và số trang.
- Cải thiện xử lý ngày, phân loại tiếng Việt, backup và dữ liệu UI.

## v1.1.0 – Automatic News System
- Bổ sung crawler phía máy chủ, API đọc tin, Vercel Cron và tích hợp Supabase.
- Tách tin công khai đồng bộ từ máy chủ khỏi dữ liệu người dùng tự lưu trong trình duyệt.

## v1.0.0 – TDTU HUB Initial Build
- Xây dựng giao diện TDTU HUB, tổng quan, tin tức, điểm rèn luyện tham khảo, lịch cá nhân, tìm kiếm, lưu trữ cục bộ, sao lưu và PWA.
- Không có trang Hồ sơ; không tái sử dụng backend hoặc dữ liệu tài khoản của HUB gốc.


## v1.3.3 – Supabase New Secret API Key Compatibility

- Hỗ trợ khóa Supabase mới có tiền tố `sb_secret_`: gửi trong header `apikey`, không gửi dưới dạng `Authorization: Bearer` vì đây không phải JWT.
- Giữ tương thích với legacy `service_role` JWT: tiếp tục gửi cả `apikey` và `Authorization: Bearer`.
- Áp dụng nhất quán cho API tin tức, crawler REST/RPC và script `verify:connection`.
- Bổ sung regression tests cho cả định dạng key mới và legacy.
- Cập nhật hướng dẫn kết nối: ưu tiên Secret key mới; không sử dụng Publishable key cho backend.


## v1.4.0 – Social Activity Sources & Facebook Page Collector

- Thêm danh mục nguồn Facebook Page/Group lưu trong Supabase và giao diện quản trị trong phần Dữ liệu & cài đặt.
- Thêm API quản trị nguồn được bảo vệ bằng `TDTU_HUB_ADMIN_TOKEN`, có bật/tắt/xóa nguồn và kiểm tra kiểu URL.
- Thêm Meta Graph Page collector, chạy theo CRON và GitHub Actions; chỉ lưu bài có dấu hiệu hoạt động ĐRL, upsert theo permalink để giảm trùng.
- Mở rộng API tin công khai để trả các bài hoạt động Facebook đã được xác thực theo `source_kind`; tiếp tục giới hạn tin website ở domain TDTU.
- Group Facebook được lưu ở chế độ thủ công; không scrape Group hoặc nội dung riêng tư. Bộ lọc hoạt động dựa trên từ khóa, chỉ tạo ứng viên cần kiểm chứng, không xác nhận điểm ĐRL.
- Tạo `.env.example`, bổ sung migration schema, preflight và smoke tests cho social collector.


## v1.5.0 – Social Source Discovery & Bulk Onboarding

- Thêm bộ truy vấn khám phá Facebook theo nhóm chủ đề TDTU; mở riêng kết quả Pages, Groups và Posts để quản trị viên rà nguồn thực tế.
- Thêm nhập hàng loạt tối đa 100 Page/Group từ URL hoặc dòng `Tên | URL | page/group | PageID`. Group luôn ở chế độ thủ công.
- API kiểm tra toàn bộ lô trước khi ghi, chuẩn hóa và loại trùng URL trong cùng lô; database dùng `ON CONFLICT DO NOTHING` để không ghi đè nguồn đã tồn tại.
- Mặc định nguồn mới nhập ở chế độ thủ công; chỉ bật Meta Graph cho Fanpage khi quản trị viên xác nhận đã có quyền truy cập.
- Bổ sung kiểm thử API bulk, trường hợp một dòng sai làm hủy toàn bộ lô và bỏ qua nguồn trùng. Bump PWA cache và đồng bộ phiên bản.
- Facebook search được mở trong tài khoản của người dùng; không tuyên bố tự tìm toàn bộ Facebook hoặc đọc Group riêng tư.

## v1.6.6 — Service Worker Cache Isolation

- Sửa luồng `activate` của Service Worker: chỉ xóa cache có tiền tố `tdtu-hub-static-` thuộc TDTU HUB; không xóa cache của ứng dụng khác dùng chung origin.
- Tăng cache app shell từ `tdtu-hub-static-v17` lên `tdtu-hub-static-v18` để người dùng nhận bản Service Worker mới.
- Bổ sung kiểm thử hồi quy đảm bảo cache ngoài phạm vi TDTU HUB được giữ nguyên.
- Không đổi API, logic nghiệp vụ, biến môi trường hoặc Supabase schema/migrations; không cần migration database.
