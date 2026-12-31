/*
 * Dữ liệu cấu hình ban đầu cho TDTU HUB.
 * Không nhúng bài đăng hoặc dữ liệu của HUB/Trường Đại học Ngân hàng vào phiên bản TDTU.
 * Các giới hạn tiêu chí dưới đây là khung tham khảo 5 nhóm phổ biến, KHÔNG phải xác nhận
 * rằng đây là biểu mẫu/mức điểm chính thức đang áp dụng tại TDTU.
 */
window.TDTU_HUB_CONFIG = {
  version: 'v1.6.3',
  institutionName: 'Trường Đại học Tôn Đức Thắng',
  officialWebsite: 'https://tdtu.edu.vn/',
  criteria: [
    { id: 'I', name: 'Ý thức và kết quả học tập', shortName: 'Học tập', max: 20, description: 'Kết quả học tập, ý thức học tập và hoạt động học thuật.' },
    { id: 'II', name: 'Ý thức chấp hành nội quy, quy chế', shortName: 'Nội quy', max: 25, description: 'Chấp hành quy định của nhà trường và pháp luật.' },
    { id: 'III', name: 'Hoạt động chính trị, xã hội, văn hóa, thể thao', shortName: 'Hoạt động', max: 20, description: 'Tham gia hoạt động Đoàn – Hội, văn hóa, thể thao và phong trào.' },
    { id: 'IV', name: 'Phẩm chất công dân và quan hệ cộng đồng', shortName: 'Cộng đồng', max: 25, description: 'Tinh thần trách nhiệm, tình nguyện và đóng góp cho cộng đồng.' },
    { id: 'V', name: 'Trách nhiệm cán bộ lớp, đoàn thể và nhiệm vụ', shortName: 'Trách nhiệm', max: 10, description: 'Vai trò, nhiệm vụ được giao và đóng góp trong tổ chức.' }
  ],
  initialNews: [],
  initialNotices: []
};
