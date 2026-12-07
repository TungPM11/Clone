# Hướng dẫn cài đặt HPT trên máy Windows mới

Tài liệu này dành cho bạn khi có một máy Windows mới và muốn làm tiếp dự án HPT. Làm lần lượt từng bước. Mọi lệnh chạy trong **PowerShell** (mở bằng Start, gõ `PowerShell`).

> **Quan trọng, làm ở máy cũ trước khi chuyển.** Nhánh `feat/plugins-platform` trên GitHub hiện chỉ có công việc đến hết Task 4. Các Task 5 đến 13 mới chỉ nằm trên máy cũ. Ở máy cũ, mở thư mục dự án và đẩy nhánh lên: `git push origin feat/plugins-platform`. Nếu không, máy mới sẽ thiếu phần lớn trang Plugins.
>
> Những thứ **không** tự chuyển sang máy mới: file `.env.local`, dữ liệu trong cơ sở dữ liệu (tài khoản, các cuộc chat), mô hình Ollama đã tải, và bộ nhớ/lịch sử của Claude. Máy mới bắt đầu sạch, bạn tạo lại tài khoản thử.

## 1. Cài các phần mềm cần thiết

Cần: Git, Node.js 22.12 trở lên, Docker Desktop, Ollama, GitHub CLI, ứng dụng Claude và plugin Superpowers. Mỗi lệnh `winget` dưới đây chạy riêng. Sau khi cài xong tất cả, **đóng và mở lại PowerShell** để lệnh mới được nhận.

Git:

```powershell
winget install --id Git.Git --exact
```

Node.js 22 (bản LTS, đáp ứng yêu cầu 22.12 trở lên):

```powershell
winget install --id OpenJS.NodeJS.22 --exact
```

Docker Desktop (chạy PostgreSQL và môi trường build xem trước):

```powershell
winget install --id Docker.DockerDesktop --exact
```

Ollama (chạy mô hình AI trên máy):

```powershell
winget install --id Ollama.Ollama --exact
```

GitHub CLI (đăng nhập GitHub, tạo pull request):

```powershell
winget install --id GitHub.cli --exact
```

Ứng dụng Claude (dùng để làm tiếp công việc cùng Claude):

```powershell
winget install --id Anthropic.Claude --exact
```

Sau khi cài Docker Desktop: khởi động lại máy nếu được yêu cầu, mở Docker Desktop và chờ đến khi nó báo đang chạy (Docker Desktop cần WSL 2; nếu nó đề nghị cài, hãy đồng ý). Kiểm tra:

```powershell
git --version
node --version
docker --version
docker ps
ollama --version
gh --version
```

`node --version` phải từ `v22.12` trở lên. `docker ps` không được báo lỗi (danh sách trống là bình thường).

**Plugin Superpowers cho Claude.** Mở ứng dụng Claude, đăng nhập, rồi cài plugin Superpowers từ danh mục plugin của ứng dụng (mục Plugins/Customize, tìm `superpowers`). Plugin này cung cấp quy trình brainstorming, lập kế hoạch và review mà dự án đã dùng. Giao diện ứng dụng Claude thay đổi theo phiên bản, nên nếu không thấy mục này, hãy hỏi chính Claude: "Cài plugin superpowers giúp tôi".

Đăng nhập GitHub (một lần):

```powershell
gh auth login
```

Làm theo hướng dẫn trên màn hình (chọn GitHub.com, HTTPS, đăng nhập bằng trình duyệt). Khai báo tên và email cho Git nếu máy chưa có:

```powershell
git config --global user.name "Tên của bạn"
git config --global user.email "email-cua-ban@example.com"
```

## 2. Tải mã nguồn và chọn đúng nhánh

Chọn một thư mục làm việc (ví dụ `D:\AI`), rồi:

```powershell
cd D:\AI
git clone https://github.com/TungPM11/Clone.git "HPT Project"
cd "D:\AI\HPT Project"
```

Kho mã có ba nhánh:

| Nhánh | Nội dung |
|---|---|
| `main` | Chỉ là bản gốc đã đổi tên thương hiệu thành HPT. Chưa có mô hình chạy trên máy. |
| `feat/local-model-sandbox` | HPT chạy được với mô hình AI trên máy (Ollama) và môi trường build Docker. Đây là pull request #1 (chưa merge). |
| `feat/plugins-platform` | Mọi thứ của nhánh trên cộng với trang Plugins. **Đầy đủ nhất, dùng nhánh này.** |

Chuyển sang nhánh nên dùng:

```powershell
git switch feat/plugins-platform
git log --oneline -3
```

Dòng đầu của `git log` phải là commit mới nhất của công việc Plugins (nếu bạn đã đẩy từ máy cũ, nó sẽ là commit cuối về tài liệu/ghi chép tiến độ).

## 3. Cài thư viện (dùng pnpm 10)

Dự án khóa phiên bản bằng pnpm 10. pnpm 12 từ chối file khóa (`pnpm-lock.yaml`), nên **luôn** chạy pnpm qua `npx` với đúng phiên bản 10.34.9, không cần cài pnpm toàn cục:

```powershell
npx -y pnpm@10.34.9 install
```

Về sau, mọi lệnh `pnpm ...` trong tài liệu này hiểu là `npx -y pnpm@10.34.9 ...`.

## 4. Cấu hình, cơ sở dữ liệu, môi trường build, mô hình

**4.1. Tạo PostgreSQL trong Docker** (một dòng duy nhất, chạy đúng trong PowerShell; cổng máy là 5433):

```powershell
docker run -d --name hpt-postgres -e POSTGRES_USER=hpt -e POSTGRES_PASSWORD=hpt -e POSTGRES_DB=hpt -p 5433:5432 postgres:17
```

Lệnh trên tự tạo cơ sở dữ liệu `hpt`. Tạo thêm cơ sở dữ liệu `hpt_test` cho các bài kiểm thử:

```powershell
docker exec hpt-postgres createdb -U hpt hpt_test
```

Về sau, nếu container đã tắt (sau khi khởi động lại máy), bật lại bằng `docker start hpt-postgres`.

**4.2. Tạo `.env.local`.** Sao chép file mẫu:

```powershell
Copy-Item .env.example .env.local
```

Sinh khóa bí mật `AUTH_SECRET`:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Mở `.env.local` bằng Notepad (`notepad .env.local`) và điền hai dòng:

```env
POSTGRES_URL=postgres://hpt:hpt@localhost:5433/hpt
AUTH_SECRET=<dán chuỗi vừa sinh ra>
```

Các biến khác trong `.env.example` (`MODEL_BASE_URL`, `MODEL_NAME`, `MODEL_CONTEXT_CHARS`, `SKILLS_CHARS`, ...) đều tùy chọn và đã có giá trị mặc định phù hợp; để nguyên. Không chia sẻ file này và không đưa lên GitHub (nó đã được `.gitignore` chặn).

> Hãy giữ lại `AUTH_SECRET`. Nếu đổi nó về sau, các thông tin đăng nhập dịch vụ đã lưu ở trang Plugins sẽ hiện là `unreadable` (không đọc được) và bạn phải nhập lại.

**4.3. Tạo các bảng dữ liệu:**

```powershell
npx -y pnpm@10.34.9 db:migrate
```

> **Cập nhật một bản cài đặt có sẵn:** mỗi lần kéo (pull) code mới về, chạy lại `npx -y pnpm@10.34.9 db:migrate` (trang Plugins cần các bảng mới). Nếu thiếu bước này, trang Plugins báo lỗi khi tải dữ liệu.

**4.4. Dựng ảnh Docker cho môi trường build** (một lần, cần mạng, vài phút):

```powershell
npx -y pnpm@10.34.9 sandbox:image
```

Kiểm tra ảnh đã có (phải thấy thẻ `1`):

```powershell
docker images hpt-sandbox
```

**4.5. Tải mô hình AI** (khoảng 4,7 GB, tải một lần):

```powershell
ollama pull qwen2.5-coder:7b
```

Kiểm tra Ollama và mô hình:

```powershell
curl.exe http://localhost:11434/v1/models
```

Kết quả phải liệt kê `qwen2.5-coder:7b`. Máy yếu (GPU 4 GB) có thể dùng mô hình nhỏ hơn, nhanh gấp đôi nhưng sai nhiều hơn: `ollama pull qwen2.5-coder:3b`, rồi thêm dòng `MODEL_NAME=qwen2.5-coder:3b` vào `.env.local`.

## 5. Chạy ứng dụng

```powershell
npx -y pnpm@10.34.9 dev
```

1. Chờ dòng báo `Ready`, rồi mở trình duyệt vào <http://localhost:3000>. Dùng `localhost`, đừng dùng `127.0.0.1`: địa chỉ đó dành riêng cho khung xem trước.
2. Bấm đăng ký và tạo một tài khoản thử trên máy (email bất kỳ, mật khẩu của bạn; dữ liệu chỉ nằm trong Docker của máy này).
3. Mở trang Plugins: <http://localhost:3000/plugins> (hoặc mục Plugins trên thanh trên cùng). Bạn sẽ thấy các mục Vercel Connect, Skills, Marketplace, Connectors, MCP, Environment Variables.
4. Quay về trang chủ <http://localhost:3000/>, mô tả một trang web bằng lời và gửi. Lần đầu mô hình nạp mất khoảng 2 phút, sau đó mỗi trang mất vài phút trên máy yếu.

Dừng ứng dụng bằng `Ctrl+C` trong cửa sổ PowerShell đó.

## 6. Chạy kiểm thử

Cần container `hpt-postgres` đang chạy và cơ sở dữ liệu `hpt_test` đã tạo (bước 4.1):

```powershell
npx -y pnpm@10.34.9 test
npx -y pnpm@10.34.9 check
node node_modules/typescript/bin/tsc --noEmit
```

Kết quả mong đợi: tất cả kiểm thử đạt (hiện 747 đạt, 9 bỏ qua), `check` không có lỗi (có vài cảnh báo cũ, bình thường), `tsc` không in gì. Bộ kiểm thử Docker thật (cần ảnh ở bước 4.4) chạy bằng `npx -y pnpm@10.34.9 test:e2e`.

Mỗi lần `git commit`, công cụ Husky tự chạy Biome để định dạng file; nếu nó sửa file, hãy `git add` lại rồi commit lần nữa.

## 7. Xử lý sự cố

**Docker không chạy** (`docker ps` báo lỗi, bước build hoặc kiểm thử cơ sở dữ liệu lỗi). Mở Docker Desktop, chờ đến khi nó báo đang chạy, rồi `docker start hpt-postgres`. Trong lúc Docker tắt, khung chat vẫn dùng được nhưng khung xem trước báo lỗi build.

**Ollama không chạy** (thông báo 503 "The local model isn't running"). Mở Ollama từ Start, hoặc chạy `ollama serve`, rồi kiểm tra lại `curl.exe http://localhost:11434/v1/models`.

**Thiếu mô hình** (503 "The model ... is not available"). Chạy `ollama pull qwen2.5-coder:7b`, hoặc đặt `MODEL_NAME` trong `.env.local` thành một mô hình mà `ollama list` có.

**Tạo trang rất chậm hoặc 503 "did not start answering within 180 s".** Mô hình đang nạp vào bộ nhớ (lần đầu có thể quá 2 phút) hoặc máy chậm. Thử lại, dùng mô hình 3b, hoặc tăng `MODEL_IDLE_TIMEOUT_MS` trong `.env.local`. Bạn có thể rời trang chat: câu trả lời vẫn tiếp tục và trang tự nối lại khi bạn quay về. Chi tiết trong `docs/local-model-setup.md`.

**Đổi `AUTH_SECRET`, các thông tin đăng nhập hiện `unreadable`.** Khóa mã hóa suy ra từ `AUTH_SECRET`, nên khi đổi (hoặc mất) khóa, dữ liệu đã lưu không giải mã được. Đây là hành vi đúng, không phải lỗi: vào Plugins, bấm Manage (hoặc Re-enter credential / Re-enter token) và nhập lại thông tin; với biến môi trường, dòng bị lỗi hiện nhãn `Unreadable, replace it`, bấm Replace và nhập lại giá trị. Đặt lại khóa cũ nếu bạn còn giữ.

**Cổng đang bận** (`Port 3000 is in use`). Tắt chương trình dev khác đang chạy, hoặc xem ai dùng cổng: `netstat -ano | findstr :3000`. Cổng 5433 bận thì có container Postgres khác; xem `docker ps`.

**Thiếu ảnh sandbox** (khung xem trước báo thiếu ảnh hoặc build lỗi ngay lập tức). Chạy `npx -y pnpm@10.34.9 sandbox:image` rồi kiểm tra `docker images hpt-sandbox` có thẻ `1`.

**`pnpm` báo file khóa không hợp lệ.** Bạn đang dùng pnpm 12. Chạy lại bằng `npx -y pnpm@10.34.9 ...` như trong tài liệu.

**Container `hpt-postgres` đã tồn tại** khi chạy lệnh `docker run`. Dùng `docker start hpt-postgres`, không tạo lại.

## 8. Làm tiếp công việc với Claude

Trên máy mới, Claude **không** nhớ cuộc trò chuyện cũ: bộ nhớ và lịch sử chat của Claude không đi theo từ máy này sang máy khác. Nguồn sự thật là các tài liệu nằm trong kho mã, nên cách làm tiếp là để Claude đọc chúng.

1. Mở ứng dụng Claude, tạo một phiên mới và chọn thư mục dự án `D:\AI\HPT Project` (nhánh `feat/plugins-platform`).
2. Gửi câu sau (có thể sao chép nguyên văn):

   > Đọc `docs/superpowers/plans/2026-12-06-plugins-platform-progress.md` và `docs/superpowers/specs/2026-12-06-plugins-roadmap.md`, rồi cho tôi biết công việc đang ở đâu và bước tiếp theo là gì. Trả lời bằng tiếng Việt.

3. File tiến độ ghi trạng thái từng task, các quyết định đã chốt, các lỗi nhỏ còn hoãn và ghi chú môi trường. File lộ trình ghi ý định của bạn cho hai dự án sau.
4. Thứ tự công việc còn lại:
   1. **Dự án 1 (nền tảng Plugins):** review tổng thể cả nhánh `feat/plugins-platform`, xử lý các lỗi nhỏ còn hoãn mà bạn thấy đáng làm, rồi hoàn tất và merge (cả pull request #1 của nhánh `feat/local-model-sandbox`, vì nhánh Plugins xây trên đó).
   2. **Dự án 2 (dịch vụ đã kết nối dùng được trong trang web được tạo, gọi trực tiếp từ trình duyệt):** bắt đầu bằng quy trình brainstorming của Superpowers (nói với Claude: "dùng brainstorming cho dự án 2 theo file lộ trình"), rồi viết thiết kế, được bạn duyệt, rồi lập kế hoạch và làm.
   3. **Dự án 3 (mô hình gọi công cụ qua MCP):** làm sau dự án 2, cũng bằng quy trình brainstorming, thiết kế, kế hoạch.
5. Không bắt đầu viết mã của dự án 2 hoặc 3 trước khi bạn duyệt bản thiết kế.
6. Claude chỉ nên đẩy mã lên GitHub hoặc cài phần mềm lớn khi bạn đồng ý rõ ràng.

Mẹo: cuối mỗi phiên làm việc, yêu cầu Claude cập nhật file tiến độ trong kho mã rồi commit, để phiên sau (hoặc máy khác) đọc được.
