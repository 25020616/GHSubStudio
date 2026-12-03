<div align="center">

# GHSub Studio

**All-in-One Windows Desktop AI Video Localization, Hardsub & Auto Watermark Removal (`ZuuSub`), and Cross-Lingual Voice Cloning Studio**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6?style=flat-square&logo=windows)](#system-requirements)
[![Electron](https://img.shields.io/badge/Electron-35-47848F?style=flat-square&logo=electron)](#architecture)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?style=flat-square&logo=python)](#installation)
[![UI Language](https://img.shields.io/badge/UI-English%20(Default)%20%7C%20Ti%E1%BA%BFng%20Vi%E1%BB%87t-7498F4?style=flat-square)](#interface-language-en--vi)
[![License](https://img.shields.io/badge/License-MIT-10B981?style=flat-square)](LICENSE)

[**Official Website**](https://ghsubstudio.giahuydevtrai.online) · [**Quick Start**](#installation) · [**User Guide**](#step-by-step-usage-guide) · [**Security & Privacy**](#security--api-key-privacy)

<br/>

<img src="assets/ghsub-studio-preview.png" alt="GHSub Studio Workspace Preview (English UI)" width="960" />

</div>

---

## Overview

**GHSub Studio** is a native Windows desktop application built with Electron, Node.js, bundled FFmpeg/FFprobe, and a local Python AI engine (`RapidOCR`, `faster-whisper`, `LaMa ONNX DirectML`, and `Seed-VC CUDA`).

Drop any foreign-language video (Chinese, Japanese, Korean, English, etc.) into the workspace to automatically detect embedded softsubs or burned-in hardsubs, clean up hardsubs and static corner watermarks, translate meaning-for-meaning while keeping proper nouns intact, dub with 20 neural voices or zero-shot voice cloning, and export a crisp CFR `.MP4` + companion `.SRT`.

---

## Key Features

### 1. Bilingual Interface — English Default + Instant `EN / VI` Switcher
- Launches in **English (`EN`)** by default with a floating glass **`EN | VI`** pill switcher right in the topbar.
- Switching between **English** and **Tiếng Việt** updates every screen, tab, tooltip, dialog, and setting instantly without restarting, and persists across sessions.
- Independently switch your **Output Localization Language** between **English** and **Vietnamese** in `#02 AI Analysis & Localization`.

### 2. Three Flexible AI Modes + 9-Model Gemini 3.8 / 3.x Auto-Failover
| Mode | Cost / API Key | Highlights |
| :--- | :--- | :--- |
| **Mode 1 — 100% Offline** | Free, Zero API Key | Local `faster-whisper` speech recognition + `RapidOCR` hardsub reader + local `Ollama` LLM (or automatic free fallback). |
| **Mode 2 — Groq API Free** | Free tier, no credit card | Local `RapidOCR` detection (0 API quota) + `whisper-large-v3-turbo` + `qwen/qwen3.8-27b` / `gpt-oss-120b` ultra-fast contextual translation. |
| **Mode 3 — Google Gemini API** | Free tier or paid key | Multimodal Vision + Audio (`gemini-3.8-flash` & 3.x family) that watches frames, reads hardsubs, and listens to speech simultaneously. |

- **9-Model Gemini 3.x Cascade**: When `gemini-3.8-flash` hits HTTP `503 High Demand` or `429 Rate Limit`, GHSub Studio automatically rotates through `gemini-3.7-flash → gemini-3.5-flash-lite → gemini-3-flash-preview → gemini-3.1-flash-lite-preview → gemini-3.6-flash → gemini-3.5-flash → gemini-3.1-flash-lite → gemini-flash-lite-latest` with a 90-second busy-model cooldown and fast timeouts.
- **Hybrid 503 Rescue**: If all cloud video endpoints are congested simultaneously, the pipeline seamlessly falls back to local `RapidOCR` / Whisper extraction plus lightweight text-only translation so your workflow never stalls.

### 3. Smart Hardsub Removal & Auto Corner Watermark (`ZuuSub`)
- **Hardsub Detection & Removal**: Automatically locates bottom-third burned-in subtitles and draws an interactive draggable blue ROI box. Choose between **Fast Mode** (`Delogo` / `Gaussian Blur` / `Dark Frosted Band`) or **Quality Mode** (`LaMa AI` ONNX Deep Inpainting accelerated via DirectML GPU, masking text strokes only).
- **4-Corner Auto Watermark Detection**: Scans 6 evenly sampled frames across all 4 corners using a dual-signal static edge + temporal variance detector (with built-in bottom-hardsub bleed exclusion) to catch Bilibili, Douyin, TikTok, or TV corner logos automatically.
- **Branded Replacement (`ZuuSub`)**: Replace the removed watermark in-place (or at any custom corner) with a 2×-supersampled Pillow PNG overlay (`Frosted Glass Pill`, `Crisp White + Shadow`, or `Minimal`) with live preview and standalone watermark-only export.

### 4. Multilingual Neural Dubbing & Cross-Lingual Voice Cloning
- **20 Free Neural Presets**: 10 English (US Neural) + 10 Vietnamese voices across male/female broadcast, storytelling, review/shorts, documentary, and anime styles.
- **100% Free Local GPU Voice Cloning (`Seed-VC` on NVIDIA RTX)**: Automatically extracts the cleanest 10-second reference clip from the source video and clones the speaker's vocal timbre and intonation locally on CUDA.
- **Cloud API Accent-Preserving Cloning**: Plug in your own **Fish Audio** (`s2.1-pro-free` / `s2.1-pro`) or **ElevenLabs** (`eleven_multilingual_v2`) API key to preserve the speaker's native accent across languages.
- **Natural Auto-Sync**: Borrows adjacent silence gaps and dynamically adjusts neural speech rate to stay lip-synced without unnatural chipmunk speedups.

### 5. VFR-Safe Video Engine (Zero Frame Freezes)
- Normalizes variable frame rate (VFR) screen recordings and phone/Bilibili clips into constant frame rate (CFR) before inpainting and uses exact byte-buffered pipe reads (`read_exact`) on Windows to guarantee smooth playback with zero frozen frames.

---

## Welcome Screen Preview

<div align="center">
  <img src="assets/ghsub-studio-welcome.png" alt="GHSub Studio Welcome Screen (English Default)" width="900" />
</div>

---

## System Requirements

- **OS**: Windows 10 / Windows 11 (64-bit)
- **Node.js**: v18+ (v20 LTS or v22 recommended)
- **Python**: 3.10 – 3.14 (with `pip` and `venv`)
- **GPU (Optional, Recommended)**:
  - DirectML-compatible GPU (NVIDIA / AMD / Intel) for accelerated **LaMa AI** hardsub inpainting.
  - NVIDIA CUDA GPU (6 GB+ VRAM) for fast local **Seed-VC** voice cloning.
- **FFmpeg / FFprobe**: Bundled automatically via `ffmpeg-static` and `ffprobe-static` (no manual PATH setup needed).

---

## Installation

### Quick Setup (Windows — ~2 Minutes)

1. **Clone the repository**:
   ```bash
   git clone https://github.com/25020616/GHSubStudio.git
   cd GHSubStudio
   ```

2. **Run the automated installer**:
   Double-click `setup.bat` (or run it in PowerShell / Command Prompt):
   ```bat
   setup.bat
   ```
   This installs Node.js dependencies (`Electron 35`, `ffmpeg-static`, `ffprobe-static`), creates an isolated Python `.venv`, and installs the local AI packages from `requirements.txt`.

3. **Launch GHSub Studio**:
   - Double-click **`GHSubStudio.vbs`** (recommended — opens cleanly with no console window), or
   - Double-click **`GHSubStudio.bat`**, or
   - Run `npm start` from your terminal.

> **Optional Local LLM for Mode 1 Offline**: Install [Ollama](https://ollama.com/download) and run `ollama pull qwen2.5:7b` for deeper offline context translation. Without Ollama, Mode 1 still works immediately via built-in free fallback translation.

---

## Step-by-Step Usage Guide

### Step 1 — Load a Video
Drag and drop any `.mp4`, `.mkv`, `.mov`, `.webm`, or `.avi` file onto the dropzone (or click **Open Video**).

### Step 2 — Choose UI Language, Output Language & AI Mode
- **UI Language**: Click **`EN | VI`** in the topbar at any time to switch between English (default) and Vietnamese.
- **Output Language**: In card `#02`, select **English** or **Vietnamese** output.
- **AI Mode**: Pick **100% Offline**, **Groq API Free**, or **Gemini API** (click **AI Settings** to paste your own API keys if using Mode 2 or Mode 3).
- **Context Notes (Optional)**: Add speaker roles or proper nouns (e.g., *"Tech anchor covering NVIDIA CEO Jensen Huang"*) to maximize translation accuracy.

### Step 3 — Analyze & Edit Subtitles
Click **Analyze & Generate Subs**. GHSub Studio will:
1. Detect embedded softsubs, bottom hardsubs, or pure speech.
2. Scan all 4 corners for static watermarks.
3. Generate timestamped, context-aware subtitles in `#03 Script`.

Click any subtitle row to seek the video and live-preview your edits, or click **Retranslate Context** to re-run translation with a new tone without re-extracting audio.

### Step 4 — Fine-Tune Removal, Watermark, Dubbing & Style
- **Remove Sub tab**: Adjust the blue dashed ROI box over burned-in source subtitles and pick **Fast Mode** or **LaMa AI Inpainting**.
- **Watermark tab**: Click **Auto Detect**, drag the violet ROI box if needed, and toggle **Replace with ZuuSub** (custom text, Glass Pill / Clean / Minimal style, scale, opacity).
- **Dubbing & Clone tab**: Pick **Preset Voices**, **Local Clone (RTX)**, or **API Clone (Accent)** and click **Preview** to audition immediately.
- **Sub Style tab**: Customize font, size, bottom margin, outline color, bold, and frosted background box with live preview on the video stage.

### Step 5 — Export `.MP4` & `.SRT`
Click **Export Video (.MP4)** (or **Export .SRT** for subtitles only). Keep **Also save `.en.srt` / `.vi.srt`** checked to save a companion subtitle file next to your exported video.

---

## Interface Language (`EN / VI`)

- **Default**: English (`en`).
- **Switcher**: Floating **`EN | VI`** segmented pill in the topbar.
- **Persistence**: Saved automatically to `uiLang` inside your local `%APPDATA%\GHSubStudio\config.json` (and `localStorage`).

---

## Security & API Key Privacy

- **Zero Bundled Secrets**: This repository contains **no** API keys, tokens, credentials, or user config files.
- **100% Local Storage**: Any keys you enter in **AI Settings** (Gemini, Groq, Fish Audio, ElevenLabs) are stored exclusively on your own machine under `%APPDATA%\GHSubStudio\config.json` (never uploaded to any third-party server or telemetry endpoint).
- **Direct API Calls Only**: When using cloud modes, requests are sent directly from your PC to the official provider endpoints you configure (`generativelanguage.googleapis.com`, `api.groq.com`, `api.fish.audio`, `api.elevenlabs.io`).
- **Hardened `.gitignore`**: `.env`, `config.json`, `secrets.json`, `*.key`, `.venv/`, `node_modules/`, model weights, and media files are strictly excluded from Git.

---

## Architecture

```text
GHSubStudio/
├── electron/
│   ├── main.js              # Electron main process, IPC handlers & native dialogs
│   └── preload.js           # Secure contextBridge API exposed to renderer
├── renderer/
│   ├── index.html           # English-default UI shell with data-i18n hooks
│   ├── i18n.js              # Complete EN / VI UI localization dictionary
│   ├── app.js               # Studio state, live ROI overlays, audio sync & events
│   ├── styles.css           # Glass chrome, bento cards, dark/light themes
│   └── fonts/               # Bundled Plus Jakarta Sans & Instrument Serif
├── services/
│   ├── ai.js                # 9-model Gemini 3.x failover, Groq Free & Ollama/Free
│   ├── config.js            # Local config persistence & model auto-migration
│   ├── ffmpeg.js            # Bundled FFmpeg/FFprobe, VFR→CFR & ASS/PNG rendering
│   ├── pipeline.js          # End-to-end orchestrator + Hybrid 503 Rescue
│   ├── subtitle.js          # SRT/ASS parser, formatter & wrap engine
│   └── tts.js               # Edge Neural TTS, Seed-VC RTX, Fish Audio & ElevenLabs
├── engine/
│   ├── local_ai_worker.py   # RapidOCR, faster-whisper, 4-corner watermark & Pillow PNG
│   ├── inpaint_worker.py    # LaMa ONNX DirectML & OpenCV Telea inpainting (read_exact)
│   └── voice_clone_worker.py# Local CUDA Seed-VC zero-shot voice cloning
├── scripts/
│   └── smoke-test.js        # 7-step automated offline & AI pipeline verification
├── GHSubStudio.vbs          # Silent Windows launcher (no terminal window)
├── GHSubStudio.bat          # Console launcher
├── setup.bat                # Automated Node + Python .venv setup
└── requirements.txt         # Python AI engine dependencies
```

---

## Verification

Run the built-in 7-step automated smoke test (tests Python engine, FFprobe, RapidOCR hardsub detection, full offline localization, softsub parsing, fast render, and AI inpainting):

```bash
npm run test:pipeline
```

---

## License

Released under the [MIT License](LICENSE). Built by **Nguyễn Gia Huy** ([giahuydevtrai.online](https://giahuydevtrai.online)).
