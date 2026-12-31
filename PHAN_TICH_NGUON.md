# Phân tích bộ RAR được cung cấp

> **Lưu ý về thời điểm tài liệu:** báo cáo phân tích và kiểm toán ban đầu được lập ở giai đoạn v1.3.2. Sau đó dự án tiếp tục được nâng cấp; mã nguồn hiện tại trong gói phát hành là **TDTU HUB v1.5.0 – Social Source Discovery & Bulk Onboarding**. Nội dung phía dưới vẫn được giữ như lịch sử phân tích, không phải mô tả đầy đủ của v1.5.0. Xem README.md và CONNECTION_HANDOFF.md để biết hướng dẫn phiên bản mới.

## Mục tiêu trong file hướng dẫn

`Hướng dẫn.txt` yêu cầu chuyển HUB thành một phiên bản phục vụ sinh viên TDTU, thay đổi phong cách giao diện, giữ các chức năng hữu ích ngoại trừ trang Hồ sơ và có thể triển khai trên Vercel. Người gửi file nói rõ mã nguồn chỉ được sao chép/tải về một phần.

## Các phần đã nhận diện

| Tệp / nhóm tệp | Nội dung nhận diện | Cách xử lý trong bản TDTU |
|---|---|---|
| `1.txt` | Mã HTML/CSS/JavaScript đầy đủ nhất của giao diện HUB được xem qua view-source; chứa bài viết, phân loại ĐRL, thông báo, lịch, điểm và nhiều tương tác. | Dùng để lập danh sách chức năng và luồng thao tác; viết lại giao diện và logic theo cấu trúc mới. |
| `4.txt` | Bản trích xuất dạng văn bản của trang HTML; mất một phần dấu ngoặc/thuộc tính do định dạng trích xuất. | Dùng đối chiếu, không dùng làm mã nguồn để chạy. |
| `2.txt` | CSS nhúng từ Google Fonts cho Be Vietnam Pro. | Giữ Be Vietnam Pro làm font ưu tiên, có font hệ thống dự phòng. |
| `3.txt` | Manifest PWA của HUB. | Viết manifest riêng cho TDTU HUB. |
| `6.txt` | Script Cloudflare Browser/RUM đã rút gọn. | Không cần cho chức năng ứng dụng nên loại bỏ. |
| `firebase-app-compat.js`, `firebase-auth-compat.js` và các tệp `.ts` liên quan | Thành phần SDK Firebase Auth/compat và các module nội bộ của thư viện. | Không coi đây là backend của ứng dụng; không cần sao chép vào dự án tĩnh mới. |
| `1.PNG`–`7.PNG` | Ảnh chụp cây thư mục/mã nguồn, có nhiều module Firebase và thư viện phụ thuộc. | Dùng để hiểu bộ mã là một phần cây SDK/thư viện, không phải toàn bộ dự án web có thể build độc lập. |

## Chức năng nhận diện ở HUB gốc

- Tab Tin tức, Phân loại ĐRL và Thông báo trường.
- Tìm kiếm qua nội dung bài đăng và thông báo.
- Theo dõi tổng điểm và các nhóm tiêu chí theo học kỳ.
- Thêm điểm thủ công, xem mục đã ghi nhận, xóa và khôi phục lịch sử.
- Lịch hoạt động có chế độ cá nhân và toàn thể; tạo, sửa, xóa sự kiện.
- Từ bài đăng có thể đưa hoạt động vào lịch, sau đó xác nhận tham gia để ghi nhận điểm.
- Góp ý, xuất/nhập dữ liệu, giao diện sáng/tối và PWA.
- Đăng nhập Google và đồng bộ dữ liệu qua API riêng của HUB.

## Những thành phần không thể chuyển nguyên trạng

1. **Nguồn tin:** các bài viết, trang Facebook, đơn vị, thông báo và hạn đăng ký trong dữ liệu gốc thuộc hệ sinh thái HUB/Trường Đại học Ngân hàng. Bản TDTU không chép lại dữ liệu đó.
2. **Đăng nhập/đồng bộ:** bộ file không chứa backend Cloudflare Worker/D1 của HUB ở dạng mã nguồn có thể triển khai, cũng không có cấu hình backend được cấp cho TDTU. Firebase project và API endpoint được nhúng trong mã gốc thuộc dự án HUB, không được tái sử dụng.
3. **Điểm rèn luyện:** thang điểm HUB trong `1.txt` là cấu hình riêng của HUB. Dự án mới có khung 5 nhóm tham khảo, gắn cảnh báo rõ ràng và không tự nhận đó là thang điểm chính thức hiện hành của TDTU.
4. **Tin tức và thông báo tự động:** phần mã nguồn cung cấp không cho thấy một pipeline crawler/feed TDTU hoàn chỉnh có thể triển khai độc lập. Bản hiện tại cho phép người dùng tự lưu bài viết, đường dẫn nguồn và thông báo.

## Những gì đã thực hiện trong dự án mới

- Xây dựng trang tổng quan, tin tức/hoạt động, điểm rèn luyện và lịch hoạt động; không tạo trang Hồ sơ.
- Viết mới theme TDTU-inspired theo hướng xanh navy/xanh dương, bố cục dashboard, responsive cho điện thoại và desktop.
- Bổ sung lưu cục bộ, nhiều học kỳ, bản ghi điểm, phân loại theo nhóm, lịch sự kiện, đưa nội dung vào lịch, xác nhận tham gia, lịch sử xóa/khôi phục.
- Bổ sung tìm kiếm, lọc nội dung, dark mode, xuất/nhập JSON và PWA.
- Thêm `README.md` hướng dẫn chạy và triển khai Vercel.

## Các giới hạn cần hoàn thiện nếu muốn vận hành quy mô trường

- Cần nguồn dữ liệu chính thức TDTU (RSS/API hoặc danh sách nguồn và quy trình cập nhật) để tự động hóa tin tức và thông báo.
- Cần xác nhận quy chế ĐRL, mức điểm, điều kiện/minh chứng và quy trình công nhận đang áp dụng tại TDTU.
- Cần backend riêng nếu muốn đăng nhập, đồng bộ nhiều thiết bị, gửi góp ý, hoặc chia sẻ lịch sự kiện toàn trường. Không thể thay thế backend bằng cách đưa khóa bí mật vào JavaScript phía trình duyệt.


## Nâng cấp v1.1.0 – Automatic News System

Bản nâng cấp bổ sung pipeline tin tức phía máy chủ mà không sử dụng API/Firebase/Worker của HUB cũ:

- `api/_lib/news.js`: đọc luật `Allow/Disallow` trong `robots.txt`, khám phá sitemap XML, RSS/Atom và liên kết bài viết; trích xuất tiêu đề, mô tả, ảnh, ngày đăng, URL chuẩn và phân loại sơ bộ.
- `api/cron/collect.js`: endpoint thu thập được bảo vệ bằng `CRON_SECRET`; hỗ trợ lịch chạy Vercel Cron.
- `api/news.js`: API đọc dữ liệu tin đã lưu cho giao diện.
- `supabase/schema.sql`: bảng lưu tin, unique URL để upsert chống trùng, bật RLS và chỉ cho backend dùng service role.
- `app.js`: trộn tin từ máy chủ với bài người dùng tự thêm; cache tin gần nhất; đánh dấu tin tự động; không cho sửa/xóa bài gốc.
- `sw.js`: loại API khỏi cache app-shell để tránh trả về HTML offline thay cho JSON.

### Giới hạn vận hành cần lưu ý

Bộ crawler được thiết kế theo cơ chế tự dò, không hard-code endpoint RSS/API chưa được xác minh. Trong môi trường tạo bản build không thể xác nhận trực tiếp sitemap và cấu trúc HTML hiện tại của `tdtu.edu.vn`; vì thế cần cấu hình Supabase/Vercel, chạy lượt crawl đầu tiên và kiểm tra số bài thực tế. Nếu trang chủ không liên kết các danh mục cần thiết hoặc sitemap không chứa bài viết, thêm các URL danh mục chính thức đã kiểm tra vào `TDTU_NEWS_EXTRA_SEEDS`. Bản hiện tại chỉ thu thập trên cùng host nguồn (hỗ trợ alias www), chưa crawl các subdomain/website đơn vị khác hoặc Facebook.


## Kiểm tra và gia cố v1.1.1

Các điểm được rà soát và sửa sau kiểm toán mã nguồn:

- Chặn redirect và URL trong feed/sitemap/canonical ra ngoài host đang crawl; không cho HTTPS chuyển xuống HTTP.
- Crawler dừng an toàn khi `robots.txt` lỗi mạng hoặc lỗi server, thay vì mặc định crawl không hạn chế. HTTP 404/410 được xử lý như file robots không tồn tại.
- Giới hạn byte response, thời gian request, redirect và số trang; đọc cấu hình giới hạn thực tế từ `news-sources.json`.
- Chuẩn hóa từ khóa tiếng Việt có dấu cho nhận diện loại tin; ngày đăng lấy theo múi giờ `Asia/Ho_Chi_Minh`, `published_at` là `null` nếu nguồn không cung cấp ngày.
- API tin trả 503 khi Supabase lỗi; endpoint Cron yêu cầu secret tối thiểu 32 ký tự và domain nguồn HTTPS thuộc `tdtu.edu.vn` hoặc subdomain.
- Làm sạch dữ liệu khi tải backup, loại bản ghi sai dạng và giới hạn file nhập; sửa listener `dialogClose` đăng ký lặp.
- Cập nhật nhãn phiên bản thành v1.1.1 và làm rõ tin công khai được đồng bộ trong khi dữ liệu cá nhân vẫn chỉ lưu cục bộ.

### Kiểm thử đã chạy

`npm test` chạy thành công 3 nhóm kiểm tra: startup và dữ liệu backup lỗi; crawler với HTTP server giả lập (sitemap, RSS/Atom, redirect khác host, robots lỗi, giới hạn response); API/Cron/Supabase mock (auth, giới hạn query, upsert, sự cố database). Đã kiểm tra cú pháp JavaScript, JSON, tài nguyên tĩnh và cấu trúc ZIP. Chưa chạy kiểm thử browser end-to-end và chưa crawl live website TDTU trong môi trường hiện tại.


## Kiểm tra và hoàn thiện v1.2.1

Các thay đổi phát hành v1.2.1 sau rà soát sâu hơn:

- Crawler lưu cursor sitemap con và map `article_cursors` riêng cho từng sitemap/trang danh mục; khi quay lại nguồn cũ, tiếp tục từ bài trước đó thay vì lặp nhóm đầu.
- Chỉ ghi vào Supabase bài có URL và source URL HTTPS thuộc domain TDTU; cursor lưu trữ được kiểm tra host trước khi sử dụng.
- Xử lý CDATA trong RSS/Atom/XML; timestamp được chuẩn hóa và ngày hiển thị nhất quán theo múi giờ Việt Nam ở cả backend lẫn frontend.
- CSP cho phép đúng stylesheet/font host đang được trang sử dụng; Cron có header `no-store` và `noindex`, Bearer token được so sánh constant-time.
- Điểm và sự kiện liên kết được đồng bộ khi cập nhật/xóa/khôi phục. Ghi dữ liệu cục bộ thất bại sẽ rollback snapshot và không hiển thị toast thành công.
- Bổ sung kiểm thử sitemap index nhiều sitemap con, ngày đăng qua nửa đêm UTC, XML CDATA, domain guard và API/Cron với HTTP mock.

`npm test` chạy qua toàn bộ 5 nhóm audit/smoke, gồm kiểm thử service worker và fallback offline. CSS được phân tích bằng `tinycss2` không có lỗi top-level. Chưa xác nhận live sitemap/RSS TDTU và chưa chạy browser end-to-end thành công trong môi trường build; Chromium headless không hoàn tất, nên cần kiểm tra giao diện trên trình duyệt thật sau deploy.


### Bổ sung v1.2.1
- Tách con trỏ bài viết theo từng sitemap/trang danh mục trong `article_cursors` JSONB; kiểm thử nhiều lượt luân phiên chứng minh crawler tiếp tục qua bài cũ hơn thay vì lặp nhóm bài đầu.
- Giới hạn map con trỏ ở 1.000 nguồn để kích thước JSONB có giới hạn; nếu hệ thống mở rộng tới hàng nghìn nguồn nên chuyển checkpoint sang bảng riêng theo từng nguồn thay vì tiếp tục phình một JSONB duy nhất.


## Nâng cấp v1.2.2 – Core Crawler Rewrite

- Phân phối lượt crawl bằng Fair Round-Robin. Ngân sách ưu tiên bài mới nhất tối đa bằng một nửa giới hạn; phần còn lại giữ cho tiến độ tuần tự. Cursor nguồn giúp xoay lượt bắt đầu để tránh thiên vị khi có nhiều sitemap hơn ngân sách. Giới hạn 2.000 ứng viên đầu vào cũng chia vòng giữa nhóm nguồn để sitemap lớn không chiếm hết danh sách trước khi scheduler chạy.
- Checkpoint bài viết chỉ tiến qua chuỗi URL tuần tự đã tải và trích xuất thành công. Nếu một bài trả lỗi/không phân tích được, cursor dừng trước bài đó để lượt sau thử lại kể cả khi request kế tiếp hoàn tất trước. `lastmod` được chuẩn hóa ISO UTC trước khi sắp xếp và so sánh.
- Trộn các bản ghi RSS và HTML theo URL chuẩn, bổ sung trường có giá trị, giữ mô tả dài hơn và phân loại đặc hiệu; không thay metadata hiện hữu bằng dữ liệu thiếu.
- PostgreSQL RPC xử lý upsert theo từng trường và khóa lease phân tán. Checkpoint chỉ được ghi khi token UUID vẫn là chủ khóa và lease còn hiệu lực.
- Cả Vercel Cron và GitHub Actions được khóa chung qua database; lượt trùng nhận HTTP 202, không đọc website nguồn.

### Kiểm thử v1.2.2
`npm test` chạy 5 nhóm audit/smoke: static audit, startup/backup, crawler, API/Cron/Supabase RPC và service worker. Đã thêm mock cho 4 nguồn cạnh tranh, merge metadata, retry bài HTTP 503, lock bận, lock release khi lỗi và checkpoint RPC. Đây vẫn là test Node/HTTP giả lập; chưa thực thi SQL trên Supabase production, chưa xác minh crawl live TDTU và chưa chạy trình duyệt end-to-end. Chạy toàn bộ `supabase/schema.sql` trên project Supabase trước khi deploy bản này.


## Kiểm toán và nâng cấp v1.3.2 – Deployment Readiness & Regression Hardening

Bản v1.2.2 có các nhóm test smoke đạt yêu cầu nhưng kiểm toán bổ sung phát hiện những rủi ro dài hạn: một URL lỗi kéo dài có thể giữ tiến độ tuần tự tại chỗ; candidate pool cố định có thể không duyệt đến phần đuôi của sitemap lớn; và hai luồng ghi dữ liệu/checkpoint tách rời có thể để lại trạng thái không nhất quán nếu function dừng giữa chừng.

### Thay đổi trong v1.3.2

- Bổ sung kiểm thử HTTP integration chứng minh sitemap khai báo trực tiếp trong `robots.txt` và các trang danh mục vượt giới hạn mỗi lượt đều được luân phiên qua nhiều lần chạy.
- Bổ sung preflight kiểm tra PWA manifest/icon, package version, cấu hình môi trường và hướng dẫn kết nối Supabase/GitHub/Vercel.

- **Retry Queue / Dead Letter:** lỗi tạm thời được lưu trong `tdtu_news_retry_queue` với exponential backoff. Lỗi vĩnh viễn hoặc vượt số lần thử chuyển sang trạng thái `dead`, để không khóa tiến độ của cả sitemap. Retry được phân phối theo source group.
- **Candidate cursor:** mỗi sitemap/nhóm nguồn có cursor riêng để cửa sổ ứng viên giới hạn 2.000 URL có thể dịch chuyển qua nhiều lượt. Việc nạp candidate không tự động ghi nhận tiến độ.
- **Checkpoint bền vững:** một URL chỉ được tính là đã xử lý khi dữ liệu bài đã được lưu thành công hoặc lỗi đã được ghi vào retry/dead-letter queue. Cursor tuần tự dừng tại URL đầu tiên chưa có kết quả bền vững.
- **Atomic commit:** RPC `tdtu_news_commit_crawl_batch` ghi tin, ghi retry/dead-letter, hoàn tất retry thành công và cập nhật checkpoint trong cùng transaction. Lệnh cập nhật checkpoint xác minh lock token và thời hạn lease; nếu không còn quyền sở hữu, transaction bị rollback.
- **Execution budget:** crawler có deadline tổng thể 30 giây, thấp hơn `maxDuration` 60 giây trong cấu hình Vercel để dành ngân sách cho Supabase commit, lịch sử chạy và giải phóng lock.
- **Parser nhẹ cải thiện:** bổ sung xử lý namespace prefix phổ biến trong XML RSS/Atom/sitemap, CDATA, link Atom và thứ tự thuộc tính HTML. Không thêm Cheerio hoặc fast-xml-parser; parser chưa phải triển khai đầy đủ chuẩn HTML5/XML và có thể cần adapter khi website thay đổi markup.
- **Provenance và content fingerprint:** điểm tin được merge theo từng trường dựa trên provenance/score, không thay dữ liệu tốt bằng giá trị rỗng. `content_hash` là MD5 trên các trường hiển thị sau merge, chỉ phục vụ phát hiện thay đổi nội dung, không phục vụ xác thực.
- **Monitoring:** lịch sử chạy có `source_failure_count`; endpoint `/api/cron/status` yêu cầu Bearer `CRON_SECRET` và trả số lượt crawl cùng số retry/dead-letter.

### Kiểm thử v1.3.2

`npm test` bao gồm 7 nhóm:

1. Static audit – HTML ID, tài nguyên, cấu hình, version, headers và secret.
2. Startup – khởi tạo ứng dụng, backup sai cấu trúc và ngày dữ liệu.
3. News collector – robots, redirect, giới hạn response, sitemap/RSS/Atom, namespace, HTML attribute order, sitemap con lỗi và retry.
4. API – xác thực Cron, API đọc tin, Supabase RPC mock, lock, atomic commit và status endpoint.
5. Service Worker – app shell cache và offline fallback.
6. v1.3.2 regression – candidate windows đi qua 2.505 URL, fairness đa nguồn, retry selection, metadata provenance và execution deadline; HTTP integration kiểm tra sitemap/listing cursor qua nhiều lượt.
7. SQL/API contract – đối chiếu tham số RPC và cấu trúc queue, lease, provenance, hash, source monitoring giữa JavaScript và SQL.

Đây là test Node.js/HTTP mock và kiểm tra hợp đồng SQL tĩnh. Không có PostgreSQL local trong môi trường build và không có quyền vào Supabase project của người dùng, vì vậy chưa thể tuyên bố migration đã được thực thi trên database thật. Chưa xác minh live sitemap/RSS/HTML TDTU và chưa chạy browser end-to-end trên Chrome thật.

### Giới hạn còn lại cần theo dõi

- Parser là implementation nhẹ dựa trên xử lý chuỗi/regex; markup phức tạp, HTML không chuẩn hoặc trang render nội dung hoàn toàn bằng JavaScript có thể không được trích xuất đúng. Khi gặp nguồn thực tế như vậy, nên thêm parser/adaptor theo nguồn hoặc worker trình duyệt riêng, không nâng tất cả crawler sang Playwright.
- Candidate pool được giới hạn 2.000 URL trên mỗi lượt và duyệt tiếp bằng cursor. Nguồn sitemap thay đổi URL hoặc `lastmod` có thể làm thứ tự candidate thay đổi; nên quan sát các lượt chạy và bổ sung test bằng snapshot nguồn thật sau khi triển khai.
- Lease lock và atomic RPC đã được kiểm tra bằng mock/static contract; cần chạy schema trên PostgreSQL/Supabase thật và thử hai scheduler đồng thời trước khi vận hành production.
- Chưa xác minh domain phụ, site khoa/viện độc lập hay Facebook; nguồn mặc định chỉ là `https://tdtu.edu.vn/` và crawler hiện giới hạn cùng host của nguồn đó.
