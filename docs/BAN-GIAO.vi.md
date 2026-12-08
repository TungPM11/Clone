# Tài liệu bàn giao dự án HPT

Cập nhật: 2026-12-07. Đọc tệp này đầu tiên khi làm tiếp (người mới hoặc phiên Claude mới). Cài đặt máy: [SETUP.vi.md](SETUP.vi.md).

## 1. Dự án là gì

HPT là bản tùy biến của [v0.diy](https://github.com/SujalXplores/v0.diy): trang web tạo giao diện bằng chat, dùng thương hiệu HPT (đỏ Boóc-đô), mô hình AI chạy trên máy và backend riêng.

- Kho mã: <https://github.com/TungPM11/Clone>
- Thư mục trên máy chủ dự án: `D:\AI\HPT Project`
- Công nghệ: Next.js 16, React 19, TypeScript, Drizzle + PostgreSQL 17, Vitest, Biome, Docker, Ollama (mặc định trong mã và tài liệu: `qwen2.5-coder:7b`; máy chủ dự án đang dùng `qwen3:4b` qua `MODEL_NAME`).

**Lưu ý:** phiên bản Next.js này khác kiến thức thông thường. Đọc hướng dẫn trong `node_modules/next/dist/docs/` trước khi viết mã (xem `AGENTS.md`).

## 2. Đã làm xong (đều ở `main`)

| Phần | Nội dung | Tài liệu chi tiết |
|---|---|---|
| Thương hiệu | Logo, tên, màu HPT | |
| Mô hình trên máy và build (PR #1) | Thay API v0 bằng Ollama; build xem trước trong Docker không có mạng; trả lời chạy nền, nối lại được | [local-model-setup.md](local-model-setup.md), `superpowers/specs/2026-12-06-local-model-sandbox-design.md` |
| Trang Plugins (PR #2) | `/plugins`: 1 348 dịch vụ Vercel Connect, 21 Marketplace, 16 MCP, 5 skill; kết nối, biến môi trường, skill theo từng người dùng; bí mật mã hóa AES-256-GCM; skill được đưa vào prompt | [plugins.md](plugins.md), `superpowers/specs/2026-12-06-plugins-platform-design.md`, `superpowers/plans/2026-12-06-plugins-platform-progress.md` |

Tệp tiến độ của trang Plugins được viết trước khi merge; trạng thái merge mới nhất là tệp này.

**Mục Projects giống v0** nằm ở nhánh `feat/projects` (tách từ `feat/visual-edit`; đã push, chưa tạo PR, chưa merge, chưa review độc lập). Thiết kế: [2026-12-07-projects-design.md](superpowers/specs/2026-12-07-projects-design.md).

- Chạy được: thanh bên (Search, Projects, Drafts, cây project), thẻ xem trước khi rê chuột, nút "+" mở "Let's build <tên>", danh sách và trang từng project, tạo/đổi tên project, chuyển chat vào project, "View All". Chat mới trong project nhận **bản sao** code mới nhất của project.
- Nút chưa có chức năng đều ghi "chưa có" hoặc hiện thông báo "Chưa có chức năng". Chủ dự án sẽ mô tả từng nút sau.
- Chưa có xóa project. Khung "Production Deployment" chỉ là bản xem trước của chat mới nhất (chưa có Publish).
- Kéo nhánh về phải chạy `db:migrate` (`0008_smooth_chat.sql`).

**Lớp nối model và Plugins** nằm ở nhánh `feat/model-plugins` (chưa push, chưa review độc lập). Thiết kế: [2026-12-08-model-plugins-design.md](superpowers/specs/2026-12-08-model-plugins-design.md), cách dùng: [plugins.md](plugins.md).

- Chạy được với server và model giả trong test: `MODEL_TOOLS=1` thì model gọi được công cụ **chỉ đọc** của MCP server tự thêm (`Connect custom`). Đây là một phần của dự án 3.
- Chưa thử với MCP server thật. Chưa có: 16 MCP trong danh mục, OAuth, công cụ ghi và nút duyệt.

## 3. Việc còn lại

Quyết định đã chốt của chủ dự án nằm đầy đủ trong [2026-12-07-projects-2-3-4-decisions.md](superpowers/specs/2026-12-07-projects-2-3-4-decisions.md) (tiếng Anh), ý định ban đầu trong [2026-12-06-plugins-roadmap.md](superpowers/specs/2026-12-06-plugins-roadmap.md). **Dự án 2 và 3 chưa có thiết kế được duyệt, chưa viết mã.** Dự án 4: phần Edit đã làm ở nhánh `feat/visual-edit` (chưa tạo PR, chưa merge; CI chỉ chạy khi có PR).

1. **Dự án 2, gợi ý dịch vụ trong chat.** HPT đọc yêu cầu và hiện thẻ gợi ý **trước khi** tạo trang; thẻ lưu theo tin nhắn; hộp thoại Connect nằm trong chat; đăng nhập qua OAuth của chính dịch vụ. Bước sau mới cho trang được tạo gọi dịch vụ trực tiếp từ trình duyệt.
2. **Dự án 3, mô hình gọi công cụ qua MCP.** Lệnh chỉ đọc chạy tự động; lệnh tạo/sửa/xóa phải được duyệt; bật công cụ theo khả năng khai báo của mô hình.
3. **Dự án 4, Publish và Edit trực quan giống v0.** Edit đã làm: [visual-edit.md](visual-edit.md). Còn lại: Publish (chưa làm cả giao diện và nút); trong Edit còn thiếu chuyển phần tử sang khung chứa khác, thay ảnh, chụp màn hình; chưa review độc lập cả nhánh và chưa chạy lại e2e. "Add Domain" để sau. Sau khi lấy nhánh này phải chạy lại `sandbox:image` (`hpt-sandbox:2`).

**Chung cho cả ba:** cần cơ chế đăng ký nhà cung cấp mô hình để thêm hoặc thay mô hình mà không sửa luồng sinh trang.

### Câu hỏi còn mở (hỏi chủ dự án, từng câu một)

- Dự án 2: xác nhận làm OAuth ngay trong dự án 2 (Supabase, Neon trước), hay để sang dự án 3 và dự án 2 chỉ dán khóa. Phiên trước đề xuất làm ngay, chủ dự án **chưa** trả lời.
- Dự án 4: Publish tạo ra gì (HPT tự phục vụ bản build, hay chỉ xuất mã); cách tách trang đã publish khỏi ứng dụng.

## 4. Quy trình làm việc đã thống nhất

1. Brainstorming, viết thiết kế, một subagent đọc thử thiết kế, **chủ dự án duyệt**, rồi mới lập kế hoạch.
2. Làm theo kiểu subagent-driven: mỗi task một subagent, review độc lập, cuối cùng review cả nhánh và sửa một đợt.
3. Trả lời bằng tiếng Việt, giữ danh sách tiến trình đúng thực tế.
4. Không push, tạo PR, merge hay cài phần mềm lớn khi chưa được đồng ý rõ ràng.

## 5. Quy tắc kỹ thuật cần nhớ

- Luôn chạy `npx -y pnpm@10.34.9 ...` (pnpm 12 từ chối file khóa).
- Trước khi tạo PR: `test`, `check`, `tsc --noEmit`, `lint:react`. CI chạy hai việc: `validate` và `unit tests`.
- React Compiler không nhận `try/finally` trong component hoặc hook: dùng `runSettled` trong `src/features/plugins/lib/run-settled.ts`.
- Test sắp xếp theo `created_at`: các dòng chèn liền nhau có thể trùng thời điểm trên CI.
- Quy tắc kiểm tra dùng chung client và server nằm ở `src/lib/plugins/rules.ts`.
- Build thử không đụng thư mục `.next` đang chạy: đặt `NEXT_DIST_DIR`, rồi khôi phục `tsconfig.json`, `next-env.d.ts` nếu bị sửa.
- Kéo code mới về thì chạy `db:migrate`.
- `AGENTS.md` do `next dev` tự tạo và hiện chưa được Git theo dõi.

## 6. Giới hạn và nợ kỹ thuật đã biết

- Mô hình 7B trên GPU 4 GB chậm và ngữ cảnh nhỏ (khoảng 6 000 ký tự mỗi prompt).
- Giới hạn tần suất ghi nằm trong bộ nhớ của một tiến trình; hạn mức số lượng có thể bị vượt vài đơn vị khi ghi đồng thời.
- Kiểm tra địa chỉ nội bộ chỉ dựa trên cú pháp và còn lọt vài dạng IPv6 nhúng IPv4 (6to4, Teredo). **Dự án 3 phải phân giải DNS và kiểm tra lại địa chỉ trước khi gọi URL đã lưu.**
- Triển khai production cần `AUTH_SECRET`, `PREVIEW_ORIGIN` (một tên miền khác cho khung xem trước) và máy có Docker; chưa triển khai production lần nào.

## 7. Chuyển giao không kèm theo

`.env.local`, dữ liệu PostgreSQL, mô hình Ollama đã tải, đăng nhập GitHub, và bộ nhớ/lịch sử chat của Claude. Giữ `AUTH_SECRET` nếu muốn chuyển dữ liệu đã mã hóa.
