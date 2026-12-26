# AI Learning Studio

Phần mềm học tập **Local-First Desktop Application** đa nền tảng (Windows 10/11 64-bit, Ubuntu Linux) được xây dựng theo kiến trúc **Electron + React + TypeScript + Vite + Tailwind CSS + Zustand + Node.js File System**.

Không sử dụng bất kỳ hệ quản trị cơ sở dữ liệu nào (không Firebase, Supabase, MongoDB, MySQL, PostgreSQL, SQLite). Toàn bộ dữ liệu được lưu thành tệp phổ thông (JSON, JSONL, Markdown, WAV/MP3, PDF/DOCX/XLSX, ZIP) trực tiếp trong thư mục `data/`.

## 1. Cấu trúc thư mục dự án

```
├── electron/
│   ├── main.ts                 # Electron Main Process (Portable/Installed, IPC, safeStorage, local-media://)
│   ├── preload.ts              # Context Isolation Bridge (contextBridge)
│   └── electron-env.d.ts       # Khai báo kiểu Electron cho TypeScript
├── server/
│   ├── types.ts                # Toàn bộ kiểu dữ liệu hệ thống
│   ├── storage-service.ts      # File Storage Service (Atomic Write, Write Queue, Index Recovery, ZIP Backup/Restore)
│   ├── ai-adapters.ts          # Adapter thống nhất (Gemini, OpenAI, Anthropic, OpenRouter, DeepSeek, Ollama, LM Studio)
│   ├── doc-processor.ts        # Trích xuất văn bản DOCX (Mammoth), XLSX/CSV (SheetJS), PDF/TXT
│   └── wav-synth.ts            # Tạo file WAV mẫu hợp lệ chạy offline ngay khi khởi chạy lần đầu
├── server.ts                   # Express API server chạy cùng Vite trong chế độ preview/dev
├── src/                        # Giao diện React + TypeScript + Zustand + Tailwind CSS v4
├── scripts/
│   └── test-storage.ts         # Bộ kiểm thử lưu trữ, atomic write, index recovery, backup/restore & Zip Slip
├── electron-builder.yml        # Cấu hình đóng gói Windows NSIS Setup, Portable ZIP, Ubuntu AppImage/DEB
└── tsconfig.electron.json      # Cấu hình biên dịch Electron Main/Preload
```

## 2. Cấu trúc dữ liệu `data/`

Tất cả tài nguyên nội bộ dùng **đường dẫn tương đối POSIX** để người dùng có thể sao chép toàn bộ thư mục ứng dụng sang ổ đĩa D/E, USB hoặc máy tính khác mà không mất liên kết:

- `data/config/` — `settings.json`, `providers.json`, `preferences.json` (khóa mã hóa máy cục bộ không được gói vào backup ZIP)
- `data/listening/books/<Tên sách>/` — `book.json`, `cover.jpg`, thư mục con bài học và file audio offline
- `data/flashcards/decks/<Tên bộ>/` — `deck.json`, `cards.json`, `progress.json`, `images/`, `audio/`
- `data/reading/` — `passages/`, `results/`
- `data/documents/` — `pdf/`, `word/`, `excel/`, `slides/`, `extracted/`, `index.json`
- `data/notes/` — tệp `.md` thuần kèm `index.json`
- `data/chats/` — `index.json` và lịch sử hội thoại `.jsonl` trong `conversations/`
- `data/dictionary/` — `bookmarks.json`, `history.json`
- `data/backups/` — bản sao lưu toàn bộ dữ liệu dạng `.zip` kèm `backup-manifest.json`
- `data/cache/` — bộ nhớ đệm tách biệt (dọn cache không xóa dữ liệu học tập)
- `data/logs/` — nhật ký hoạt động theo ngày

## 3. Chạy phát triển (Development)

```bash
npm install
npm run dev
```

Mở kiểm thử hệ thống lưu trữ, atomic write, backup và restore:

```bash
npm run test:storage
```

## 4. Cài đặt & Đóng gói Desktop (Electron Builder)

Để đóng gói bản cài đặt `.exe`, bản Portable `.zip`, `.AppImage` và `.deb` trên máy cục bộ:

```bash
npm install -D electron electron-builder cross-env
```

Sau đó sử dụng các script:

- **Chạy Electron Dev:** `npm run electron:dev`
- **Build Windows Setup + Portable `.exe` (`AI-Learning-Studio-Setup-x64.exe`, `AI-Learning-Studio-Portable-x64.exe`):** `npm run build:win`
- **Build Windows Portable `.exe` + `.zip`:** `npm run build:portable`
- **Build Ubuntu (`AppImage` & `deb`):** `npm run build:linux`
- **Build tất cả:** `npm run build:all`

### Chế độ Portable vs Cài đặt
- **Portable:** Ứng dụng tự nhận diện `PORTABLE_EXECUTABLE_DIR` hoặc thư mục `data/` nằm cùng cấp với file `.exe`, không ghi vào `app.asar`, không yêu cầu quyền Administrator.
- **Setup:** Cài đặt theo user (`perMachine: false`), giữ nguyên toàn bộ dữ liệu khi gỡ cài đặt (`deleteAppDataOnUninstall: false`). Cho phép đổi thư mục `data/` trong **Settings > Lưu trữ**.

## 5. Bảo mật đã áp dụng

- Bật `contextIsolation: true`, `sandbox: true`, tắt `nodeIntegration: false` trong Electron Renderer.
- Giao tiếp Renderer ↔ Filesystem chỉ qua Electron Preload IPC (`window.electronAPI`) hoặc Express `/api/*` cục bộ.
- Cách ly cửa sổ từ điển Cambridge bên ngoài khỏi hệ thống tệp nội bộ.
- Mọi đường dẫn tệp đều được kiểm tra `path.resolve` + ranh giới `path.sep` để chặn path traversal và Zip Slip.
- Khóa API Gemini được lấy trực tiếp từ biến môi trường máy chủ (`GEMINI_API_KEY`). Trên bản Desktop, các khóa của nhà cung cấp ngoài được mã hóa bằng OS Keychain (`electron.safeStorage`: DPAPI trên Windows, Secret Service trên Ubuntu) hoặc AES-256-GCM trong `data/config/.keys.enc` — không lưu khóa dạng văn bản thuần trong mã nguồn hoặc client state.
