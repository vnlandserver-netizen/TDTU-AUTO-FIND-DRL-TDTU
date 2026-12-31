# TDTU HUB v1.5.0 – Social Source Discovery & Bulk Onboarding

## Phần mới
- Quản lý nguồn Facebook trong **Dữ liệu & cài đặt → Quản lý nguồn Facebook**.
- Thêm, bật/tắt và xóa nguồn Fanpage/Group bằng API quản trị có token riêng.
- Fanpage có thể lấy bài đăng qua Meta Graph API khi chủ dự án cấu hình token và được Meta cấp quyền thích hợp.
- Bài đăng được lọc bằng bộ từ khóa hoạt động; bài phù hợp được nhập thành ứng viên `Hoạt động & ĐRL`, giữ liên kết bài gốc và Fanpage nguồn.
- Upsert theo URL bài đăng để chống trùng.
- Lịch GitHub Actions gọi cả crawler website TDTU và Facebook Page collector.
- Lỗi thu thập không làm tiến mốc `last_fetched_at`, để lần sau thử lại cùng cửa sổ dữ liệu.

## Giới hạn cần biết
- Không tự tìm tất cả Facebook Page/Group trên Internet; quản trị viên vẫn phải thêm nguồn đã xác minh.
- Meta Graph API chỉ đọc được Page mà ứng dụng/token có quyền thích hợp.
- Group được lưu trong danh sách theo dõi thủ công; không scrape Group, không truy cập nội dung riêng tư.
- Bộ lọc hiện là heuristic từ khóa, chưa phải AI. Bài thu thập là ứng viên, không chứng minh được hoạt động được tính điểm ĐRL.
- Chưa chạy migration trên Supabase thật, chưa gọi Meta Graph API thật và chưa deploy Vercel trong môi trường phát hành này.

## Kiểm tra cục bộ
- `npm test`: 8 nhóm test PASS, gồm static audit, startup, crawler, API/security, service worker, regression, SQL contract và social/bulk source import.
- `npm run preflight`: PASS; cảnh báo secrets / Meta API chưa cấu hình là dự kiến trước khi kết nối production.
- `node --check` cho toàn bộ tệp JavaScript và parse các tệp JSON: PASS.
- Schema v1.5.0 không có thay đổi cấu trúc so với v1.4.0; không cần chạy lại SQL nếu database đã migrate thành công ở v1.4.0.

## Việc cần làm khi cài đặt
1. Dùng một Supabase project riêng hoặc project đã xác nhận dành cho TDTU HUB; sao lưu trước khi chạy schema.
2. Chạy toàn bộ `supabase/schema.sql` của v1.5.0.
3. Cấu hình các biến môi trường trong `CONNECTION_HANDOFF.md`.
4. Deploy Vercel, sau đó thêm những Fanpage bạn có quyền kết nối trong màn hình quản lý nguồn.


## Điểm mới trong v1.5.0
- Mục khám phá nguồn mở Facebook Search theo chủ đề TDTU, phân tách Page/Group/Post.
- Nhập hàng loạt tối đa 100 URL/lần, hỗ trợ tên, URL, loại nguồn và Page ID.
- Kiểm tra nguyên lô trước khi ghi, khử trùng URL và không ghi đè nguồn đã có.
- Đây không phải công cụ scrape toàn Facebook; Group không được tự thu thập.
