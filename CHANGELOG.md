# Changelog – TDTU HUB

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
