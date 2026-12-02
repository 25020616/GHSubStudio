# GHSub Studio

> **Desktop AI Video Localization Studio for Windows** — Tự động nhận diện & xóa phụ đề in cứng (Hardsub), tự quét xóa Watermark & thay bằng logo **`ZuuSub`**, dịch ngữ cảnh chuẩn xưng hô sang **Tiếng Việt / Tiếng Anh**, và **Lồng tiếng / Clone giọng nhân vật gốc** bằng GPU RTX hoặc Cloud API.

🌐 **Website chính thức:** [https://ghsubstudio.giahuydevtrai.online](https://ghsubstudio.giahuydevtrai.online)  
👤 **Tác giả:** Nguyễn Gia Huy ([giahuydevtrai.online](https://giahuydevtrai.online))  
📦 **Mã nguồn:** [github.com/25020616/GHSubStudio](https://github.com/25020616/GHSubStudio)

![GHSub Studio Workspace Preview](./assets/ghsub-studio-preview.png)

---

## ✨ Tính năng nổi bật

### 1. Nhận diện & Dịch ngữ cảnh thông minh (3 Chế độ AI — 0 bắt buộc trả phí)
- **Mode 1 — Offline 100% (Miễn phí, không cần API Key):** Chạy hoàn toàn trên máy tính của bạn bằng `faster-whisper` (nghe thoại) + `RapidOCR` (đọc chữ hardsub) + `Ollama Local LLM` (dịch ngữ cảnh, tự dự phòng sang bộ dịch miễn phí nếu chưa cài Ollama).
- **Mode 2 — Groq API Free (Không cần thẻ, siêu tốc & tiết kiệm token):** Dùng `RapidOCR` Offline (0 quota) + `Groq Whisper Large v3` + xoay vòng thông minh `qwen/qwen3.8-27b` ↔ `openai/gpt-oss-120b` ↔ `openai/gpt-oss-20b` để tránh bị chờ giới hạn token/phút.
- **Mode 3 — Google Gemini 3.8 / 3.x (Đa phương thức hình + tiếng):** Tự động xoay vòng qua chuỗi **9 model Gemini 3.x** (`gemini-3.8-flash` → `3.7-flash` → `3.5-flash-lite` → `3-flash-preview` → `3.1-flash-lite-preview` → `3.6-flash` → `3.5-flash` → `3.1-flash-lite` → `flash-lite-latest`) khi gặp quá tải `503/429`, kèm chế độ **Hybrid Rescue** tự tách thoại cục bộ + dịch nhẹ nếu server Video quá tải.
- **Biên dịch Ý sang Ý & Giữ tên riêng:** Dịch tự nhiên theo 6 văn phong (*Đời thường, Phim ảnh/Drama, Cổ trang/Kiếm hiệp, Review/Vlog/Douyin, Anime, Bản tin VTV*), hỗ trợ đầu ra **Tiếng Việt** hoặc **Tiếng Anh**, giữ nguyên tên riêng quốc tế (VD: `Jensen Huang`, `NVIDIA`, `TSMC`, `Elon Musk`...) và tự cân bằng số âm tiết để khớp nhịp nói.

### 2. Xóa Hardsub & Tự động xóa Watermark → Thay bằng `ZuuSub`
- **Xóa Hardsub (Phụ đề in cứng):**
  - *Chế độ Nhanh (vài giây):* Delogo nội suy nền, Gaussian Blur mịn, hoặc dải nền tối kiểu Douyin/TikTok.
  - *Chế độ Đẹp (AI Inpainting):* **LaMa AI** (chạy GPU DirectML) hoặc **OpenCV Telea** tách nét chữ và tái tạo nền phía sau sạch sẽ.
- **Tự quét Watermark (Auto Detect) & Gắn `ZuuSub`:**
  - Tự động quét 4 góc video bằng 2 tín hiệu Offline (độ tĩnh cạnh theo thời gian + RapidOCR lặp chữ cố định), loại trừ hoàn toàn vùng phụ đề dưới để không nhận nhầm hardsub.
  - Kéo thả khung tím ngay trên video để tinh chỉnh vùng xóa.
  - Gắn watermark thay thế sắc nét (mặc định **`ZuuSub`**, tùy chỉnh chữ, kích thước, độ rõ, 3 phong cách *Glass Pill / Chữ trắng bóng đổ / Chữ mờ tinh tế*, tự đè đúng vị trí watermark vừa xóa) kèm **xem trước Live 1:1**.
  - Hỗ trợ xuất riêng **chỉ xóa/thay Watermark** mà không cần tạo phụ đề.

### 3. Lồng tiếng AI & Clone giọng xuyên ngôn ngữ (Tiếng Việt / Tiếng Anh)
- **20 Giọng Neural có sẵn (Miễn phí):** 10 giọng Tiếng Việt (Nam/Nữ: MC, Review, Kể chuyện, Anime...) + 10 giọng Tiếng Anh chuẩn Mỹ (US Neural), kèm cơ chế dự phòng tự động khi Edge TTS gián đoạn.
- **Clone Local trên GPU NVIDIA RTX (Miễn phí vĩnh viễn — Seed-VC):** Tự trích 6–12 giây giọng nói sạch nhất của nhân vật gốc trong video → giữ nguyên chất giọng, màu giọng & độ trầm bổng khi nói Tiếng Việt / Tiếng Anh chuẩn phát âm 100%.
- **Clone API giữ nguyên Accent ngoại quốc (Fish Audio / ElevenLabs):** Giữ cả chất giọng lẫn âm hưởng accent gốc (VD: giọng người Trung nói Tiếng Việt hoặc Tiếng Anh tự nhiên).
- **Auto Sync khớp nhịp thông minh:** Tự mượn khoảng lặng & căn tốc độ giọng đọc tự nhiên, tránh tua nhanh khó nghe.

### 4. Engine xuất video chống đơ khung hình (VFR-Safe)
- Tự chuẩn hóa video FPS biến thiên (VFR — phổ biến trên Bilibili, Douyin, YouTube) sang chuẩn CFR đều đặn, đọc pipe nguyên khung hình (`read_exact`), đồng bộ PTS hình & tiếng — đảm bảo video dài chạy mượt từ `0:00` đến giây cuối cùng không bị đứng hình giữa chừng.

---

## 💻 Yêu cầu hệ thống

| Thành phần | Tối thiểu | Khuyên dùng |
|---|---|---|
| Hệ điều hành | Windows 10 / 11 (64-bit) | Windows 11 x64 |
| Node.js | v20 trở lên | v22 LTS trở lên |
| Python | 3.10 – 3.14 (64-bit) | Python 3.11 / 3.14 |
| RAM | 8 GB | 16 GB trở lên |
| GPU | Không bắt buộc (chạy CPU vẫn mượt) | GPU hỗ trợ DirectML (LaMa AI) hoặc NVIDIA RTX CUDA 12.x (Clone giọng Seed-VC) |

---

## 🚀 Hướng dẫn cài đặt (2 phút)

### Bước 1: Tải mã nguồn
```bash
git clone https://github.com/25020616/GHSubStudio.git
cd GHSubStudio
```

### Bước 2: Cài đặt tự động (1 cú nhấp chuột)
Chạy file **`setup.bat`** (hoặc chạy thủ công bằng terminal):
```powershell
npm install
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
```

### Bước 3 (Tùy chọn): Bật Clone giọng Local miễn phí trên GPU NVIDIA RTX (Seed-VC)
Nếu máy bạn có card NVIDIA RTX (từ RTX 3050 / 4050 / 5050 trở lên):
```powershell
.\.venv\Scripts\pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
.\.venv\Scripts\pip install seed-vc huggingface_hub matplotlib flatten-dict audiotools tensorboard
```

### Bước 4: Mở ứng dụng
- Nhấp đúp **`GHSubStudio.vbs`** (mở trực tiếp, không hiện cửa sổ dòng lệnh đen) hoặc **`GHSubStudio.bat`**.
- Hoặc chạy từ terminal: `npm start`.

---

## 📖 Hướng dẫn sử dụng chi tiết

### 1. Chọn chế độ AI (Bấm nút `Cài đặt AI` góc trên phải)
| Chế độ | Chi phí | Cần API Key? | Phù hợp khi nào? |
|---|---|---|---|
| **1. Offline 100%** | Miễn phí | Không | Không muốn tạo key, dùng hoàn toàn trên máy (cài thêm [Ollama](https://ollama.com) + `ollama pull qwen2.5:7b` để dịch ngữ cảnh mượt hơn). |
| **2. Groq API Free** | Miễn phí (0 thẻ) | Có ([console.groq.com/keys](https://console.groq.com/keys)) | Video dài, cần tốc độ siêu nhanh & tiết kiệm quota. |
| **3. Gemini 3.8 / 3.x** | Có Free Tier | Có ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)) | Cần AI xem trực tiếp hình ảnh + nghe giọng để chọn đại từ xưng hô sát ngữ cảnh nhất. Tự động xoay vòng 9 model 3.x khi gặp 503. |

### 2. Quy trình Việt hóa / Anh hóa video chuẩn 4 bước
1. **Mở video:** Kéo thả file (`.mp4`, `.mkv`, `.mov`, `.webm`, `.avi`) vào cửa sổ ứng dụng hoặc bấm **Chọn video**.
2. **Chọn ngôn ngữ đầu ra & phong cách:** Ở khung `#02 AI ANALYSIS`, chọn **Tiếng Việt** hoặc **Tiếng Anh**, chọn phong cách dịch (*Đời thường / Phim ảnh / Cổ trang / Review Douyin / Anime / VTV*) và ghi chú xưng hô nếu muốn (VD: *"MC nam dẫn bản tin về CEO NVIDIA Jensen Huang"*).
3. **Phân tích & Chỉnh sửa kịch bản:**
   - Bấm **Phân tích & Tạo Sub**.
   - Nếu video có Hardsub, khung xanh tự bám vào vùng chữ gốc; nếu có Watermark ở góc, app tự quét vị trí góc luôn.
   - Sửa trực tiếp lời thoại hoặc mốc thời gian ở cột **#03 Kịch bản** bên phải — phụ đề sẽ hiển thị Live ngay trên video.
4. **Tùy chỉnh các tab xử lý & Xuất video:**
   - **Tab `Xóa Sub Gốc`:** Chọn **Chế độ Nhanh** (*Delogo / Blur / Band*) hoặc **Chế độ Đẹp (LaMa AI Inpainting)**, kéo khung xanh nếu cần chỉnh vùng xóa.
   - **Tab `Watermark`:** Bấm **Tự quét Watermark** → bật **Xóa Watermark gốc** → bật **Thay bằng Watermark `ZuuSub`** (tùy chỉnh tên, kiểu Glass Pill / Clean / Minimal, cỡ chữ, độ rõ, đặt đè đúng vị trí logo cũ).
   - **Tab `Lồng tiếng & Clone`:** Bật lồng tiếng, chọn **Giọng có sẵn**, **Clone Local (RTX)** hoặc **Clone API (Fish Audio / ElevenLabs)**, bấm **Nghe thử** rồi bấm Play video để kiểm tra khớp nhịp trước khi xuất.
   - **Tab `Giao diện Sub`:** Chọn font, cỡ chữ, màu viền, vị trí từ đáy, hộp nền mờ.
   - Cuối cùng bấm **Xuất Video (.MP4)** (tự động lưu kèm file `.vi.srt` / `.en.srt` nếu tick chọn).

---

## 🔒 Bảo mật & Quyền riêng tư (API Keys)

- **Không bao giờ lưu API Key trong mã nguồn.** Tất cả API Key (Gemini, Groq, Fish Audio, ElevenLabs) chỉ được lưu cục bộ trên máy cá nhân của bạn tại:
  `%APPDATA%\GHSubStudio\config.json` (tự động kế thừa dữ liệu nếu bạn nâng cấp từ `SubVietStudio`).
- Các model AI cục bộ (LaMa ~200 MB, Whisper, Seed-VC ~1.8 GB) được lưu trong `%APPDATA%\GHSubStudio\models\` và không đẩy lên Git.
- Bạn hoàn toàn có thể kiểm tra tệp `.gitignore` để yên tâm không có tệp cấu hình cá nhân hay secret nào lọt vào kho lưu trữ.

---

## 🧪 Kiểm thử nhanh hệ thống

Sau khi cài đặt, bạn có thể chạy bộ smoke test tự động (7 bài test: Engine GPU, Probe, RapidOCR, Offline Pipeline, Softsub, Fast Render, AI Inpainting):
```bash
npm run test:pipeline
```

---

## 📄 Giấy phép

Phát hành theo giấy phép **MIT License** — xem chi tiết tại tệp [LICENSE](./LICENSE).  
Phát triển bởi **Nguyễn Gia Huy** · [giahuydevtrai.online](https://giahuydevtrai.online)
