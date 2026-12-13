# Ba Làng — game web multiplayer

Game dùng Supabase Auth để đăng nhập, Supabase Postgres để lưu nhân vật/vật phẩm và Supabase Realtime để cập nhật bản đồ, hành trang và người chơi đang online.

## Cài đặt cơ sở dữ liệu game

1. Mở đúng dự án Supabase của game.
2. Vào **SQL Editor → New query**.
3. Mở `supabase/setup.sql`, dán toàn bộ nội dung vào SQL Editor rồi bấm **Run**.
4. Chạy trang bằng máy chủ web tĩnh, ví dụ `npx serve .`; không mở trực tiếp bằng `file://`.

Tệp SQL tạo bảng nhân vật, định nghĩa vật phẩm, hành trang 25 ô và vật phẩm trong thế giới; bật RLS; thêm các hàm RPC nguyên tử để nhặt/quăng đồ an toàn; đồng thời thêm các bảng cần thiết vào Supabase Realtime. Khi người đầu tiên vào thế giới, hệ thống tạo 42 món đồ dùng chung. Mỗi lần nhặt thành công, thế giới tự bổ sung để duy trì số lượng vật phẩm.

## Cách chơi hiện tại

- Đăng nhập rồi tạo tên nhân vật và chọn giới tính. Thông tin này được lưu theo tài khoản.
- Chạm vật phẩm trên bản đồ để nhặt. Nếu hai người cùng nhặt một món, chỉ một người nhận được.
- Vật phẩm và số lượng được lưu ngay trong cơ sở dữ liệu. Đăng xuất rồi đăng nhập lại sẽ tải lại nhân vật và hành trang.
- Chọn ô trong hành trang, bấm một vị trí trên bản đồ, rồi bấm **Quăng**. Món đồ sẽ xuất hiện công khai để người chơi khác nhặt.
- Hành trang có 25 ô; thỏi vàng và bình máu có thể cộng dồn.

Đây là bản mẫu thế giới chung với nhặt/quăng đồ và hiện diện online; chưa có di chuyển nhân vật, chiến đấu, nhiệm vụ hay máy chủ game chuyên dụng. Supabase Realtime đồng bộ sự kiện, còn các thao tác nhặt/quăng được xác nhận nguyên tử ở Postgres để tránh nhân đôi vật phẩm.

Chỉ dùng publishable/anon key ở frontend; không đưa service-role key vào mã trình duyệt. Mật khẩu do Supabase Auth quản lý, không lưu trong bảng game.
