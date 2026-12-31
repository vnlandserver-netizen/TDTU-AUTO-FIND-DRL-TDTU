# TDTU HUB

**Phiên bản 1.6.6 — Service Worker Cache Isolation & Final Audit**

TDTU HUB là dự án cộng đồng độc lập hỗ trợ sinh viên lưu tin tức, khám phá hoạt động, tự theo dõi điểm rèn luyện và quản lý lịch cá nhân. Đây không phải website chính thức hoặc hệ thống được Trường Đại học Tôn Đức Thắng bảo trợ.

## Chức năng

- Tin tức TDTU được thu thập từ các nguồn website đã cấu hình.
- Quản lý nguồn Facebook Page và Group; Page chỉ tự thu thập khi Meta App/token có quyền phù hợp. Group hiện chỉ theo dõi thủ công.
- Phân tích bài đăng bằng Groq/Gemini, đưa kết quả vào hàng chờ quản trị viên duyệt.
- Quản trị qua phiên cookie HttpOnly, Secure, SameSite Strict.
- Sinh viên tự lưu hoạt động, minh chứng và lịch cá nhân trên trình duyệt.
- Hỗ trợ PWA, giao diện sáng/tối và điều hướng responsive.

## Chạy và kiểm tra cục bộ

Yêu cầu Node.js 20 trở lên.

```bash
npm test
npm run preflight
```

Để xác minh kết nối dịch vụ sau khi cấu hình `.env` cục bộ:

```bash
npm run verify:connection
```

Không commit `.env`, access token, API key hoặc secret.

## Triển khai

1. Tạo Supabase project và chạy `supabase/schema.sql` nếu cài mới.
2. Khi nâng cấp, chỉ chạy migration được chỉ rõ trong `CONNECTION_HANDOFF.md` cho phiên bản database hiện tại.
3. Đẩy mã nguồn lên GitHub và import repository vào Vercel.
4. Thiết lập các biến môi trường server-side theo `.env.example` và hướng dẫn kết nối.
5. Redeploy Vercel, sau đó chạy `npm run verify:connection` từ môi trường đã có `.env` để kiểm tra endpoint.

**Hướng dẫn từng bước:** xem [`CONNECTION_HANDOFF.md`](CONNECTION_HANDOFF.md).

**Lịch sử thay đổi:** xem [`CHANGELOG.md`](CHANGELOG.md).

**Kết quả rà soát bản mới:** xem [`AUDIT_REPORT_v1.6.6.md`](AUDIT_REPORT_v1.6.6.md).

## Lưu ý dữ liệu và ĐRL

Điểm rèn luyện trong ứng dụng là dữ liệu tự ghi nhận trên thiết bị, không phải điểm chính thức do TDTU xác nhận. Việc quản trị viên duyệt bài trên TDTU HUB cũng không đồng nghĩa nhà trường công nhận hoạt động đó được cộng điểm. Hãy đối chiếu quy định và minh chứng chính thức hiện hành.
