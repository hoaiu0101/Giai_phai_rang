# Website ôn thi Giải phẫu răng

Website tĩnh (HTML/CSS/JS + JSON). Không cần server riêng, không cần API key, không phụ thuộc dịch vụ trả phí.

## Chức năng
Tổng quan · Ngân hàng câu hỏi (lọc, tìm kiếm, xem đáp án) · Luyện tập (theo chương, chủ đề, nguồn, độ khó, trộn ngẫu nhiên, hiện đáp án và giải thích sau khi trả lời) · Thi thử: đề dự đoán 50 câu + 20 câu bổ sung (đồng hồ chỉnh được, bảng điều hướng, đánh dấu, đổi đáp án trước khi nộp, chấm tự động, xem lại, phân tích theo chương) · Flashcard (lật thẻ, Đã nhớ/Chưa nhớ) · Câu sai (tự lưu, làm lại, lọc chương, xóa khi đã nắm, đếm số lần sai) · Thống kê · Cài đặt (xuất CSV câu hỏi, xuất/nhập JSON tiến độ có kiểm tra dữ liệu, xóa tiến độ).

Tiến độ lưu bằng LocalStorage của trình duyệt (mỗi thiết bị một bản; dùng Xuất/Nhập JSON để chuyển máy).

## Triển khai lên GitHub Pages
1. Tạo repository mới trên GitHub (ví dụ `giai-phau-rang`).
2. Tải toàn bộ nội dung thư mục `04_Website` lên nhánh `main` (giữ thư mục `images/`).
3. Vào **Settings → Pages**, chọn *Deploy from a branch*, nhánh `main`, thư mục `/ (root)`, bấm Save.
4. Sau 1–2 phút, mở địa chỉ `https://<tên-tài-khoản>.github.io/giai-phau-rang/`.
5. Trên iPhone: mở bằng Safari → Chia sẻ → *Thêm vào MH chính* để dùng như ứng dụng.

> Mở trực tiếp `index.html` bằng file:// sẽ không tải được `questions.json` (trình duyệt chặn). Dùng GitHub Pages hoặc chạy thử: `python3 -m http.server` trong thư mục này rồi mở http://localhost:8000.

## Cập nhật câu hỏi
Sửa `questions.json` (cấu trúc giống `02_Question_Bank/complete_question_bank.json`) và `mock-exams.json`. Mỗi câu: `id, chapterNo, chapter, topic, source, difficulty, question, options{A,B,C,D}, correctAnswer, explanation, reviewStatus, reviewNote, warning, image, sourceRef`.
