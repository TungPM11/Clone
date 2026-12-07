# Edit trực quan

Sửa thẳng trên khung xem trước, không cần gõ vào chat. Mỗi thao tác được ghi ngay vào mã nguồn; mô hình không tham gia. Preview build lại khi tắt Edit.

## Cài đặt

Cần image sandbox mới (`hpt-sandbox:2`):

```
npx -y pnpm@10.34.9 sandbox:image
```

Bản xem trước build bằng image cũ không có vị trí phần tử, nên phải build lại mới sửa được.

## Cách dùng

Nút **Edit** trên thanh preview (ẩn trên màn hình hẹp dưới 768px).

- **Edit**: nội dung chữ, kiểu chữ, màu, nền, bố cục, viền, hiển thị, bóng của phần tử đang chọn.
- **Thanh nổi** cạnh phần tử đang chọn: phông, cỡ chữ, đậm, nghiêng, căn lề, màu chữ, màu nền, xóa; ô **Describe a change** + **Add comment** ghim một ghi chú tại phần tử đó, chỉ hiện trên preview khi bật Edit (gỡ bằng ✕ trên thanh nổi). Ghi chú nằm ở thanh chờ cho đến khi bạn gửi tin nhắn.
- **Thanh chờ "design edits"** phía trên ô chat: ghi chú và chỉnh nhanh, đánh số, kèm thẻ phần tử. Bấm Gửi (có thể để trống ô chat) thì cả danh sách đi vào chat thành một tin nhắn: mô hình được yêu cầu làm các ghi chú; chỉnh nhanh được báo là đã lưu trong code, không làm lại. Gửi xong thanh trống. Khi Edit còn bật, ✕ trên một chỉnh nhanh trả code về như chưa chỉnh; sau khi tắt Edit, ✕ chỉ bỏ dòng đó khỏi tin nhắn.
- **Theme**: màu, spacing, cỡ chữ của cả trang; ghi vào cuối `src/theme.css`, CSS viết tay phía trên được giữ.
- **Layers**: cây phần tử, bấm để chọn.
- **Ctrl hoặc Alt + kéo** (Mac: cả Cmd): đổi thứ tự phần tử giữa các phần tử cùng cấp trong cùng tệp; vạch xanh cho biết chỗ sẽ thả.
- Undo, Redo, Delete, Reset (trả về như lúc bật Edit). Không có nút Save. Undo chỉ trong phiên Edit hiện tại: tắt Edit là chốt. Gửi chat khi đang có thay đổi sẽ tắt Edit trước.

## Cách hoạt động

1. `docker/sandbox/hpt-loc.mjs` gắn `data-hpt-loc="tệp:dòng:cột"` vào phần tử JSX khi build.
2. Proxy preview chèn `src/server/preview/picker.js`; ứng dụng và picker nói chuyện bằng `postMessage`. Mọi tin từ iframe là dữ liệu không tin cậy.
3. `src/server/visual-edit/` chỉ thay đúng đoạn ký tự cần đổi. Máy chủ giữ bản mã lúc bắt đầu sửa và áp cả danh sách thay đổi lên đó ở mỗi lần ghi. Nếu tệp bị đổi từ nơi khác, trả 409 và không ghi gì.

## Giới hạn

- Style bị khóa khi `className` được tính toán, có `{...spread}`, hoặc `style` đã quyết định thuộc tính đó.
- Chữ lấy từ dữ liệu chỉ sửa được khi khớp đúng một chuỗi trong `src/`. Nếu chuỗi đó thực ra dùng để so sánh trong mã (không phải để hiển thị), sửa chữ sẽ đổi cả logic.
- Phần tử trong vòng lặp dùng chung mã: đổi style áp cho tất cả.
- Đổi style áp cho mọi độ rộng và chế độ tối; biến thể `hover:`, `focus:` được giữ.
- Chưa có: chuyển phần tử sang khung chứa khác, thay ảnh, chụp màn hình, Publish.
