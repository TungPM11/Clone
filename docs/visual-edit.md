# Edit trực quan

Sửa thẳng trên khung xem trước, không cần gõ vào chat. Save ghi vào mã nguồn và build lại; mô hình không tham gia.

## Cài đặt

Cần image sandbox mới (`hpt-sandbox:2`):

```
npx -y pnpm@10.34.9 sandbox:image
```

Bản xem trước build bằng image cũ không có vị trí phần tử, nên phải build lại mới sửa được.

## Cách dùng

Nút **Edit** trên thanh preview (ẩn trên màn hình hẹp dưới 768px).

- **Edit**: nội dung chữ, kiểu chữ, màu, nền, bố cục, viền, hiển thị, bóng của phần tử đang chọn.
- **Thanh nổi** cạnh phần tử đang chọn: phông, cỡ chữ, đậm, nghiêng, căn lề, màu chữ, màu nền, xóa; ô **Describe a change** + **Add comment** chỉ ghi chú: hiện thẻ đánh số phía trên ô chat và số tương ứng trên preview, chưa gửi gì.
- **Khi bấm gửi chat:** các chỉnh nhanh (dòng "N design edit") được Save trước, rồi nội dung gõ và các ghi chú (kèm tệp, dòng, phần tử) mới gửi cho mô hình. Chỉ có chỉnh nhanh thì chỉ Save.
- **Theme**: màu, spacing, cỡ chữ của cả trang; ghi vào cuối `src/theme.css`, CSS viết tay phía trên được giữ.
- **Layers**: cây phần tử, bấm để chọn.
- **Ctrl hoặc Alt + kéo** (Mac: cả Cmd): đổi thứ tự phần tử giữa các phần tử cùng cấp trong cùng tệp; vạch xanh cho biết chỗ sẽ thả.
- Undo, Redo, Delete, Reset, Save. Thay đổi chưa lưu và ghi chú được giữ khi tải lại tab.

## Cách hoạt động

1. `docker/sandbox/hpt-loc.mjs` gắn `data-hpt-loc="tệp:dòng:cột"` vào phần tử JSX khi build.
2. Proxy preview chèn `src/server/preview/picker.js`; ứng dụng và picker nói chuyện bằng `postMessage`. Mọi tin từ iframe là dữ liệu không tin cậy.
3. `src/server/visual-edit/` chỉ thay đúng đoạn ký tự cần đổi. Nếu tệp đã đổi từ sau bản build, máy chủ trả 409 và không ghi gì.

## Giới hạn

- Style bị khóa khi `className` được tính toán, có `{...spread}`, hoặc `style` đã quyết định thuộc tính đó.
- Chữ lấy từ dữ liệu chỉ sửa được khi khớp đúng một chuỗi trong `src/`. Nếu chuỗi đó thực ra dùng để so sánh trong mã (không phải để hiển thị), sửa chữ sẽ đổi cả logic.
- Phần tử trong vòng lặp dùng chung mã: đổi style áp cho tất cả.
- Đổi style áp cho mọi độ rộng và chế độ tối; biến thể `hover:`, `focus:` được giữ.
- Chưa có: chuyển phần tử sang khung chứa khác, thay ảnh, chụp màn hình, Publish.
