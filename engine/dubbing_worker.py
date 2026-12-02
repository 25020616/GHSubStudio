#!/usr/bin/env python3
"""
GHSub Studio - Multilingual AI Voice Dubbing & Cross-Lingual Voice Cloning Worker
Supports:
  1. Preset Neural TTS (100% Free, Edge TTS):
     - 10 Vietnamese personas (vi-VN-NamMinhNeural / vi-VN-HoaiMyNeural)
     - 10 English personas (en-US-AndrewMultilingualNeural / AvaMultilingualNeural / etc.)
  2. Local GPU Voice Cloning (100% Free Forever on NVIDIA CUDA / CPU fallback):
     - Neural TTS (clean VI/EN pronunciation) -> Seed-VC Zero-Shot Voice Conversion using 8-12s reference clip
       automatically extracted from the original video.
  3. Cloud API Cross-Lingual Voice Cloning (preserves original foreign accent):
     - Fish Audio API (s2.1-pro-free / s2.1-pro / s2-pro via msgpack inline references)
     - ElevenLabs API (Instant Voice Clone + eleven_multilingual_v2 with auto cleanup)
"""

import argparse
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import wave
from pathlib import Path
from types import SimpleNamespace

import edge_tts
import numpy as np

SAMPLE_RATE = 24000

VOICE_PRESETS = {
    # === GIỌNG NAM TIẾNG VIỆT (vi-VN-NamMinhNeural) ===
    "male_young": {
        "lang": "vi",
        "gender": "male",
        "voice": "vi-VN-NamMinhNeural",
        "label": "Nam — Trẻ trung, năng động",
        "rate": 8,
        "pitch": 6,
        "eq": "highpass=f=85,equalizer=f=3200:t=q:w=1.3:g=2.5,highshelf=f=5000:g=2.0",
        "sample": "Xin chào mọi người! Hôm nay mình sẽ cùng các bạn khám phá một chủ đề cực kỳ thú vị nhé.",
    },
    "male_mc": {
        "lang": "vi",
        "gender": "male",
        "voice": "vi-VN-NamMinhNeural",
        "label": "Nam — MC Truyền hình / Thời sự",
        "rate": 2,
        "pitch": -2,
        "eq": "highpass=f=75,equalizer=f=220:t=q:w=1.2:g=2.0,equalizer=f=3000:t=q:w=1.4:g=2.2,compand=attacks=0.02:decays=0.2:points=-80/-80|-18/-16|0/-2",
        "sample": "Chào buổi tối quý vị khán giả, xin chào mừng quý vị đến với chương trình bản tin đặc biệt tối nay.",
    },
    "male_warm": {
        "lang": "vi",
        "gender": "male",
        "voice": "vi-VN-NamMinhNeural",
        "label": "Nam — Trầm ấm, kể chuyện / Phim ảnh",
        "rate": -4,
        "pitch": -10,
        "eq": "highpass=f=65,equalizer=f=180:t=q:w=1.1:g=3.5,highshelf=f=5500:g=-1.8",
        "sample": "Có những khoảnh khắc trong cuộc đời, chỉ khi ngoảnh lại ta mới thấy thật sự đáng trân trọng.",
    },
    "male_review": {
        "lang": "vi",
        "gender": "male",
        "voice": "vi-VN-NamMinhNeural",
        "label": "Nam — Review nhanh / TikTok / Douyin",
        "rate": 16,
        "pitch": 4,
        "eq": "highpass=f=95,equalizer=f=2800:t=q:w=1.3:g=3.0,highshelf=f=5500:g=1.5",
        "sample": "Đừng lướt qua nhé! Chỉ trong ba mươi giây thôi, bạn sẽ bất ngờ với bí mật đằng sau video này.",
    },
    "male_deep": {
        "lang": "vi",
        "gender": "male",
        "voice": "vi-VN-NamMinhNeural",
        "label": "Nam — Trầm sâu, uy lực / Tài liệu",
        "rate": -6,
        "pitch": -18,
        "eq": "highpass=f=55,equalizer=f=140:t=q:w=1.0:g=4.5,equalizer=f=2400:t=q:w=1.4:g=1.5,highshelf=f=5000:g=-2.5",
        "sample": "Trong suốt hàng thập kỷ phát triển công nghệ, đây là bước ngoặt làm thay đổi cả thế giới.",
    },
    # === GIỌNG NỮ TIẾNG VIỆT (vi-VN-HoaiMyNeural) ===
    "female_young": {
        "lang": "vi",
        "gender": "female",
        "voice": "vi-VN-HoaiMyNeural",
        "label": "Nữ — Trẻ trung, tươi tắn",
        "rate": 6,
        "pitch": 8,
        "eq": "highpass=f=100,equalizer=f=3500:t=q:w=1.3:g=2.2,highshelf=f=5500:g=2.2",
        "sample": "Chào các bạn nha! Hôm nay trời đẹp quá, cùng mình xem tiếp chuyện gì sắp xảy ra nhé.",
    },
    "female_mc": {
        "lang": "vi",
        "gender": "female",
        "voice": "vi-VN-HoaiMyNeural",
        "label": "Nữ — MC Phát thanh viên / Chuẩn mực",
        "rate": 2,
        "pitch": 0,
        "eq": "highpass=f=90,equalizer=f=260:t=q:w=1.2:g=1.5,equalizer=f=3200:t=q:w=1.4:g=2.0",
        "sample": "Kính chào quý vị và các bạn đang theo dõi chương trình, sau đây là những thông tin đáng chú ý.",
    },
    "female_gentle": {
        "lang": "vi",
        "gender": "female",
        "voice": "vi-VN-HoaiMyNeural",
        "label": "Nữ — Dịu dàng, tâm sự / Kể chuyện",
        "rate": -6,
        "pitch": -6,
        "eq": "highpass=f=80,equalizer=f=230:t=q:w=1.1:g=2.8,highshelf=f=5200:g=-2.0",
        "sample": "Giữa nhịp sống vội vã này, đôi khi chúng ta chỉ cần dừng lại một chút để lắng nghe chính mình.",
    },
    "female_review": {
        "lang": "vi",
        "gender": "female",
        "voice": "vi-VN-HoaiMyNeural",
        "label": "Nữ — Review năng động / Vlog / Douyin",
        "rate": 16,
        "pitch": 5,
        "eq": "highpass=f=110,equalizer=f=3000:t=q:w=1.3:g=2.8,highshelf=f=5800:g=1.8",
        "sample": "Trời ơi phải thử ngay cái này mọi người ơi, xem xong đoạn này đảm bảo ai cũng mê luôn đó!",
    },
    "female_anime": {
        "lang": "vi",
        "gender": "female",
        "voice": "vi-VN-HoaiMyNeural",
        "label": "Nữ — Cao trong, dễ thương / Anime",
        "rate": 10,
        "pitch": 16,
        "eq": "highpass=f=120,highshelf=f=4800:g=3.2",
        "sample": "Ơ kìa, chờ mình với! Cậu chạy nhanh quá đi mất, tụi mình đã hứa đi cùng nhau mà!",
    },
    # === ENGLISH MALE PRESETS (Fast, reliable standard US Neural voices) ===
    "en_male_young": {
        "lang": "en",
        "gender": "male",
        "voice": "en-US-AndrewNeural",
        "label": "Male — Young, Energetic (US)",
        "rate": 6,
        "pitch": 4,
        "eq": "highpass=f=85,equalizer=f=3200:t=q:w=1.3:g=2.0",
        "sample": "Hey everyone! Today we're diving into something really exciting that you won't want to miss.",
    },
    "en_male_mc": {
        "lang": "en",
        "gender": "male",
        "voice": "en-US-BrianNeural",
        "label": "Male — News Anchor / Broadcast (US)",
        "rate": 0,
        "pitch": -2,
        "eq": "highpass=f=75,equalizer=f=220:t=q:w=1.2:g=1.8,equalizer=f=3000:t=q:w=1.4:g=2.0",
        "sample": "Good evening, and welcome to our special report on the latest breakthroughs shaping global technology.",
    },
    "en_male_warm": {
        "lang": "en",
        "gender": "male",
        "voice": "en-US-ChristopherNeural",
        "label": "Male — Warm Storyteller / Cinema",
        "rate": -5,
        "pitch": -6,
        "eq": "highpass=f=65,equalizer=f=180:t=q:w=1.1:g=3.0,highshelf=f=5500:g=-1.5",
        "sample": "Some moments in life only reveal their true meaning when you look back years later.",
    },
    "en_male_review": {
        "lang": "en",
        "gender": "male",
        "voice": "en-US-GuyNeural",
        "label": "Male — Fast Review / YouTube / Shorts",
        "rate": 14,
        "pitch": 3,
        "eq": "highpass=f=90,equalizer=f=2800:t=q:w=1.3:g=2.5",
        "sample": "Wait, don't scroll past this! In the next thirty seconds you'll see why everyone is talking about it.",
    },
    "en_male_deep": {
        "lang": "en",
        "gender": "male",
        "voice": "en-US-EricNeural",
        "label": "Male — Deep Documentary / Cinematic",
        "rate": -6,
        "pitch": -12,
        "eq": "highpass=f=55,equalizer=f=140:t=q:w=1.0:g=4.0,highshelf=f=5000:g=-2.0",
        "sample": "Across decades of innovation, few turning points have reshaped the entire world like this one.",
    },
    # === ENGLISH FEMALE PRESETS ===
    "en_female_young": {
        "lang": "en",
        "gender": "female",
        "voice": "en-US-AvaNeural",
        "label": "Female — Young, Bright (US)",
        "rate": 5,
        "pitch": 4,
        "eq": "highpass=f=100,equalizer=f=3400:t=q:w=1.3:g=2.0",
        "sample": "Hi guys! Today is such a great day, let's check out what happens next together.",
    },
    "en_female_mc": {
        "lang": "en",
        "gender": "female",
        "voice": "en-US-EmmaNeural",
        "label": "Female — Broadcast Anchor / Professional",
        "rate": 0,
        "pitch": 0,
        "eq": "highpass=f=90,equalizer=f=260:t=q:w=1.2:g=1.4,equalizer=f=3200:t=q:w=1.4:g=1.8",
        "sample": "Welcome back to our broadcast. Here are the key stories making headlines around the world today.",
    },
    "en_female_gentle": {
        "lang": "en",
        "gender": "female",
        "voice": "en-US-AriaNeural",
        "label": "Female — Gentle, Intimate / Storytelling",
        "rate": -6,
        "pitch": -5,
        "eq": "highpass=f=80,equalizer=f=230:t=q:w=1.1:g=2.4,highshelf=f=5200:g=-1.8",
        "sample": "In the middle of a busy life, sometimes all we need is a quiet moment to truly listen.",
    },
    "en_female_review": {
        "lang": "en",
        "gender": "female",
        "voice": "en-US-JennyNeural",
        "label": "Female — Energetic Vlog / TikTok",
        "rate": 14,
        "pitch": 4,
        "eq": "highpass=f=105,equalizer=f=3000:t=q:w=1.3:g=2.4",
        "sample": "Oh my goodness, you have to see this! Once you try this trick, you will never go back.",
    },
    "en_female_anime": {
        "lang": "en",
        "gender": "female",
        "voice": "en-US-MichelleNeural",
        "label": "Female — Expressive, Cute / Anime",
        "rate": 8,
        "pitch": 10,
        "eq": "highpass=f=115,highshelf=f=4800:g=2.8",
        "sample": "Hey, wait up for me! You're running way too fast, we promised to go together!",
    },
}


def emit(payload: dict):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def clamp_int(v: int, lo: int, hi: int) -> int:
    return max(lo, min(hi, int(v)))


def format_rate(rate_pct: int) -> str:
    val = clamp_int(rate_pct, -45, 70)
    return f"+{val}%" if val >= 0 else f"{val}%"


def format_pitch(pitch_hz: int) -> str:
    val = clamp_int(pitch_hz, -35, 35)
    return f"+{val}Hz" if val >= 0 else f"{val}Hz"


def has_speakable_text(text: str) -> bool:
    return bool(re.search(r"[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u3040-\u9FFF\uAC00-\uD7AF]", text or ""))


def estimate_spoken_units(text: str, target_lang: str = "vi") -> float:
    """Estimate spoken syllables (vi) or English syllable-equivalents (en) for adaptive rate control."""
    tokens = re.findall(r"[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]+", text or "")
    total = 0.0
    if target_lang == "en":
        for tok in tokens:
            vowels = len(re.findall(r"[aeiouyAEIOUY]+", tok))
            total += max(1.0, min(5.0, float(vowels or 1)))
        pauses = len(re.findall(r"[,;:.!?]", text or ""))
        return total + pauses * 0.55
    for tok in tokens:
        if tok.isascii() and len(tok) >= 5:
            vowels = len(re.findall(r"[aeiouyAEIOUY]+", tok))
            total += max(2.0, min(4.0, float(vowels or 2)))
        else:
            total += 1.0
    pauses = len(re.findall(r"[,;:.!?]", text or ""))
    return total + pauses * 0.45


def compute_adaptive_neural_rate(
    text: str,
    slot_sec: float,
    borrowable_sec: float,
    base_rate: int,
    auto_sync: bool,
    target_lang: str = "vi",
) -> int:
    if not auto_sync or slot_sec <= 0.4:
        return base_rate

    units = estimate_spoken_units(text, target_lang)
    if units <= 1.0:
        return base_rate

    base_sps = 4.65 if target_lang == "en" else 4.35
    effective_sps = base_sps * max(0.65, 1.0 + (base_rate / 100.0))
    est_dur = units / effective_sps

    if est_dur > borrowable_sec * 1.04:
        ratio = est_dur / max(0.5, borrowable_sec)
        extra_pct = int(round(min(16, max(4, (ratio - 1.0) * 65))))
        return clamp_int(base_rate + extra_pct, -35, 35)

    if slot_sec >= 2.0 and est_dur < slot_sec * 0.68:
        ratio = est_dur / slot_sec
        slow_pct = int(round(min(12, max(4, (0.72 - ratio) * 38))))
        return clamp_int(base_rate - slow_pct, -22, 35)

    return base_rate


def _split_tts_chunks(text: str, max_chars: int = 175) -> list:
    """Split text cleanly at punctuation/word boundaries for Google TTS fallback (<=180 chars/chunk)."""
    clean = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(clean) <= max_chars:
        return [clean] if clean else []
    chunks = []
    parts = re.split(r"(?<=[.!?;,。！？])\s+", clean)
    cur = ""
    for part in parts:
        if not part:
            continue
        if not cur:
            if len(part) <= max_chars:
                cur = part
            else:
                words = part.split(" ")
                for w in words:
                    if cur and len(cur) + 1 + len(w) > max_chars:
                        chunks.append(cur)
                        cur = w
                    else:
                        cur = f"{cur} {w}".strip()
        elif len(cur) + 1 + len(part) <= max_chars:
            cur = f"{cur} {part}"
        else:
            chunks.append(cur)
            cur = part
    if cur:
        chunks.append(cur)
    return chunks


def synth_google_tts_sync(
    text: str,
    target_lang: str,
    out_mp3: str,
    ffmpeg_bin: str = "ffmpeg",
    rate_pct: int = 0,
    pitch_hz: int = 0,
    male_shift: bool = False,
) -> bool:
    """100% Free reliable HTTPS fallback TTS (Google Translate TTS) when Edge TTS returns 1006/timeout."""
    import urllib.parse

    tl = "en" if str(target_lang or "vi").lower().startswith("en") else "vi"
    chunks = _split_tts_chunks(text, 175)
    if not chunks:
        return False

    mp3_parts = []
    for ch in chunks:
        q = urllib.parse.quote(ch)
        url = f"https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl={tl}&q={q}"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36",
                "Referer": "https://translate.google.com/",
            },
        )
        ok = False
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=18) as resp:
                    data = resp.read()
                    if len(data) > 200:
                        mp3_parts.append(data)
                        ok = True
                        break
            except Exception:
                time.sleep(0.5 * (attempt + 1))
        if not ok:
            return False

    raw_mp3 = out_mp3 + ".graw.mp3"
    try:
        with open(raw_mp3, "wb") as f:
            for b in mp3_parts:
                f.write(b)

        # Apply rate & pitch shaping (e.g. deeper vocal shift if Male preset fell back to Google TTS)
        filters = []
        tempo = max(0.75, min(1.40, 1.0 + (rate_pct / 100.0)))
        pitch_factor = 1.0
        if male_shift:
            # Shift pitch gently downward for male vocal register (~0.82x) while compensating tempo
            pitch_factor *= 0.82
        if pitch_hz != 0:
            pitch_factor *= max(0.84, min(1.18, 1.0 + (pitch_hz * 0.006)))

        if abs(pitch_factor - 1.0) > 0.02:
            new_sr = int(round(SAMPLE_RATE * pitch_factor))
            comp_tempo = max(0.65, min(1.55, tempo / pitch_factor))
            filters.append(f"aresample={SAMPLE_RATE}")
            filters.append(f"asetrate={new_sr}")
            filters.append(f"aresample={SAMPLE_RATE}")
            if abs(comp_tempo - 1.0) > 0.02:
                filters.append(f"atempo={comp_tempo:.4f}")
        elif abs(tempo - 1.0) > 0.02:
            filters.append(f"atempo={tempo:.4f}")

        if filters:
            cmd = [
                ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error",
                "-i", raw_mp3,
                "-af", ",".join(filters),
                "-c:a", "libmp3lame", "-b:a", "160k",
                out_mp3,
            ]
            proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if proc.returncode == 0 and os.path.exists(out_mp3) and os.path.getsize(out_mp3) > 256:
                return True
        shutil.copy2(raw_mp3, out_mp3)
        return os.path.exists(out_mp3) and os.path.getsize(out_mp3) > 256
    finally:
        if os.path.exists(raw_mp3):
            try:
                os.unlink(raw_mp3)
            except Exception:
                pass


# Track if Edge TTS is experiencing an active Bing 1006 outage in this worker run so long videos skip slow timeouts
_EDGE_CONSECUTIVE_FAILS = 0


async def synth_edge_tts(
    text: str,
    voice: str,
    rate_pct: int,
    pitch_hz: int,
    out_mp3: str,
    ffmpeg_bin: str = "ffmpeg",
    target_lang: str = "vi",
    allow_alt_voice: bool = False,
    gender_hint: str = "male",
):
    global _EDGE_CONSECUTIVE_FAILS
    clean = str(text or "").replace("\r", " ").replace("\n", " ").strip()
    if not clean or not has_speakable_text(clean):
        return False

    rate_str = format_rate(rate_pct)
    pitch_str = format_pitch(pitch_hz)

    candidate_voices = [voice]
    if allow_alt_voice:
        if target_lang == "en":
            for alt in ("en-US-GuyNeural", "en-US-AndrewNeural", "en-US-AvaNeural", "en-US-JennyNeural"):
                if alt not in candidate_voices:
                    candidate_voices.append(alt)
        else:
            alt_vi = "vi-VN-HoaiMyNeural" if voice == "vi-VN-NamMinhNeural" else "vi-VN-NamMinhNeural"
            candidate_voices.append(alt_vi)

    last_err = None
    # If Edge TTS already failed 2 consecutive lines in this run, go straight to fast Google TTS fallback
    if _EDGE_CONSECUTIVE_FAILS < 2:
        for v in candidate_voices:
            for attempt in range(2):
                try:
                    comm = edge_tts.Communicate(
                        text=clean,
                        voice=v,
                        rate=rate_str,
                        pitch=pitch_str,
                    )
                    await asyncio.wait_for(comm.save(out_mp3), timeout=5.5)
                    if os.path.exists(out_mp3) and os.path.getsize(out_mp3) > 256:
                        _EDGE_CONSECUTIVE_FAILS = 0
                        return True
                except Exception as e:
                    last_err = e
                    # Close code 1006 or timeout on this voice -> fail over immediately instead of stalling 25s
                    if "1006" in str(e) or isinstance(e, asyncio.TimeoutError):
                        break
                    await asyncio.sleep(0.35 * (attempt + 1))

    # Seamless 100% Free HTTPS fallback (Google TTS) — immune to Microsoft Edge WebSocket close code 1006!
    _EDGE_CONSECUTIVE_FAILS += 1
    male_shift = (not allow_alt_voice) and (gender_hint == "male")
    ok_fb = await asyncio.to_thread(
        synth_google_tts_sync,
        clean,
        target_lang,
        out_mp3,
        ffmpeg_bin,
        rate_pct,
        pitch_hz,
        male_shift,
    )
    if ok_fb:
        return True

    raise RuntimeError(f"Không thể tổng hợp giọng đọc cho '{clean[:30]}...': {last_err}")


def decode_audio_to_pcm_f32(
    ffmpeg_bin: str,
    audio_path: str,
    eq_filter: str = "",
    tempo: float = 1.0,
    target_sr: int = SAMPLE_RATE,
) -> np.ndarray:
    filters = []
    if eq_filter:
        filters.append(eq_filter)
    if tempo > 1.015 or tempo < 0.985:
        t = min(1.20, max(0.90, float(tempo)))
        filters.append(f"atempo={t:.4f}")

    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel", "error",
        "-i", audio_path,
    ]
    if filters:
        cmd += ["-af", ",".join(filters)]
    cmd += [
        "-ac", "1",
        "-ar", str(target_sr),
        "-f", "f32le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0 or not proc.stdout:
        return np.zeros(0, dtype=np.float32)
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def encode_pcm_to_mp3(ffmpeg_bin: str, samples: np.ndarray, sr: int, out_mp3: str):
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        tmp_wav = tf.name
    try:
        write_wav_16bit(tmp_wav, samples, sr=sr)
        cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel", "error",
            "-i", tmp_wav,
            "-c:a", "libmp3lame",
            "-b:a", "192k",
            out_mp3,
        ]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc.returncode != 0:
            raise RuntimeError(f"Không mã hóa được preview MP3: {proc.stderr.decode('utf-8', 'ignore')}")
    finally:
        if os.path.exists(tmp_wav):
            os.unlink(tmp_wav)


def trim_silence(samples: np.ndarray, threshold: float = 0.008, pad_sec: float = 0.025, sr: int = SAMPLE_RATE) -> np.ndarray:
    if samples.size == 0:
        return samples
    idx = np.where(np.abs(samples) > threshold)[0]
    if idx.size == 0:
        return samples
    pad = int(sr * pad_sec)
    s = max(0, int(idx[0]) - pad)
    e = min(samples.size, int(idx[-1]) + pad)
    return samples[s:e]


def apply_fade(samples: np.ndarray, fade_ms: int = 14, sr: int = SAMPLE_RATE) -> np.ndarray:
    n = min(samples.size // 3, int(sr * fade_ms / 1000.0))
    if n <= 1:
        return samples
    ramp = np.linspace(0.0, 1.0, n, dtype=np.float32)
    samples[:n] *= ramp
    samples[-n:] *= ramp[::-1]
    return samples


def write_wav_16bit(path: str, samples: np.ndarray, sr: int = SAMPLE_RATE):
    peak = float(np.max(np.abs(samples))) if samples.size > 0 else 0.0
    if peak > 0.01:
        gain = min(2.2, 0.88 / peak)
        samples = samples * gain
    samples = np.tanh(samples * 1.05) * 0.94
    pcm16 = np.clip(samples * 32767.0, -32768, 32767).astype(np.int16)

    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm16.tobytes())


# ============================================================
# SMART REFERENCE SPEAKER AUDIO EXTRACTOR (FOR VOICE CLONING)
# ============================================================

def probe_media_duration(ffmpeg_bin: str, video_path: str) -> float:
    # Fast lightweight duration estimate via ffmpeg null decode of metadata
    cmd = [ffmpeg_bin, "-hide_banner", "-i", video_path]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    err = proc.stderr.decode("utf-8", errors="ignore")
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", err)
    if m:
        return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    return 0.0


def pick_best_reference_window(entries: list, video_dur: float, custom_start=None, custom_end=None):
    """Choose the cleanest 8-12s speaker reference window from the original video."""
    try:
        cs = float(custom_start) if custom_start is not None and str(custom_start).strip() != "" else None
        if cs is not None and not np.isfinite(cs):
            cs = None
    except Exception:
        cs = None
    try:
        ce = float(custom_end) if custom_end is not None and str(custom_end).strip() != "" else None
        if ce is not None and not np.isfinite(ce):
            ce = None
    except Exception:
        ce = None

    if cs is not None and cs >= 0:
        s = cs
        if ce is not None and ce > s + 2.0:
            dur = min(20.0, max(3.0, ce - s))
        else:
            dur = 10.0
        if video_dur > 0 and s + dur > video_dur:
            s = max(0.0, video_dur - dur)
            dur = max(2.5, min(dur, video_dur - s))
        return s, dur

    valid = []
    for e in entries or []:
        try:
            st = float(e.get("start", 0))
            en = float(e.get("end", 0))
            if en - st >= 1.0:
                valid.append((st, en))
        except Exception:
            continue
    valid.sort()

    if valid:
        best_score = -1.0
        best_win = (valid[0][0], min(10.5, max(5.0, valid[0][1] - valid[0][0])))
        # Slide a 10.5s window starting at each line; prefer windows after 3s (skip intro jingles) with highest speech coverage
        for i in range(min(len(valid), 60)):
            ws = valid[i][0]
            we = ws + 10.5
            if video_dur > 0 and we > video_dur:
                we = video_dur
                ws = max(0.0, we - 10.5)
            speech_sec = 0.0
            for st, en in valid:
                ov = min(we, en) - max(ws, st)
                if ov > 0:
                    speech_sec += ov
            intro_bonus = 1.5 if ws >= 3.0 else 0.0
            score = speech_sec + intro_bonus
            if score > best_score:
                best_score = score
                best_win = (ws, max(4.0, min(11.0, we - ws)))
        return best_win

    # Fallback when no transcript yet (e.g. direct audition right after opening video)
    if video_dur > 18.0:
        return min(8.0, video_dur * 0.15), 10.0
    if video_dur > 4.0:
        return 0.5, min(10.0, video_dur - 0.5)
    return 0.0, max(2.0, video_dur or 8.0)


def extract_reference_wav(
    ffmpeg_bin: str,
    video_path: str,
    out_wav: str,
    entries: list = None,
    custom_start=None,
    custom_end=None,
    sr: int = 24000,
):
    if not video_path or not os.path.exists(video_path):
        raise RuntimeError("Cần mở video gốc để trích mẫu giọng nói nhân vật cho chế độ Clone giọng!")

    video_dur = probe_media_duration(ffmpeg_bin, video_path)
    start_s, dur_s = pick_best_reference_window(entries, video_dur, custom_start, custom_end)

    # Extract clean mono reference clip with gentle denoise + highpass so cloning captures pure voice timbre
    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel", "error",
        "-ss", f"{start_s:.3f}",
        "-t", f"{dur_s:.3f}",
        "-i", video_path,
        "-vn",
        "-ac", "1",
        "-ar", str(sr),
        "-af", "highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11",
        "-c:a", "pcm_s16le",
        out_wav,
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0 or not os.path.exists(out_wav) or os.path.getsize(out_wav) < 4000:
        # Fallback without afftdn/loudnorm in case filter errors on tiny clip
        cmd_fb = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel", "error",
            "-ss", f"{start_s:.3f}",
            "-t", f"{dur_s:.3f}",
            "-i", video_path,
            "-vn",
            "-ac", "1",
            "-ar", str(sr),
            "-c:a", "pcm_s16le",
            out_wav,
        ]
        proc2 = subprocess.run(cmd_fb, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc2.returncode != 0 or not os.path.exists(out_wav) or os.path.getsize(out_wav) < 1000:
            raise RuntimeError(f"Không thể trích âm thanh giọng gốc từ video: {proc2.stderr.decode('utf-8', 'ignore')}")

    return start_s, dur_s


# ============================================================
# SEED-VC LOCAL GPU VOICE CONVERSION (RTX 5050 CUDA 12.8 — FREE)
# ============================================================

def get_seedvc_cache_dir(models_dir: str) -> str:
    d = os.path.join(models_dir or "models", "seed-vc")
    os.makedirs(d, exist_ok=True)
    return d


def check_seedvc_models_ready(models_dir: str) -> bool:
    cache_dir = os.path.join(models_dir or "models", "seed-vc")
    if not os.path.isdir(cache_dir):
        return False
    has_dit = False
    has_camp = False
    has_bigvgan = False
    has_whisper = False
    for root, _dirs, files in os.walk(cache_dir):
        root_low = root.lower()
        for fn in files:
            fn_low = fn.lower()
            if "dit_seed_v2_uvit_whisper_small" in fn_low:
                has_dit = True
            if "campplus_cn_common" in fn_low:
                has_camp = True
            if "bigvgan_generator" in fn_low:
                has_bigvgan = True
            if "whisper" in root_low and fn_low in ("model.safetensors", "pytorch_model.bin"):
                has_whisper = True
    return has_dit and has_camp and has_bigvgan and has_whisper


def cmd_vc_status(models_dir: str):
    cuda_ok = False
    gpu_name = ""
    seed_installed = False
    ormsg_ok = False

    try:
        import torch

        cuda_ok = bool(torch.cuda.is_available())
        if cuda_ok:
            gpu_name = torch.cuda.get_device_name(0)
    except Exception:
        pass

    try:
        import seed_vc  # noqa: F401
        import librosa  # noqa: F401
        import transformers  # noqa: F401

        seed_installed = True
    except Exception:
        seed_installed = False

    try:
        import ormsgpack  # noqa: F401

        ormsg_ok = True
    except Exception:
        ormsg_ok = False

    emit(
        {
            "type": "result",
            "ok": True,
            "cudaAvailable": cuda_ok,
            "gpuName": gpu_name,
            "seedVcInstalled": seed_installed,
            "seedVcModelsReady": check_seedvc_models_ready(models_dir),
            "ormsgpackReady": ormsg_ok,
        }
    )


class SeedVCConverter:
    """Zero-Shot Voice Conversion engine on local GPU (RTX 5050 CUDA) or CPU fallback."""

    def __init__(self, models_dir: str, progress_cb=None):
        self.models_dir = models_dir
        self.cache_dir = get_seedvc_cache_dir(models_dir)
        self.progress_cb = progress_cb
        self.ready = False
        self.device = None
        self.fp16 = False
        self.sr = 22050
        self.hop_length = 256
        self.max_context_window = (22050 // 256) * 30
        self.overlap_frame_len = 16
        self.overlap_wave_len = 16 * 256
        self.model = None
        self.semantic_fn = None
        self.vocoder_fn = None
        self.campplus_model = None
        self.mel_fn = None
        # Cached target speaker conditioning
        self.mel2 = None
        self.style2 = None
        self.prompt_condition = None

    def _emit_progress(self, pct: int, msg: str):
        if self.progress_cb:
            self.progress_cb(pct, msg)

    def load(self):
        if self.ready:
            return

        # Redirect ALL HuggingFace / Seed-VC downloads into AppData\SubVietStudio\models\seed-vc
        os.environ["HF_HUB_CACHE"] = self.cache_dir
        os.environ["HUGGINGFACE_HUB_CACHE"] = self.cache_dir
        os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"

        import torch
        import yaml
        from huggingface_hub import hf_hub_download
        import seed_vc.hf_utils as sv_hf_utils
        from seed_vc.modules.commons import build_model, load_checkpoint, recursive_munch
        from seed_vc.modules.audio import mel_spectrogram
        from seed_vc.modules.campplus.DTDNN import CAMPPlus
        from seed_vc.modules.bigvgan import bigvgan
        from transformers import AutoFeatureExtractor, WhisperModel

        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.fp16 = self.device.type == "cuda"
        gpu_label = torch.cuda.get_device_name(0) if self.device.type == "cuda" else "CPU"

        def cached_hf_download(repo_id, model_filename="pytorch_model.bin", config_filename=None):
            m_path = hf_hub_download(repo_id=repo_id, filename=model_filename, cache_dir=self.cache_dir)
            if config_filename is None:
                return m_path
            c_path = hf_hub_download(repo_id=repo_id, filename=config_filename, cache_dir=self.cache_dir)
            return m_path, c_path

        sv_hf_utils.load_custom_model_from_hf = cached_hf_download

        self._emit_progress(8, f"Đang tải/nạp model Seed-VC DiT trên {gpu_label} (lần đầu tải ~1.8 GB)...")
        dit_ckpt, dit_cfg = cached_hf_download(
            "Plachta/Seed-VC",
            "DiT_seed_v2_uvit_whisper_small_wavenet_bigvgan_pruned.pth",
            "config_dit_mel_seed_uvit_whisper_small_wavenet.yml",
        )
        with open(dit_cfg, "r", encoding="utf-8") as f:
            config = yaml.safe_load(f)

        model_params = recursive_munch(config["model_params"])
        model_params.dit_type = "DiT"
        self.model = build_model(model_params, stage="DiT")
        self.hop_length = int(config["preprocess_params"]["spect_params"]["hop_length"])
        self.sr = int(config["preprocess_params"]["sr"])
        self.max_context_window = (self.sr // self.hop_length) * 30
        self.overlap_wave_len = self.overlap_frame_len * self.hop_length

        self.model, _, _, _ = load_checkpoint(
            self.model, None, dit_ckpt, load_only_params=True, ignore_modules=[], is_distributed=False
        )
        for k in self.model:
            self.model[k].eval()
            self.model[k].to(self.device)
        self.model.cfm.estimator.setup_caches(max_batch_size=1, max_seq_length=8192)

        self._emit_progress(24, "Đang tải/nạp bộ trích xuất màu giọng CAMPPlus...")
        camp_ckpt = cached_hf_download("funasr/campplus", "campplus_cn_common.bin", None)
        self.campplus_model = CAMPPlus(feat_dim=80, embedding_size=192)
        self.campplus_model.load_state_dict(torch.load(camp_ckpt, map_location="cpu"))
        self.campplus_model.eval().to(self.device)

        self._emit_progress(45, "Đang tải/nạp bộ tái tạo giọng BigVGAN v2...")
        bigvgan_name = model_params.vocoder.name
        bv_cfg = hf_hub_download(repo_id=bigvgan_name, filename="config.json", cache_dir=self.cache_dir)
        bv_ckpt = hf_hub_download(repo_id=bigvgan_name, filename="bigvgan_generator.pt", cache_dir=self.cache_dir)
        bv_h = bigvgan.load_hparams_from_json(bv_cfg)
        bigvgan_model = bigvgan.BigVGAN(bv_h, use_cuda_kernel=False)
        bv_state = torch.load(bv_ckpt, map_location="cpu")
        try:
            bigvgan_model.load_state_dict(bv_state["generator"])
            bigvgan_model.remove_weight_norm()
        except RuntimeError:
            bigvgan_model.remove_weight_norm()
            bigvgan_model.load_state_dict(bv_state["generator"])
        self.vocoder_fn = bigvgan_model.eval().to(self.device)

        self._emit_progress(70, "Đang tải/nạp bộ nhận diện phát âm Whisper-small đa ngôn ngữ...")
        whisper_name = config["model_params"]["speech_tokenizer"]["name"]
        whisper_model = WhisperModel.from_pretrained(
            whisper_name,
            dtype=torch.float16 if self.fp16 else torch.float32,
            cache_dir=self.cache_dir,
        ).to(self.device)
        del whisper_model.decoder
        whisper_feat_ext = AutoFeatureExtractor.from_pretrained(whisper_name, cache_dir=self.cache_dir)
        dev = self.device
        use_half = self.fp16

        def semantic_fn(waves_16k):
            ori_list = [waves_16k[b].cpu().numpy() for b in range(len(waves_16k))]
            inputs = whisper_feat_ext(
                ori_list,
                return_tensors="pt",
                return_attention_mask=True,
                sampling_rate=16000,
            )
            feats = whisper_model._mask_input_features(
                inputs.input_features, attention_mask=inputs.attention_mask
            ).to(dev)
            if use_half:
                feats = feats.half()
            with torch.no_grad():
                outputs = whisper_model.encoder(
                    feats,
                    head_mask=None,
                    output_attentions=False,
                    output_hidden_states=False,
                    return_dict=True,
                )
            s_ori = outputs.last_hidden_state.to(torch.float32)
            s_ori = s_ori[:, : waves_16k.size(-1) // 320 + 1]
            return s_ori

        self.semantic_fn = semantic_fn

        spect = config["preprocess_params"]["spect_params"]
        mel_args = {
            "n_fft": spect["n_fft"],
            "win_size": spect["win_length"],
            "hop_size": spect["hop_length"],
            "num_mels": spect["n_mels"],
            "sampling_rate": self.sr,
            "fmin": spect.get("fmin", 0),
            "fmax": None if spect.get("fmax", "None") == "None" else 8000,
            "center": False,
        }
        self.mel_fn = lambda x: mel_spectrogram(x, **mel_args)
        self.ready = True
        self._emit_progress(95, f"Seed-VC Local đã sẵn sàng trên {gpu_label}!")

    def prepare_reference(self, ref_wav_path: str):
        """Precompute original speaker voice timbre & style embedding ONCE per video."""
        import librosa
        import torch
        import torchaudio

        self.load()
        ref_np, _ = librosa.load(ref_wav_path, sr=self.sr)
        # Seed-VC optimal prompt length: 4..14s (longer uses more context & VRAM without quality gain)
        max_ref_samples = self.sr * 14
        if ref_np.size > max_ref_samples:
            ref_np = ref_np[:max_ref_samples]

        with torch.no_grad():
            ref_t = torch.tensor(ref_np, dtype=torch.float32, device=self.device).unsqueeze(0)
            ori_16k = torchaudio.functional.resample(ref_t, self.sr, 16000)
            s_ori = self.semantic_fn(ori_16k)
            self.mel2 = self.mel_fn(ref_t)
            t2_len = torch.LongTensor([self.mel2.size(2)]).to(self.device)

            feat2 = torchaudio.compliance.kaldi.fbank(
                ori_16k, num_mel_bins=80, dither=0, sample_frequency=16000
            )
            feat2 = feat2 - feat2.mean(dim=0, keepdim=True)
            self.style2 = self.campplus_model(feat2.unsqueeze(0))

            prompt_cond, _, _, _, _ = self.model.length_regulator(
                s_ori, ylens=t2_len, n_quantizers=3, f0=None
            )
            self.prompt_condition = prompt_cond

    def convert_samples(
        self,
        source_np_24k: np.ndarray,
        diffusion_steps: int = 20,
        inference_cfg_rate: float = 0.7,
    ) -> np.ndarray:
        """Convert 24kHz TTS speech into the target speaker's cloned voice, returning 24kHz float32 PCM."""
        import librosa
        import torch
        import torchaudio

        if source_np_24k.size < 400:
            return source_np_24k

        src_sr_np = librosa.resample(source_np_24k, orig_sr=SAMPLE_RATE, target_sr=self.sr)
        # Pad ultra-short utterances (<0.45s) so n_fft=1024 mel_spectrogram never crashes or distorts
        min_samples = int(self.sr * 0.45)
        padded_short = False
        if src_sr_np.size < min_samples:
            src_sr_np = np.pad(src_sr_np, (0, min_samples - src_sr_np.size), mode="constant")
            padded_short = True
        with torch.no_grad():
            src_t = torch.tensor(src_sr_np, dtype=torch.float32, device=self.device).unsqueeze(0)
            waves_16k = torchaudio.functional.resample(src_t, self.sr, 16000)

            if waves_16k.size(-1) <= 16000 * 30:
                s_alt = self.semantic_fn(waves_16k)
            else:
                ov = 5
                s_list = []
                buf = None
                pos = 0
                while pos < waves_16k.size(-1):
                    if buf is None:
                        ch = waves_16k[:, pos : pos + 16000 * 30]
                    else:
                        ch = torch.cat([buf, waves_16k[:, pos : pos + 16000 * (30 - ov)]], dim=-1)
                    s_part = self.semantic_fn(ch)
                    s_list.append(s_part if pos == 0 else s_part[:, 50 * ov :])
                    buf = ch[:, -16000 * ov :]
                    pos += 30 * 16000 if pos == 0 else ch.size(-1) - 16000 * ov
                s_alt = torch.cat(s_list, dim=1)

            mel = self.mel_fn(src_t)
            t_len = torch.LongTensor([mel.size(2)]).to(self.device)
            cond, _, _, _, _ = self.model.length_regulator(s_alt, ylens=t_len, n_quantizers=3, f0=None)

            max_src_win = max(64, self.max_context_window - self.mel2.size(2))
            processed = 0
            chunks = []
            prev_chunk = None

            def crossfade(c1, c2, ov_len):
                fade_out = np.cos(np.linspace(0, np.pi / 2, ov_len, dtype=np.float32)) ** 2
                fade_in = np.cos(np.linspace(np.pi / 2, 0, ov_len, dtype=np.float32)) ** 2
                c2 = c2.copy()
                c2[:ov_len] = c2[:ov_len] * fade_in + c1[-ov_len:] * fade_out
                return c2

            while processed < cond.size(1):
                chunk_cond = cond[:, processed : processed + max_src_win]
                is_last = processed + max_src_win >= cond.size(1)
                cat_cond = torch.cat([self.prompt_condition, chunk_cond], dim=1)
                with torch.autocast(
                    device_type=self.device.type,
                    dtype=torch.float16 if self.fp16 else torch.float32,
                ):
                    vc_target = self.model.cfm.inference(
                        cat_cond,
                        torch.LongTensor([cat_cond.size(1)]).to(self.device),
                        self.mel2,
                        self.style2,
                        None,
                        int(diffusion_steps),
                        inference_cfg_rate=float(inference_cfg_rate),
                    )
                    vc_target = vc_target[:, :, self.mel2.size(-1) :]
                vc_wave = self.vocoder_fn(vc_target.float()).squeeze()
                if vc_wave.ndim == 0:
                    vc_wave = vc_wave.unsqueeze(0)
                wave_np = vc_wave.cpu().numpy().astype(np.float32)

                if processed == 0:
                    if is_last:
                        chunks.append(wave_np)
                        break
                    chunks.append(wave_np[: -self.overlap_wave_len])
                    prev_chunk = wave_np[-self.overlap_wave_len :]
                elif is_last:
                    chunks.append(crossfade(prev_chunk, wave_np, min(self.overlap_wave_len, wave_np.size, prev_chunk.size)))
                    break
                else:
                    merged = crossfade(prev_chunk, wave_np[: -self.overlap_wave_len], min(self.overlap_wave_len, prev_chunk.size))
                    chunks.append(merged)
                    prev_chunk = wave_np[-self.overlap_wave_len :]
                processed += max(1, vc_target.size(2) - self.overlap_frame_len)

            out_sr_np = np.concatenate(chunks) if chunks else src_sr_np

        if self.sr != SAMPLE_RATE:
            out_24k = librosa.resample(out_sr_np, orig_sr=self.sr, target_sr=SAMPLE_RATE)
        else:
            out_24k = out_sr_np
        out_24k = out_24k.astype(np.float32)
        if padded_short:
            out_24k = trim_silence(out_24k, threshold=0.008, pad_sec=0.03)
        return out_24k


def cmd_download_vc_models(models_dir: str):
    def cb(pct, msg):
        emit({"type": "progress", "percent": pct, "message": msg})

    conv = SeedVCConverter(models_dir=models_dir, progress_cb=cb)
    conv.load()
    emit({"type": "result", "ok": True, "seedVcModelsReady": True})


# ============================================================
# CLOUD API CROSS-LINGUAL VOICE CLONING (FISH AUDIO & ELEVENLABS)
# ============================================================

def fish_audio_tts_sync(text: str, ref_bytes: bytes, api_key: str, model: str, out_mp3: str):
    if not api_key or not api_key.strip():
        raise RuntimeError(
            "Chưa nhập Fish Audio API Key. Hãy mở Cài đặt AI -> Clone giọng API để dán key (hoặc chọn Clone Local GPU RTX miễn phí 100%)."
        )
    import ormsgpack

    payload = {
        "text": text,
        "format": "mp3",
        "mp3_bitrate": 128,
        "normalize": True,
        "latency": "normal",
        "references": [{"audio": ref_bytes, "text": ""}],
    }
    body = ormsgpack.packb(payload)
    req = urllib.request.Request(
        "https://api.fish.audio/v1/tts",
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key.strip()}",
            "Content-Type": "application/msgpack",
            "model": (model or "s2.1-pro-free").strip(),
        },
    )
    last_err = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = resp.read()
                if len(data) < 256:
                    raise RuntimeError("Fish Audio trả về file âm thanh quá ngắn.")
                with open(out_mp3, "wb") as f:
                    f.write(data)
                return True
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            if e.code in (401, 403):
                raise RuntimeError(f"Fish Audio API Key không hợp lệ hoặc hết quyền ({e.code}). Hãy kiểm tra lại trong Cài đặt AI.")
            if e.code == 402:
                raise RuntimeError("Tài khoản Fish Audio đã hết credit (402). Hãy thử model 's2.1-pro-free' hoặc chuyển sang Clone Local GPU RTX miễn phí!")
            if e.code == 429 and attempt < 2:
                time.sleep(2.5 * (attempt + 1))
                last_err = f"Fish Audio đang giới hạn tốc độ (429): {err_body[:160]}"
                continue
            raise RuntimeError(f"Fish Audio API lỗi ({e.code}): {err_body[:240]}")
        except Exception as e:
            last_err = e
            if attempt < 2:
                time.sleep(1.2 * (attempt + 1))
                continue
            raise RuntimeError(f"Fish Audio lỗi kết nối: {last_err}")
    raise RuntimeError(str(last_err or "Fish Audio thất bại."))


def _build_multipart(fields: dict, files: list):
    boundary = f"----SubVietBoundary{int(time.time() * 1000)}"
    chunks = []
    for k, v in fields.items():
        chunks.append(f"--{boundary}\r\n".encode())
        chunks.append(f'Content-Disposition: form-data; name="{k}"\r\n\r\n'.encode())
        chunks.append(f"{v}\r\n".encode("utf-8"))
    for field_name, filename, content_type, data in files:
        chunks.append(f"--{boundary}\r\n".encode())
        chunks.append(
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode()
        )
        chunks.append(f"Content-Type: {content_type}\r\n\r\n".encode())
        chunks.append(data)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode())
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def elevenlabs_create_temp_voice(ref_wav_path: str, api_key: str) -> str:
    if not api_key or not api_key.strip():
        raise RuntimeError(
            "Chưa nhập ElevenLabs API Key. Hãy mở Cài đặt AI -> Clone giọng API để dán key (hoặc chọn Fish Audio / Clone Local GPU RTX)."
        )
    with open(ref_wav_path, "rb") as f:
        wav_bytes = f.read()

    body, ctype = _build_multipart(
        fields={
            "name": f"SubVietTmp_{int(time.time())}",
            "remove_background_noise": "true",
        },
        files=[("files", "speaker_ref.wav", "audio/wav", wav_bytes)],
    )
    req = urllib.request.Request(
        "https://api.elevenlabs.io/v1/voices/add",
        data=body,
        method="POST",
        headers={
            "xi-api-key": api_key.strip(),
            "Content-Type": ctype,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            vid = data.get("voice_id")
            if not vid:
                raise RuntimeError("ElevenLabs không trả về voice_id.")
            return vid
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="ignore")
        if e.code in (401, 403):
            raise RuntimeError(
                f"ElevenLabs từ chối tạo giọng clone ({e.code}). Lưu ý: Gói ElevenLabs Free có thể không mở Instant Voice Cloning — hãy nâng cấp Starter hoặc dùng Fish Audio / Clone Local GPU RTX miễn phí! Chi tiết: {err_body[:180]}"
            )
        raise RuntimeError(f"ElevenLabs tạo giọng mẫu lỗi ({e.code}): {err_body[:240]}")


def elevenlabs_delete_voice(voice_id: str, api_key: str):
    if not voice_id or not api_key:
        return
    try:
        req = urllib.request.Request(
            f"https://api.elevenlabs.io/v1/voices/{voice_id}",
            method="DELETE",
            headers={"xi-api-key": api_key.strip()},
        )
        with urllib.request.urlopen(req, timeout=15):
            pass
    except Exception:
        pass


def elevenlabs_tts_sync(text: str, voice_id: str, api_key: str, model_id: str, out_mp3: str):
    payload = json.dumps(
        {
            "text": text,
            "model_id": (model_id or "eleven_multilingual_v2").strip(),
            "voice_settings": {
                "stability": 0.48,
                "similarity_boost": 0.85,
                "style": 0.2,
                "use_speaker_boost": True,
            },
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128",
        data=payload,
        method="POST",
        headers={
            "xi-api-key": api_key.strip(),
            "Content-Type": "application/json",
            "Accept": "audio/mpeg",
        },
    )
    last_err = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = resp.read()
                if len(data) < 256:
                    raise RuntimeError("ElevenLabs trả về âm thanh rỗng.")
                with open(out_mp3, "wb") as f:
                    f.write(data)
                return True
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            if e.code == 429 and attempt < 2:
                time.sleep(2.5 * (attempt + 1))
                last_err = err_body[:160]
                continue
            raise RuntimeError(f"ElevenLabs TTS lỗi ({e.code}): {err_body[:240]}")
        except Exception as e:
            last_err = e
            if attempt < 2:
                time.sleep(1.2 * (attempt + 1))
                continue
            raise RuntimeError(f"ElevenLabs lỗi kết nối: {last_err}")
    raise RuntimeError(str(last_err or "ElevenLabs thất bại."))


# ============================================================
# HELPER: RESOLVE PRESET & BASE TTS VOICE
# ============================================================

def resolve_preset(preset_id: str, target_lang: str) -> dict:
    lang = "en" if str(target_lang or "vi").lower().startswith("en") else "vi"
    if preset_id in VOICE_PRESETS and VOICE_PRESETS[preset_id]["lang"] == lang:
        return VOICE_PRESETS[preset_id]
    # Auto-map between vi and en equivalents
    if lang == "en" and not str(preset_id).startswith("en_"):
        mapped = f"en_{preset_id}"
        if mapped in VOICE_PRESETS:
            return VOICE_PRESETS[mapped]
        return VOICE_PRESETS["en_male_mc"]
    if lang == "vi" and str(preset_id).startswith("en_"):
        mapped = str(preset_id)[3:]
        if mapped in VOICE_PRESETS:
            return VOICE_PRESETS[mapped]
        return VOICE_PRESETS["male_mc"]
    return VOICE_PRESETS["en_male_mc" if lang == "en" else "male_mc"]


def get_neutral_base_voice(target_lang: str, gender_hint: str = "male") -> str:
    if target_lang == "en":
        return "en-US-AvaNeural" if gender_hint == "female" else "en-US-AndrewNeural"
    return "vi-VN-HoaiMyNeural" if gender_hint == "female" else "vi-VN-NamMinhNeural"


# ============================================================
# COMMAND: PREVIEW (AUDITION PRESET / CLONE LOCAL / CLONE API)
# ============================================================

async def cmd_preview(args, job: dict):
    target_lang = "en" if str(job.get("targetLang", "vi")).lower().startswith("en") else "vi"
    voice_mode = str(job.get("voiceMode", "preset"))
    preset_id = str(job.get("preset") or args.preset or ("en_male_mc" if target_lang == "en" else "male_mc"))
    preset = resolve_preset(preset_id, target_lang)
    rate_offset = int(job.get("rateOffset", args.rate_offset or 0))
    pitch_offset = int(job.get("pitchOffset", args.pitch_offset or 0))
    text = str(job.get("text") or args.text or "").strip() or preset["sample"]

    with tempfile.TemporaryDirectory(prefix="subviet-prev-") as tmp:
        if voice_mode == "preset":
            raw_mp3 = os.path.join(tmp, "raw.mp3")
            await synth_edge_tts(
                text,
                preset["voice"],
                preset["rate"] + rate_offset,
                preset["pitch"] + pitch_offset,
                raw_mp3,
                ffmpeg_bin=args.ffmpeg,
                target_lang=target_lang,
                allow_alt_voice=False,
                gender_hint=preset.get("gender", "male"),
            )
            cmd = [args.ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", raw_mp3]
            if preset.get("eq"):
                cmd += ["-af", preset["eq"]]
            cmd += ["-c:a", "libmp3lame", "-b:a", "160k", args.output]
            proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if proc.returncode != 0:
                shutil.copy2(raw_mp3, args.output)

        elif voice_mode == "clone_local":
            ref_wav = os.path.join(tmp, "speaker_ref.wav")
            emit({"type": "progress", "percent": 10, "message": "Đang trích 10s giọng gốc của nhân vật trong video..."})
            extract_reference_wav(
                args.ffmpeg,
                job.get("videoPath", ""),
                ref_wav,
                entries=job.get("entries") or [],
                custom_start=job.get("cloneRefStart"),
                custom_end=job.get("cloneRefEnd"),
            )
            raw_mp3 = os.path.join(tmp, "base_tts.mp3")
            base_voice = get_neutral_base_voice(target_lang, preset.get("gender", "male"))
            emit({"type": "progress", "percent": 25, "message": "Đang tạo giọng chuẩn phát âm làm nền cho Seed-VC..."})
            await synth_edge_tts(
                text,
                base_voice,
                rate_offset,
                0,
                raw_mp3,
                ffmpeg_bin=args.ffmpeg,
                target_lang=target_lang,
                allow_alt_voice=True,
                gender_hint=preset.get("gender", "male"),
            )
            src_pcm = decode_audio_to_pcm_f32(args.ffmpeg, raw_mp3)

            conv = SeedVCConverter(
                models_dir=job.get("modelsDir") or "models",
                progress_cb=lambda p, m: emit({"type": "progress", "percent": min(85, 25 + int(p * 0.55)), "message": m}),
            )
            conv.prepare_reference(ref_wav)
            emit({"type": "progress", "percent": 86, "message": "Seed-VC GPU đang phủ chất giọng gốc của nhân vật lên câu thoại..."})
            cloned_pcm = conv.convert_samples(src_pcm, diffusion_steps=int(job.get("cloneDiffusionSteps", 20)))
            encode_pcm_to_mp3(args.ffmpeg, cloned_pcm, SAMPLE_RATE, args.output)

        elif voice_mode == "clone_api":
            ref_wav = os.path.join(tmp, "speaker_ref.wav")
            emit({"type": "progress", "percent": 15, "message": "Đang trích 10s giọng gốc để gửi Clone API (giữ accent)..."})
            extract_reference_wav(
                args.ffmpeg,
                job.get("videoPath", ""),
                ref_wav,
                entries=job.get("entries") or [],
                custom_start=job.get("cloneRefStart"),
                custom_end=job.get("cloneRefEnd"),
            )
            provider = str(job.get("cloneApiProvider", "fish"))
            if provider == "elevenlabs":
                emit({"type": "progress", "percent": 45, "message": "ElevenLabs đang tạo bản clone giọng gốc & đọc thử..."})
                vid = elevenlabs_create_temp_voice(ref_wav, job.get("elevenlabsApiKey", ""))
                try:
                    elevenlabs_tts_sync(text, vid, job.get("elevenlabsApiKey", ""), job.get("elevenlabsModel", "eleven_multilingual_v2"), args.output)
                finally:
                    elevenlabs_delete_voice(vid, job.get("elevenlabsApiKey", ""))
            else:
                emit({"type": "progress", "percent": 45, "message": "Fish Audio đang clone chất giọng + accent gốc & đọc thử..."})
                with open(ref_wav, "rb") as f:
                    ref_bytes = f.read()
                fish_audio_tts_sync(text, ref_bytes, job.get("fishApiKey", ""), job.get("fishModel", "s2.1-pro-free"), args.output)
        else:
            raise RuntimeError(f"Chế độ giọng nói không hợp lệ: {voice_mode}")

    emit({"type": "result", "ok": True, "output": args.output, "preset": preset_id, "voiceMode": voice_mode})


# ============================================================
# COMMAND: FULL VIDEO DUBBING TIMELINE BUILDER
# ============================================================

async def cmd_dub(args, job: dict):
    target_lang = "en" if str(job.get("targetLang", "vi")).lower().startswith("en") else "vi"
    lang_label = "Tiếng Anh" if target_lang == "en" else "Tiếng Việt"
    voice_mode = str(job.get("voiceMode", "preset"))
    preset_id = str(job.get("preset") or args.preset or ("en_male_mc" if target_lang == "en" else "male_mc"))
    preset = resolve_preset(preset_id, target_lang)

    rate_offset = int(job.get("rateOffset", args.rate_offset or 0))
    pitch_offset = int(job.get("pitchOffset", args.pitch_offset or 0))
    auto_sync = bool(job.get("autoSync", args.auto_sync == "1"))

    base_rate = (preset["rate"] if voice_mode == "preset" else 0) + rate_offset
    base_pitch = (preset["pitch"] if voice_mode == "preset" else 0) + pitch_offset
    eq_filter = preset.get("eq", "") if voice_mode == "preset" else "highpass=f=75"

    with open(args.entries_json, "r", encoding="utf-8") as f:
        raw_entries = json.load(f)

    entries = [
        e
        for e in raw_entries
        if has_speakable_text(str(e.get("vietnamese") or e.get("original") or "").strip())
    ]
    entries.sort(key=lambda e: float(e.get("start", 0)))

    total = len(entries)
    if total == 0:
        raise RuntimeError(f"Không có câu thoại {lang_label} hợp lệ nào để tạo giọng lồng tiếng.")

    with tempfile.TemporaryDirectory(prefix="subviet-dub-") as tmp:
        clip_paths = [None] * total
        completed = 0
        failed_lines = 0
        last_emit = time.time()

        # --------------------------------------------------------
        # MODE A: PRESET NEURAL TTS (FREE EDGE TTS — VI & EN)
        # --------------------------------------------------------
        if voice_mode == "preset":
            emit(
                {
                    "type": "progress",
                    "percent": 2,
                    "message": f"Đang khởi tạo giọng {preset['label']} ({lang_label}) cho {total} câu thoại...",
                }
            )
            sem = asyncio.Semaphore(3)

            async def worker_preset(idx: int, entry: dict):
                nonlocal completed, failed_lines, last_emit
                text = str(entry.get("vietnamese") or entry.get("original") or "").strip()
                out_mp3 = os.path.join(tmp, f"line_{idx:05d}.mp3")

                start_s = max(0.0, float(entry.get("start", 0)))
                end_s = max(start_s + 0.4, float(entry.get("end", start_s + 1.5)))
                next_s = (
                    float(entries[idx + 1].get("start", end_s + 4.0))
                    if idx < total - 1
                    else max(float(args.duration or 0), end_s + 2.0)
                )
                slot_s = max(0.5, end_s - start_s)
                borrow_s = max(slot_s, min(next_s - start_s - 0.08, slot_s + 0.75))
                line_rate = compute_adaptive_neural_rate(text, slot_s, borrow_s, base_rate, auto_sync, target_lang)

                async with sem:
                    try:
                        ok = await synth_edge_tts(
                            text,
                            preset["voice"],
                            line_rate,
                            base_pitch,
                            out_mp3,
                            ffmpeg_bin=args.ffmpeg,
                            target_lang=target_lang,
                            allow_alt_voice=False,
                            gender_hint=preset.get("gender", "male"),
                        )
                        if ok:
                            clip_paths[idx] = out_mp3
                    except Exception:
                        failed_lines += 1
                    await asyncio.sleep(0.08)
                completed += 1
                now = time.time()
                if now - last_emit >= 0.3 or completed == total:
                    pct = int(min(72, max(4, round(4 + (completed / total) * 68))))
                    emit(
                        {
                            "type": "progress",
                            "percent": pct,
                            "message": f"Đang tổng hợp giọng {lang_label} ({completed}/{total} câu)...",
                        }
                    )
                    last_emit = now

            await asyncio.gather(*(worker_preset(i, e) for i, e in enumerate(entries)))
            if not any(clip_paths):
                raise RuntimeError("Không thể kết nối dịch vụ giọng đọc Edge TTS (kiểm tra kết nối mạng).")

        # --------------------------------------------------------
        # MODE B: LOCAL GPU VOICE CLONING (NEURAL TTS + SEED-VC)
        # --------------------------------------------------------
        elif voice_mode == "clone_local":
            ref_wav = os.path.join(tmp, "speaker_ref.wav")
            emit({"type": "progress", "percent": 3, "message": "Đang trích 10s giọng nói sạch của nhân vật gốc từ video..."})
            ref_s, ref_d = extract_reference_wav(
                args.ffmpeg,
                job.get("videoPath", ""),
                ref_wav,
                entries=entries,
                custom_start=job.get("cloneRefStart"),
                custom_end=job.get("cloneRefEnd"),
            )

            # Stage B1: Fast parallel Edge TTS for clean VI/EN pronunciation
            emit(
                {
                    "type": "progress",
                    "percent": 6,
                    "message": f"Đã trích mẫu giọng gốc ({ref_s:.1f}s–{ref_s + ref_d:.1f}s). Đang đọc nền {lang_label} chuẩn phát âm...",
                }
            )
            base_voice = get_neutral_base_voice(target_lang, preset.get("gender", "male"))
            raw_mp3s = [None] * total
            sem = asyncio.Semaphore(3)

            async def worker_base_tts(idx: int, entry: dict):
                nonlocal completed, last_emit
                text = str(entry.get("vietnamese") or entry.get("original") or "").strip()
                out_mp3 = os.path.join(tmp, f"base_{idx:05d}.mp3")
                start_s = max(0.0, float(entry.get("start", 0)))
                end_s = max(start_s + 0.4, float(entry.get("end", start_s + 1.5)))
                next_s = (
                    float(entries[idx + 1].get("start", end_s + 4.0))
                    if idx < total - 1
                    else max(float(args.duration or 0), end_s + 2.0)
                )
                slot_s = max(0.5, end_s - start_s)
                borrow_s = max(slot_s, min(next_s - start_s - 0.08, slot_s + 0.75))
                line_rate = compute_adaptive_neural_rate(text, slot_s, borrow_s, base_rate, auto_sync, target_lang)
                async with sem:
                    try:
                        if await synth_edge_tts(
                            text,
                            base_voice,
                            line_rate,
                            0,
                            out_mp3,
                            ffmpeg_bin=args.ffmpeg,
                            target_lang=target_lang,
                            allow_alt_voice=True,
                            gender_hint=preset.get("gender", "male"),
                        ):
                            raw_mp3s[idx] = out_mp3
                    except Exception:
                        pass
                    await asyncio.sleep(0.08)
                completed += 1
                now = time.time()
                if now - last_emit >= 0.35 or completed == total:
                    pct = int(min(26, round(6 + (completed / total) * 20)))
                    emit({"type": "progress", "percent": pct, "message": f"Đang tạo giọng nền {lang_label} ({completed}/{total} câu)..."})
                    last_emit = now

            await asyncio.gather(*(worker_base_tts(i, e) for i, e in enumerate(entries)))
            if not any(raw_mp3s):
                raise RuntimeError("Không thể tạo giọng nền TTS cho bước Voice Cloning (kiểm tra kết nối mạng).")

            # Stage B2: Load Seed-VC on RTX 5050 CUDA & convert each line to original speaker's voice!
            conv = SeedVCConverter(
                models_dir=job.get("modelsDir") or "models",
                progress_cb=lambda p, m: emit({"type": "progress", "percent": min(38, 26 + int(p * 0.12)), "message": m}),
            )
            conv.prepare_reference(ref_wav)
            diff_steps = int(job.get("cloneDiffusionSteps", 20))
            dev_tag = "GPU CUDA" if conv.device.type == "cuda" else "CPU"
            last_vc_emit = 0.0

            import torch

            for idx, raw_mp3 in enumerate(raw_mp3s):
                if not raw_mp3 or not os.path.exists(raw_mp3):
                    continue
                src_pcm = decode_audio_to_pcm_f32(args.ffmpeg, raw_mp3)
                src_pcm = trim_silence(src_pcm)
                if src_pcm.size < 400:
                    continue
                try:
                    vc_pcm = conv.convert_samples(src_pcm, diffusion_steps=diff_steps)
                    out_wav = os.path.join(tmp, f"vc_{idx:05d}.wav")
                    write_wav_16bit(out_wav, vc_pcm, sr=SAMPLE_RATE)
                    clip_paths[idx] = out_wav
                except Exception:
                    clip_paths[idx] = raw_mp3

                if conv.device.type == "cuda" and (idx + 1) % 25 == 0:
                    torch.cuda.empty_cache()

                now = time.time()
                if now - last_vc_emit >= 0.35 or idx == total - 1:
                    pct = int(min(74, round(38 + ((idx + 1) / total) * 36)))
                    emit(
                        {
                            "type": "progress",
                            "percent": pct,
                            "message": f"Seed-VC ({dev_tag}) đang clone chất giọng gốc ({idx + 1}/{total} câu)...",
                        }
                    )
                    last_vc_emit = now

        # --------------------------------------------------------
        # MODE C: CLOUD API VOICE CLONING (FISH AUDIO / ELEVENLABS)
        # --------------------------------------------------------
        elif voice_mode == "clone_api":
            provider = str(job.get("cloneApiProvider", "fish"))
            ref_wav = os.path.join(tmp, "speaker_ref.wav")
            emit({"type": "progress", "percent": 4, "message": "Đang trích 10s giọng nói gốc của nhân vật từ video..."})
            ref_s, ref_d = extract_reference_wav(
                args.ffmpeg,
                job.get("videoPath", ""),
                ref_wav,
                entries=entries,
                custom_start=job.get("cloneRefStart"),
                custom_end=job.get("cloneRefEnd"),
            )

            if provider == "elevenlabs":
                api_key = job.get("elevenlabsApiKey", "")
                model_id = job.get("elevenlabsModel", "eleven_multilingual_v2")
                emit(
                    {
                        "type": "progress",
                        "percent": 10,
                        "message": f"Đang tải mẫu giọng ({ref_s:.1f}s–{ref_s + ref_d:.1f}s) lên ElevenLabs để clone giữ accent...",
                    }
                )
                voice_id = elevenlabs_create_temp_voice(ref_wav, api_key)
                try:
                    for idx, entry in enumerate(entries):
                        text = str(entry.get("vietnamese") or entry.get("original") or "").strip()
                        out_mp3 = os.path.join(tmp, f"el_{idx:05d}.mp3")
                        elevenlabs_tts_sync(text, voice_id, api_key, model_id, out_mp3)
                        clip_paths[idx] = out_mp3
                        pct = int(min(74, round(12 + ((idx + 1) / total) * 62)))
                        emit(
                            {
                                "type": "progress",
                                "percent": pct,
                                "message": f"ElevenLabs đang clone giọng & accent gốc sang {lang_label} ({idx + 1}/{total} câu)...",
                            }
                        )
                finally:
                    elevenlabs_delete_voice(voice_id, api_key)
            else:
                api_key = job.get("fishApiKey", "")
                fish_model = job.get("fishModel", "s2.1-pro-free")
                with open(ref_wav, "rb") as f:
                    ref_bytes = f.read()
                emit(
                    {
                        "type": "progress",
                        "percent": 10,
                        "message": f"Fish Audio ({fish_model}) đang clone giọng & accent gốc ({ref_s:.1f}s–{ref_s + ref_d:.1f}s)...",
                    }
                )
                for idx, entry in enumerate(entries):
                    text = str(entry.get("vietnamese") or entry.get("original") or "").strip()
                    out_mp3 = os.path.join(tmp, f"fish_{idx:05d}.mp3")
                    fish_audio_tts_sync(text, ref_bytes, api_key, fish_model, out_mp3)
                    clip_paths[idx] = out_mp3
                    pct = int(min(74, round(12 + ((idx + 1) / total) * 62)))
                    emit(
                        {
                            "type": "progress",
                            "percent": pct,
                            "message": f"Fish Audio đang clone giọng & accent sang {lang_label} ({idx + 1}/{total} câu)...",
                        }
                    )
        else:
            raise RuntimeError(f"Chế độ giọng nói không hợp lệ: {voice_mode}")

        # --------------------------------------------------------
        # TIMELINE ASSEMBLY (SHARED ACROSS ALL 3 VOICE MODES)
        # --------------------------------------------------------
        emit(
            {
                "type": "progress",
                "percent": 76,
                "message": f"Đang căn chỉnh nhịp thoại tự nhiên & ghép bản lồng tiếng {lang_label}...",
            }
        )

        max_end = max(float(args.duration or 0), max(float(e.get("end", 0)) for e in entries) + 2.0)
        total_samples = int(np.ceil((max_end + 3.0) * SAMPLE_RATE))
        timeline = np.zeros(total_samples, dtype=np.float32)

        cursor_sample = 0
        last_emit = time.time()

        for i, entry in enumerate(entries):
            clip = clip_paths[i]
            if not clip or not os.path.exists(clip):
                continue

            start_sec = max(0.0, float(entry.get("start", 0)))
            end_sec = max(start_sec + 0.4, float(entry.get("end", start_sec + 1.5)))
            next_start_sec = (
                float(entries[i + 1].get("start", end_sec + 5.0))
                if i < total - 1
                else max_end
            )

            orig_slot_sec = max(0.45, end_sec - start_sec)
            free_window_sec = max(
                orig_slot_sec,
                min(next_start_sec - start_sec - 0.06, orig_slot_sec + 0.90),
            )
            free_window_sec = max(0.45, free_window_sec)

            # Apply user rate_offset gently in clone_api mode (preset & clone_local already bake rate into neural TTS)
            base_api_tempo = (
                max(0.85, min(1.20, 1.0 + (rate_offset / 100.0)))
                if voice_mode == "clone_api" and abs(rate_offset) >= 2
                else 1.0
            )
            samples = decode_audio_to_pcm_f32(args.ffmpeg, clip, eq_filter=eq_filter, tempo=base_api_tempo)
            samples = trim_silence(samples)
            if samples.size == 0:
                continue

            clip_sec = samples.size / SAMPLE_RATE
            if auto_sync:
                if clip_sec > free_window_sec * 1.05:
                    needed_tempo = min(1.20, clip_sec / free_window_sec)
                    if needed_tempo > 1.03:
                        sped = decode_audio_to_pcm_f32(
                            args.ffmpeg, clip, eq_filter=eq_filter, tempo=needed_tempo
                        )
                        sped = trim_silence(sped)
                        if sped.size > 0:
                            samples = sped
                            clip_sec = samples.size / SAMPLE_RATE
                elif orig_slot_sec >= 2.2 and clip_sec < orig_slot_sec * 0.65:
                    relaxed_tempo = max(0.92, clip_sec / (orig_slot_sec * 0.76))
                    if relaxed_tempo < 0.97:
                        slowed = decode_audio_to_pcm_f32(
                            args.ffmpeg, clip, eq_filter=eq_filter, tempo=relaxed_tempo
                        )
                        slowed = trim_silence(slowed)
                        if slowed.size > 0:
                            samples = slowed
                            clip_sec = samples.size / SAMPLE_RATE

            samples = apply_fade(samples, fade_ms=14)

            target_start_sec = start_sec
            if clip_sec < orig_slot_sec * 0.82:
                slack = orig_slot_sec - clip_sec
                target_start_sec = start_sec + min(0.42, slack * 0.36)
            elif clip_sec > orig_slot_sec and start_sec > 0.15:
                cursor_sec = cursor_sample / SAMPLE_RATE
                if cursor_sec + 0.08 < start_sec:
                    lead = min(0.12, start_sec - cursor_sec - 0.08)
                    target_start_sec = max(0.0, start_sec - lead)

            target_start = int(round(target_start_sec * SAMPLE_RATE))
            if target_start < cursor_sample:
                shift_limit = int(0.45 * SAMPLE_RATE)
                if cursor_sample - target_start <= shift_limit:
                    target_start = cursor_sample + int(0.04 * SAMPLE_RATE)

            needed_len = target_start + samples.size
            if needed_len > timeline.size:
                pad_arr = np.zeros(needed_len - timeline.size + SAMPLE_RATE, dtype=np.float32)
                timeline = np.concatenate([timeline, pad_arr])

            timeline[target_start : target_start + samples.size] += samples
            cursor_sample = max(cursor_sample, target_start + samples.size)

            now = time.time()
            if now - last_emit >= 0.35 or i == total - 1:
                pct = int(min(96, round(76 + ((i + 1) / total) * 20)))
                emit(
                    {
                        "type": "progress",
                        "percent": pct,
                        "message": f"Đang ghép nhịp lồng tiếng {lang_label} ({i + 1}/{total} câu)...",
                    }
                )
                last_emit = now

        final_len = max(
            int(round(float(args.duration or 0) * SAMPLE_RATE)),
            min(timeline.size, cursor_sample + int(0.25 * SAMPLE_RATE)),
        )
        write_wav_16bit(args.output, timeline[:final_len])

    emit(
        {
            "type": "result",
            "ok": True,
            "output": args.output,
            "lines": total,
            "preset": preset_id,
            "voiceMode": voice_mode,
            "targetLang": target_lang,
        }
    )


def main():
    parser = argparse.ArgumentParser(description="GHSub Studio Multilingual AI Dubbing & Voice Cloning Worker")
    parser.add_argument("--list-presets", action="store_true")
    parser.add_argument("--vc-status", action="store_true")
    parser.add_argument("--download-vc-models", action="store_true")
    parser.add_argument("--preview", action="store_true")
    parser.add_argument("--dub", action="store_true")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--models-dir", default="models")
    parser.add_argument("--job-json", default="")
    parser.add_argument("--preset", default="male_mc")
    parser.add_argument("--rate-offset", type=int, default=0)
    parser.add_argument("--pitch-offset", type=int, default=0)
    parser.add_argument("--text", default="")
    parser.add_argument("--entries-json", default="")
    parser.add_argument("--duration", type=float, default=0.0)
    parser.add_argument("--auto-sync", default="1")
    parser.add_argument("--output", default="")

    args = parser.parse_args()

    job = {}
    if args.job_json and os.path.exists(args.job_json):
        with open(args.job_json, "r", encoding="utf-8") as f:
            job = json.load(f)

    try:
        if args.list_presets:
            emit({"type": "result", "ok": True, "presets": VOICE_PRESETS})
        elif args.vc_status:
            cmd_vc_status(args.models_dir)
        elif args.download_vc_models:
            cmd_download_vc_models(args.models_dir)
        elif args.preview:
            asyncio.run(cmd_preview(args, job))
        elif args.dub:
            asyncio.run(cmd_dub(args, job))
        else:
            parser.print_help()
    except Exception as e:
        emit({"type": "error", "message": str(e)})
        sys.stderr.write(f"ERROR: {e}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
