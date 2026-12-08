# Thiết kế: lớp nối giữa model và Plugins (bản tối thiểu)

Ngày 2026-12-08. Trạng thái: **đã duyệt và đã viết mã** ở nhánh `feat/model-plugins` (chưa push, chưa thử với MCP server thật).

## Ý định

Model sẽ được thay trong tương lai. Cần một lớp nối cố định giữa model và Plugins để khi đổi model chỉ sửa cấu hình, các chức năng vẫn dùng được. Đây là bước đầu của Dự án 3 trong [2026-12-07-projects-2-3-4-decisions.md](2026-12-07-projects-2-3-4-decisions.md).

## Cách làm đã chọn

| Hướng | Được | Đổi lại |
|---|---|---|
| A. Chỉ ghi tên dịch vụ vào prompt | Rất nhỏ, model nào cũng dùng | Không gọi được gì |
| **B. Lớp nối + gọi công cụ MCP (đã chọn)** | Đổi model vẫn chạy, gọi được dịch vụ thật | Nhiều việc hơn, phải kỹ về bảo mật |
| C. Chuyển sang thư viện `ai` và gói MCP | Ít tự viết vòng gọi công cụ | Viết lại phần đang chạy, thêm thư viện |

## Phạm vi

**Làm**

1. **Khả năng của model** lấy từ `.env.local`: thêm `MODEL_TOOLS` (`1` là model gọi được công cụ, mặc định `0`). Ngữ cảnh vẫn là `MODEL_CONTEXT_CHARS`.
2. **Một cổng plugin**: nhận người dùng, trả về danh sách công cụ và hàm chạy một công cụ. Phần sinh trang chỉ biết cổng này. Nguồn plugin mới sau này cắm vào đây.
3. **Một cổng model**: nhận các lượt chat và danh sách công cụ, chỉ trả ra chữ. Vòng "model xin gọi công cụ, HPT chạy, gửi kết quả lại" nằm bên trong, nên luồng lưu tin nhắn và tệp gần như giữ nguyên.
4. **Công cụ MCP**: dùng các máy chủ MCP tự thêm (`Connect custom`), giao thức Streamable HTTP, kèm header bí mật đã lưu.
5. **Trong chat**: mỗi lần gọi công cụ hiện một dòng (tên công cụ, thành công hay lỗi).
6. **Model không có `tools`** (`MODEL_TOOLS=0`): chỉ ghi tên các máy chủ đã nối vào prompt, kèm câu rằng model không gọi được chúng.

**Chưa làm**

- 16 mục MCP có sẵn trong danh mục: dữ liệu không có địa chỉ máy chủ, nên chưa gọi được.
- Đăng nhập OAuth, giao thức SSE cũ, Vercel Connect, Marketplace.
- Nút duyệt lệnh ghi, giao diện đăng ký nhiều model.

## Quy tắc bắt buộc

- **Chỉ chạy công cụ máy chủ khai là chỉ đọc** (`readOnlyHint: true`). Công cụ khác không được đưa cho model. Lời khai này do máy chủ tự đưa ra, nên chỉ nối máy chủ tin được.
- **Chặn gọi vào mạng nội bộ**: phân giải tên miền, kiểm tra mọi địa chỉ ngay tại lúc kết nối, bổ sung các dải còn lọt (6to4, Teredo, `::ffff:0:0:0/96`), không đi theo chuyển hướng.
- Chỉ dùng kết nối của chủ chat. Bí mật không vào prompt, log, tin nhắn lỗi hay trình duyệt. Bí mật không giải mã được thì bỏ qua máy chủ đó và báo trong chat.
- Kết quả công cụ là dữ liệu không tin cậy, không phải chỉ dẫn.
- Giới hạn: tối đa 8 công cụ, 3 vòng gọi mỗi lượt, 20 giây mỗi lần gọi, kết quả cắt còn 2 000 ký tự và tính vào ngân sách prompt.
- Máy chủ MCP lỗi không được làm hỏng câu trả lời.
- Nút Stop hủy cả lệnh gọi đang chạy.

## Việc người làm tự quyết

- Tự viết phần MCP tối thiểu (`initialize`, `tools/list`, `tools/call`), không thêm thư viện.
- Chỉ dùng một model cấu hình qua env; bảng đăng ký nhiều model (quyết định cũ) làm sau, sau đúng hai cổng ở trên.
- Tên tệp, kiểu dữ liệu, cách hiển thị dòng gọi công cụ.

## Kiểm tra

- Test với máy chủ MCP giả và model giả: gọi được công cụ đọc, không thấy công cụ ghi, chặn địa chỉ nội bộ, hết giờ, Stop, `MODEL_TOOLS=0` giữ nguyên hành vi cũ.
- Thử thật với `qwen3:4b` cần một máy chủ MCP công khai (https) do chủ dự án chọn.

## Rủi ro

- `qwen3:4b` chạy CPU mất 3 đến 5 phút một lượt; gọi công cụ cần ít nhất hai lượt.
- Cửa sổ 4 096 token: công cụ và kết quả làm giảm chỗ cho mã và lịch sử.
- Model nhỏ có thể gọi sai công cụ hoặc bỏ qua công cụ.
