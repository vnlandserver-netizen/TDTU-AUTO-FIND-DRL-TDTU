# TDTU HUB v1.6.6 — Final Audit

## Kết quả phát hành

Bản v1.6.6 được tạo từ v1.6.5 sau khi rà soát lại gói ZIP đã phát hành. Phát hiện một điểm cần gia cố trong Service Worker: khi kích hoạt phiên bản mới, mã cũ xóa toàn bộ Cache Storage của origin, kể cả cache không thuộc TDTU HUB. Bản này giới hạn thao tác dọn cache vào namespace `tdtu-hub-static-` của chính ứng dụng.

## Thay đổi

- Cache app shell được nâng từ `tdtu-hub-static-v17` lên `tdtu-hub-static-v18`.
- Khi activate, Service Worker chỉ xóa các cache cũ có tiền tố `tdtu-hub-static-`; cache của ứng dụng khác trên cùng origin không bị tác động.
- Bổ sung test hồi quy mô phỏng nhiều cache trong cùng origin và xác nhận cache ngoài TDTU HUB không bị xóa.
- Đồng bộ số phiên bản `1.6.6` trong package, cấu hình frontend, user-agent collector, preflight, README và hướng dẫn deploy.

## Kiểm tra cục bộ

- `npm test`: PASS — 12 nhóm kiểm thử, bao gồm kiểm thử mới cho cache isolation.
- `npm run preflight`: PASS; các cảnh báo thiếu secrets trong môi trường audit là bình thường và đồng nghĩa chưa xác minh tích hợp production.
- `node --check`: kiểm tra cú pháp JavaScript cho toàn bộ file runtime, scripts và tests.
- `tinycss2`: không có lỗi phân tích cú pháp CSS.
- JSON parse: `package.json`, `manifest.webmanifest`, `vercel.json`, `news-sources.json` hợp lệ.
- YAML parse: workflow GitHub Actions hợp lệ về cú pháp.
- ZIP được đóng gói, giải nén sang thư mục mới và chạy lại toàn bộ kiểm thử.

## Phạm vi giữ nguyên

Không đổi Supabase schema/migrations, API contract, admin auth, news collector, Facebook Page collector, AI provider/fallback, logic điểm rèn luyện hoặc dữ liệu cá nhân. Không cần migration database hoặc đổi Environment Variables khi nâng từ v1.6.5.

## Giới hạn xác minh

Chưa thể kiểm thử trực tiếp credentials Supabase, Meta Graph API, Groq/Gemini hoặc deployment Vercel production trong môi trường này. Chưa thực hiện xác minh render trên trình duyệt thật; test giao diện là static/style audit. Việc kết nối các dịch vụ cần chạy `npm run verify:connection` với `.env` của chủ dự án sau khi deploy.
