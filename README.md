# Ba Làng

Trang đăng nhập và đăng ký sử dụng Supabase Auth với email và mật khẩu.

## Cấu hình Supabase

1. Tạo một dự án tại [Supabase](https://supabase.com/).
2. Trong `index.html`, thay `YOUR_SUPABASE_URL` và `YOUR_SUPABASE_ANON_KEY` bằng Project URL và publishable key (hoặc anon key) trong phần API của dự án.
3. Trong Supabase, bật Email provider ở **Authentication → Providers → Email**. Nếu bật xác nhận email, người đăng ký cần xác nhận qua email trước khi đăng nhập.
4. Chạy trang qua máy chủ web tĩnh, ví dụ `npx serve .`, rồi mở địa chỉ mà máy chủ cung cấp. Tránh mở trực tiếp bằng `file://`.

Trang này dùng Supabase Auth để quản lý thông tin đăng nhập; không lưu mật khẩu thô trong mã nguồn hay cơ sở dữ liệu ứng dụng. Chỉ dùng publishable/anon key ở trình duyệt, không đưa service-role key vào mã frontend.