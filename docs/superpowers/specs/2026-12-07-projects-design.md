# Thiết kế: mục Projects giống v0

Ngày 2026-12-07. Trạng thái: **đã duyệt và đã làm** (nhánh `feat/projects`).

## Ý định

HPT có "project" như v0: gom các chat làm cùng một website, xem nhanh trang đang làm, mở chat mới tiếp nối từ mã đó. Chủ dự án muốn **đủ các nút như v0 trước**; nút nào chưa có chức năng sẽ được mô tả sau.

## Mục tiêu và ngoài phạm vi

- Mục tiêu: thanh bên, thẻ xem nhanh, trang danh sách, trang chi tiết, màn hình chat mới trong project, đủ nút và menu.
- Ngoài phạm vi: Publish, tên miền, Git, team, template, thanh toán (nút "$5" của v0 không làm).
- Thất bại nếu: nút giả trông như đã chạy; chat cũ hoặc mã cũ bị mất; chat mới trong project đè lên mã của chat khác.

## Các cách đã cân nhắc

| Cách | Được | Mất |
|---|---|---|
| **A. Mỗi chat một bản mã riêng, chép từ project (đã chọn)** | Gần v0 (mỗi chat một nhánh), không đè nhau | Chưa gộp thay đổi giữa các chat |
| B. Cả project chung một bộ mã | Thấy thay đổi ngay | Làm lại lưu file và build, dễ đè nhau |
| C. Project chỉ là thư mục | Nhanh nhất | Chat mới bắt đầu từ trang trắng |

## Dữ liệu

- Bảng mới `hpt_projects` (`id`, `user_id`, `name` 1–80 ký tự, `created_at`, `updated_at`).
- `hpt_chats.project_id` cho phép trống; xóa project thì chat về Drafts, không bị xóa.
- Chat mới trong project: chép toàn bộ `hpt_files` từ chat **cập nhật gần nhất có file** trong project, trước khi mô hình chạy. Project trống thì bắt đầu như thường.
- Mọi truy cập project kiểm tra đúng chủ sở hữu.

## Giao diện

### Thanh bên (từ 768px; hẹp hơn thì mở bằng nút)
New Chat (kèm menu: Blank Chat, Start from Git*, Start from Template*), Search, Projects, Chats, Plugins, Design Systems*, Templates*, **Drafts** (chat chưa thuộc project), **Projects** (cây project → chat), tài khoản ở dưới. Thanh bên thay cho các liên kết trên thanh đầu trang; thu gọn được.

- Tiêu đề Drafts, Projects: bấm để thu gọn. Nút lọc: Recent projects, All my projects, All team projects*.
- Rê chuột vào project: mũi tên thu gọn, nút **+** (chat mới trong project), thẻ xem nhanh (bản xem trước thu nhỏ, tên, thời gian, số chat).
- Chuột phải project: Open in New Tab, Copy Link, Project Settings*, Rename Project, View on Vercel*, Env Variables*.
- Chuột phải chat: Open in New Tab, Rename, Add to Favorites*, Copy Link, Invite*, Chat visibility*, Move to project, Delete, Archive*.

### Search
Hộp thoại một ô tìm: chat và project theo tên, cùng New Chat, New Project.

### Trang `/projects`
Ô tìm, nút lọc, nút **+** (New project, Start from Git*, Start from template*). Mỗi dòng: tên, "Chưa publish", trạng thái build, menu (Rename, Settings*, View on Vercel*, Env Variables*, View All Chats).

### Trang `/projects/[projectId]`
Đường dẫn "Projects › tên", ngôi sao*, menu **…** (Settings*, Rename, Visit Production*, View on Vercel*, Env Variables*, Transfer*), **Clone***, **New Chat**. Khung "Production Deployment": bản xem trước của chat mới nhất (chỉ xem, không bấm được), trạng thái Ready/Building/Failed/Chưa có, dòng tên miền ghi "Chưa publish", người sửa và thời gian. Recent Chats (menu như chuột phải) và View All.

### Chat mới trong project (`/?project=<id>`)
"Let's build **tên** ⌄", ô nhập, menu **+** (Upload from device; Import from*, Generate Images*, Plugins*, Design Systems*, Instructions*, Auto Permissions*), mô hình, ô chọn project (tìm, New draft, danh sách, Create new project), nhãn nhánh `main`*.

### Chat đã có
Giữ màn hình chat, preview, code, Edit hiện tại; thêm thanh bên. Menu tên chat: Rename, Add to Favorites*, Copy Link, Invite*, Visibility*, Duplicate*, Download ZIP*, Settings*, Transfer*, Delete, Archive*.

**Dấu \*:** nút chưa có chức năng. Bấm vào hiện thông báo "Chưa có chức năng", không làm gì khác.

## Tạo project

Từ trang `/projects` (+ New project), từ Search, hoặc "Create new project" trong ô chọn project. Chỉ cần tên. Chat cũ đưa vào bằng "Move to project" (mục HPT thêm, v0 không có trong menu đã xem).

## Chia bước

1. Bảng, truy vấn, API project; chép mã khi tạo chat.
2. Thanh bên, thẻ xem nhanh, menu.
3. Trang danh sách và trang chi tiết.
4. Màn hình chat mới trong project, Search.

## Người làm tự quyết

Component, tên tệp, cách thu nhỏ bản xem trước, cách làm mới danh sách. Dùng lại `ChatActionsMenu`, hộp thoại đổi tên, `components/ui`.

## Chưa xem trên v0

Project Settings, Env Variables, Clone, Archive, các menu con. Chủ dự án sẽ mô tả sau.
