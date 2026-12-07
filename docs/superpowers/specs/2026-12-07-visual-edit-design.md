# Thiết kế: Edit trực quan và giao diện Publish (dự án 4)

Ngày: 2026-12-07. Trạng thái: **chủ dự án đã duyệt ngày 2026-12-07. Giai đoạn 2 (mục 6, ghi chú gửi AI) được HOÃN đến khi đổi sang mô hình mạnh hơn**: không lập kế hoạch, không làm ô "Describe a change" trong đợt này.
Bối cảnh: [2026-12-07-projects-2-3-4-decisions.md](2026-12-07-projects-2-3-4-decisions.md), ảnh v0 trong `assets/v0-publish-edit/`.
Ghi chú "(tự quyết)" là lựa chọn của người thiết kế, chủ dự án có thể đổi khi duyệt.

## Bổ sung sau khi duyệt (2026-12-07, chủ dự án: "làm đúng các chức năng như v0")

Mục này **thắng** các mục bên dưới khi mâu thuẫn.

1. **Bỏ giao diện Publish** (mục 7): trang đang ở giai đoạn chỉnh sửa, chưa có chức năng publish.
2. **Thêm tab Theme** như v0: liệt kê màu, spacing, cỡ chữ dùng chung của trang; đổi thì áp cho cả trang. HPT lấy các biến theme của Tailwind v4 mà trang đang dùng (`--color-*`, `--spacing`, `--text-*`, `--tracking-*`), xem thử bằng cách đặt biến trên `:root`, Save thì ghi `src/theme.css` được mẫu build nạp sau Tailwind (tự quyết).
3. **Sửa được chữ lấy từ dữ liệu** như v0: nếu chữ đang hiển thị khớp **đúng một** chuỗi cố định trong mã dưới `src/` thì cho sửa chuỗi đó; không khớp hoặc khớp nhiều chỗ thì khóa.
4. Giai đoạn 2 ("Describe a change") vẫn hoãn.

## 1. Mục đích

Người dùng sửa trang đã tạo bằng cách bấm thẳng vào nó, giống Edit của v0, thay vì mô tả mọi thứ trong chat. Mô hình trên máy nhỏ (`qwen3:4b`), nên phần chỉnh bằng bảng phải chạy được **không cần AI**.

## 2. Phạm vi

Chủ dự án đã chốt: làm Edit trước; sửa trực tiếp trước, ghi chú gửi AI sau; Publish chỉ có giao diện.

**Làm:**
1. Chế độ Edit: chọn phần tử trên bản xem trước.
2. Tab Edit và tab Layers.
3. Xem thử ngay, bấm Lưu mới ghi vào mã; hoàn tác, làm lại, đặt lại.
4. "Describe a change": gom nhiều ghi chú, gửi AI một lượt.
5. Giao diện Publish.

**Không làm (để sau):** tab Theme, kéo di chuyển phần tử, thay ảnh, chụp và vẽ chú thích, Publish thật, Add Domain, mục Projects trên thanh bên.

**Coi là thất bại** (dù tính năng "chạy"): lưu sửa nhầm phần tử hoặc làm hỏng mã; mất thay đổi chưa lưu mà không báo; mã do AI sinh ra điều khiển được ứng dụng HPT.

**Ràng buộc:** bản xem trước ở origin riêng với CSP chặn mạng (giữ nguyên); mã trong `hpt_files` là nguồn sự thật duy nhất; trang được tạo dùng React + Tailwind v4; đọc hướng dẫn Next trong `node_modules/next/dist/docs/` trước khi viết; pnpm 10.34.9.

## 3. Các cách đã cân nhắc

| Cách | Được | Mất |
|---|---|---|
| **1. Gắn vị trí mã vào phần tử lúc build (chọn)** | Chính xác; mã là bản gốc duy nhất | Dựng lại ảnh Docker, cần trình đọc mã |
| 2. Lớp CSS đè | Làm nhanh | Dễ mất hoặc dính nhầm khi AI viết lại; mã không phản ánh |
| 3. Dò theo chữ hiển thị | Không đổi phần build | Nhầm khi chữ lặp; không dùng được cho khung trống |

Chủ dự án duyệt phạm vi theo cách 1.

## 4. Người dùng thấy gì

```text
[Preview | Code]                                          [ Publish ]
[desktop tablet phone]                    [reload] [mở tab] [Edit]
+---------------------------------------+---------------------------+
|  bản xem trước                        |  [Edit]  [Layers]         |
|   [h1 x]                              |  Content   [..........]   |
|   +-----------------+                 |  Typography ...           |
|   | Tiêu đề         |                 |  Color, Background ...    |
|   +-----------------+                 |  Layout, Border ...       |
|   [Describe a change....] [Add]       |  [↶][↷][xóa][đặt lại][Lưu]|
+---------------------------------------+---------------------------+
```

- Nút **Edit** nằm trên thanh công cụ xem trước, tooltip "Annotate and Design". Tắt khi chưa có bản build, đang sinh câu trả lời, đang build, build lỗi, hoặc màn hình hẹp (dưới `md`) (tự quyết).
- Rê chuột: viền xanh. Bấm: chọn, hiện nhãn thẻ có dấu ×. Khi bật Edit, bấm không kích hoạt link, nút hay form của trang. `Esc` bỏ chọn.
- Bảng bên phải là thành phần của ứng dụng HPT, không nằm trong iframe (tự quyết: an toàn hơn và dùng lại component có sẵn).
- Nhãn trên giao diện dùng tiếng Anh như phần còn lại của HPT (tự quyết).

**Tab Edit**

| Nhóm | Mục |
|---|---|
| Content | chữ của phần tử |
| Typography | font (3 bộ hệ thống: sans, serif, mono, vì bản xem trước không tải được font ngoài), cỡ, độ đậm, thường/nghiêng, giãn dòng, giãn chữ, căn lề, hoa thường, gạch |
| Color / Background | màu chữ, màu nền |
| Layout | display, rộng, cao, margin và padding 4 phía |
| Border / Appearance | màu, kiểu, độ dày viền; độ mờ; bo góc |
| Shadow | none, sm, md, lg, xl |

Ô hiển thị giá trị đang áp dụng (computed style). Nút **xóa** bỏ phần tử đang chọn khỏi mã (tự quyết đưa vào, v0 có nút này); không xóa được phần tử gốc của một component, hoặc phần tử mà xóa sẽ làm sai cú pháp.

**Tab Layers:** cây phần tử của trang theo tên thẻ; bấm để chọn, hai chiều với bản xem trước. Không kéo thả, không ẩn/hiện. Khác v0: v0 hiện cả tên component; bản đầu chỉ hiện tên thẻ (tự quyết).

## 5. Cách hoạt động

### 5.1 Đánh dấu vị trí lúc build
Mẫu sandbox (`docker/sandbox/`) thêm một plugin Vite gắn `data-hpt-loc="<đường dẫn>:<dòng>:<cột>"` lên mọi thẻ HTML viết trong JSX dưới `src/`. Mã lưu trong DB và bản tải xuống không có thuộc tính này. Phần tử do thư viện vẽ (ví dụ icon `lucide-react`) không có nhãn: bấm vào thì chọn phần tử cha gần nhất có nhãn. Phải chạy lại `sandbox:image`; ảnh đổi thẻ phiên bản và cập nhật SETUP.

### 5.2 Script chọn phần tử
`src/server/preview/proxy-preview.ts` chèn một thẻ script của HPT vào HTML, phục vụ từ chính origin xem trước (CSP `script-src 'self'` cho phép). Script nằm im cho đến khi ứng dụng bật Edit qua `postMessage`. Nó báo: phần tử được chọn (loc, thẻ, chữ, computed style, hình chữ nhật, số phần tử cùng loc), cây Layers; và nhận lệnh: chọn, xem thử kiểu/chữ/xóa, đặt lại.

Hai bên kiểm tra `origin` và `source`. Mã do AI sinh chạy cùng origin với script nên **mọi tin nhắn từ iframe là dữ liệu không tin cậy**: kiểm tra schema, chỉ hiển thị dạng chữ, không bao giờ tự lưu; lưu chỉ xảy ra khi người dùng bấm Save.

### 5.3 Lưu
Thay đổi chờ lưu nằm trong ứng dụng; bản xem trước áp tạm bằng inline style. Bấm **Save** gửi danh sách thay đổi `{loc, thuộc tính, giá trị}` cùng hash của từng file tại thời điểm build đến một API mới của chat. Hiện build chưa ghi lại hash nào: hàng đợi build phải ghi hash các file đã dùng, và HTML đang tải trong iframe phải gắn đúng với lần build đó (ví dụ proxy chèn mã build), để bước kiểm tra không so nhầm với bản build khác. Máy chủ:

1. Kiểm tra quyền sở hữu, giữ generation slot như `PATCH .../files`.
2. Nếu có file đã khác bản được build: trả 409, không ghi gì cả lô. Ứng dụng giữ danh sách thay đổi, nói rõ file nào đã đổi, và để người dùng chọn tải lại bản xem trước (bỏ thay đổi của file đó, giữ phần còn lại) hoặc hủy (tự quyết).
3. Kiểm tra mỗi giá trị theo danh sách cho phép của từng thuộc tính; client không bao giờ gửi chuỗi class thô.
4. Sửa mã bằng trình phân tích cú pháp (`@babel/parser` thêm thành dependency trực tiếp, hoặc tương đương), chỉ đổi đúng đoạn cần đổi.
5. Kiểm tra file kết quả vẫn phân tích được và đúng luật `project-files.ts`; một thay đổi lỗi thì không lưu thay đổi nào.
6. Ghi qua `replaceFiles`, gọi `requestBuild`.

**Quy tắc đổi class:** thay các class Tailwind cùng nhóm thuộc tính bằng class mới (dùng giá trị tùy ý, ví dụ `text-[17px]`, khi không có mức sẵn). Thay đổi áp cho mọi độ rộng: bỏ biến thể cùng nhóm theo màn hình (`md:`, `lg:`) và `dark:`; giữ biến thể trạng thái (`hover:`, `focus:`). Khi chỉ sửa một phía (margin, padding, viền), tách class gộp thành từng phía để ba phía còn lại giữ nguyên, kể cả theo màn hình: `p-4 md:p-8` sửa padding trên thì bỏ phần "trên" ở mọi độ rộng và giữ 4 và 8 cho ba phía kia (tự quyết).

**Khi không sửa trực tiếp được** thì khóa mục đó và gợi ý dùng ghi chú:
- Content: chỉ mở khi con của thẻ là chữ thuần trong JSX. Chữ từ biến, dữ liệu, hoặc trộn với thẻ khác thì khóa.
- Kiểu: khóa khi `className` không phải chuỗi cố định (template, `clsx`, biến) hoặc phần tử có `{...props}` có thể ghi đè. Thuộc tính nào đang được đặt trong `style={...}` thì khóa mục đó, vì style trong mã thắng class (`style` không phải đối tượng cố định thì khóa mọi mục kiểu). Thẻ chưa có `className` thì thêm mới.
- Một loc ứng với nhiều phần tử (vòng lặp, component dùng lại): vẫn sửa được, bảng ghi rõ "applies to N elements" và xem thử đổi cả N.

**Hoàn tác, làm lại, đặt lại** chỉ trên thay đổi chưa lưu. Sau khi Save không có hoàn tác (tự quyết). Thay đổi chưa lưu được giữ trong `sessionStorage` theo chat và khôi phục khi quay lại (kể cả sau khi bấm Back của trình duyệt), áp lại theo đúng quy tắc hash ở trên. Tắt Edit hoặc đóng, tải lại tab khi còn thay đổi: hỏi xác nhận. Trong lúc còn thay đổi chưa lưu: không gửi được tin nhắn chat, không lưu được ở tab Code, và khung xem trước không tự tải lại. Sửa từ tab trình duyệt khác được chặn bằng bước kiểm tra 409 (tự quyết).

## 6. Ghi chú gửi AI (giai đoạn 2)

- Ô "Describe a change" cạnh phần tử đang chọn; **Add comment** gắn số lên phần tử. Danh sách ghi chú xem, sửa, xóa được; tối đa 10 (tự quyết); chỉ giữ trong phiên Edit.
- **Send** ghép thành một tin nhắn chat thường, mỗi mục gồm file, dòng, thẻ, chữ rút gọn và yêu cầu. Dùng luồng sinh hiện có (stream, Stop, giới hạn `maxMessageChars`). Chỉ gửi được khi không còn thay đổi chưa lưu. Gửi xong thì tắt Edit.
- Ngữ cảnh hiện bỏ file lớn nhất khi vượt ngân sách, trong khi mô hình phải viết lại cả file. Vì vậy **file có ghi chú phải được đưa vào prompt trước**; nếu vẫn không vừa thì không gửi và báo người dùng, không để mô hình viết lại file mà nó không thấy. API gửi tin nhắn hiện chỉ nhận `message`, nên cần thêm trường liệt kê file có ghi chú, và việc kiểm tra "có vừa không" chạy ở máy chủ.
- **Giới hạn đã biết:** ngân sách mặc định là 6 000 ký tự cho cả yêu cầu lẫn file, và câu trả lời chỉ đủ chỗ viết lại file vài KB. Một `App.tsx` thông thường có thể bị từ chối, hoặc bị mô hình viết tắt rồi ghi đè.

## 7. Giao diện Publish

Chỉ giao diện, không gọi API, không lưu gì; hai route `deploy` và `project` giữ nguyên.

1. Nút **Publish** ở góc phải thanh Preview/Code.
2. Popover "Create project": ô Project name điền sẵn từ tên chat, nút Continue.
3. Popover "Publish": Visibility (Public mặc định, Password Protected; hai mục theo team bị mờ), Domains (tên miền mẫu từ tên dự án, ghi rõ là minh họa; nút Edit đổi tên; Add Domain bị mờ), nút Publish.
4. Bấm Publish: thông báo "Publishing isn't available yet". Không giả vờ đã publish.

## 8. Thứ tự giao và kiểm thử

Giai đoạn 1: đánh dấu build, chọn phần tử, tab Edit, Layers, Save. Giai đoạn 2: ghi chú gửi AI. Giai đoạn 3: giao diện Publish (độc lập). Mỗi giai đoạn dùng được riêng.

Kiểm thử bắt buộc: bộ sửa mã (đổi class, thêm class, đổi chữ, xóa, trường hợp bị khóa, vị trí cũ); kiểm tra giá trị (chặn chèn class hoặc mã); API (quyền, 409, không lưu một phần); plugin đánh dấu và proxy chèn script (CSP không đổi); một lượt bấm thật trên trình duyệt: chọn, đổi cỡ chữ, Save, thấy bản build mới.

## 9. Để người xây tự quyết

Tên và dạng thông điệp `postMessage`, tên API, cách chia component, thư viện phân tích mã, bảng ánh xạ giá trị sang class, kiểu ô chọn màu.
