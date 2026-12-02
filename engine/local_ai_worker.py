#!/usr/bin/env python3
"""
GHSub Studio - Local AI Worker (100% Free, Zero API Key)
Provides:
  1. --detect-hardsub : Pixel-accurate Hardsub detection & bounding box via RapidOCR (ONNX)
  2. --ocr-video      : Timed hardsub extraction from video ROI via RapidOCR + change detection
  3. --transcribe     : Offline speech-to-text with timestamps via faster-whisper
  4. --translate-free : Zero-key free translation fallback via deep-translator
"""

import argparse
import difflib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import cv2
import numpy as np


def emit(payload: dict):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def guess_language_from_text(text: str) -> str:
    if not text:
        return "Không rõ"
    if re.search(r"[\u3040-\u30ff]", text):
        return "Tiếng Nhật"
    if re.search(r"[\uac00-\ud7af]", text):
        return "Tiếng Hàn"
    if re.search(r"[\u4e00-\u9fff]", text):
        return "Tiếng Trung"
    if re.search(r"[\u0e00-\u0e7f]", text):
        return "Tiếng Thái"
    if re.search(r"[\u0400-\u04ff]", text):
        return "Tiếng Nga"
    if re.search(r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]", text, re.I):
        return "Tiếng Việt"
    if re.search(r"[A-Za-z]{3,}", text):
        return "Tiếng Anh / Latin"
    return "Ngoại ngữ"


def get_ocr_engine():
    from rapidocr_onnxruntime import RapidOCR

    return RapidOCR()


def extract_bottom_subtitle_boxes(ocr, img_bgr: np.ndarray):
    """Run RapidOCR on the bottom 45% of the frame and filter out corner watermarks."""
    h, w = img_bgr.shape[:2]
    y_start = int(h * 0.52)
    crop = img_bgr[y_start:h, 0:w]

    result, _ = ocr(crop)
    if not result:
        return []

    kept = []
    for item in result:
        box, text, score = item[0], str(item[1] or "").strip(), float(item[2] or 0.0)
        if score < 0.55 or len(text) < 2:
            continue
        # Ignore tiny corner watermarks / pure timestamps / social handles
        xs = [pt[0] for pt in box]
        ys = [pt[1] + y_start for pt in box]
        x1, x2 = min(xs) / w, max(xs) / w
        y1, y2 = min(ys) / h, max(ys) / h
        cx = (x1 + x2) / 2.0
        bw = x2 - x1

        # Subtitles are generally centered horizontally (cx in 0.22..0.78) or span wide across center
        if not ((0.22 <= cx <= 0.78) or bw >= 0.35):
            continue
        # Ignore single-word @handles / watermark IDs at extreme bottom corners
        if re.match(r"^[@#]?\w{1,12}$", text) and (x1 > 0.75 or x2 < 0.25):
            continue

        kept.append(
            {
                "x1": x1,
                "y1": y1,
                "x2": x2,
                "y2": y2,
                "text": text,
                "score": score,
            }
        )
    return kept


def order_ocr_lines(items):
    """Group OCR boxes into horizontal lines (tolerance = 55% of box height) and sort left-to-right."""
    if not items:
        return []
    enriched = []
    for item in items:
        if isinstance(item, dict):
            y_mid = (item["y1"] + item["y2"]) / 2.0
            h = max(0.01, item["y2"] - item["y1"])
            x1 = item["x1"]
            text = item["text"]
        else:
            box, text, _ = item[0], str(item[1] or "").strip(), float(item[2] or 0.0)
            ys = [p[1] for p in box]
            xs = [p[0] for p in box]
            y_mid = (min(ys) + max(ys)) / 2.0
            h = max(4.0, max(ys) - min(ys))
            x1 = min(xs)
        enriched.append((y_mid, h, x1, text))

    enriched.sort(key=lambda t: t[0])
    rows = []
    for y_mid, h, x1, text in enriched:
        placed = False
        for row in rows:
            avg_y = sum(r[0] for r in row) / len(row)
            avg_h = sum(r[1] for r in row) / len(row)
            if abs(y_mid - avg_y) <= avg_h * 0.65:
                row.append((y_mid, h, x1, text))
                placed = True
                break
        if not placed:
            rows.append([(y_mid, h, x1, text)])

    out = []
    for row in rows:
        row.sort(key=lambda r: r[2])
        out.append(" ".join(r[3] for r in row))
    return out


def imread_unicode(file_path: str):
    """Unicode-safe image loader on Windows (handles Vietnamese folder/file names)."""
    try:
        data = np.fromfile(file_path, dtype=np.uint8)
        if data.size == 0:
            return None
        return cv2.imdecode(data, cv2.IMREAD_COLOR)
    except Exception:
        return None


def cmd_detect_hardsub(frames_json: str):
    frame_paths = json.loads(frames_json)
    ocr = get_ocr_engine()

    all_boxes = []
    frames_with_sub = 0
    sample_texts = []

    for fp in frame_paths:
        if not os.path.exists(fp):
            continue
        img = imread_unicode(fp)
        if img is None:
            continue
        boxes = extract_bottom_subtitle_boxes(ocr, img)
        if boxes:
            frames_with_sub += 1
            all_boxes.extend(boxes)
            line_text = " ".join(order_ocr_lines(boxes))
            sample_texts.append(line_text)

    total = max(1, len(frame_paths))
    # Require >= 2 frames with bottom text (when >= 3 sampled) to avoid false positives from 1-frame TV nameplates
    min_required = 2 if total >= 3 else 1
    has_hardsub = frames_with_sub >= min_required and (frames_with_sub / total >= 0.4)

    if has_hardsub and all_boxes:
        x1 = min(b["x1"] for b in all_boxes)
        y1 = min(b["y1"] for b in all_boxes)
        x2 = max(b["x2"] for b in all_boxes)
        y2 = max(b["y2"] for b in all_boxes)

        # Symmetrize width slightly around center and add protective padding for longer lines
        pad_x = 0.045
        pad_y = 0.022
        nx = max(0.02, min(0.20, x1 - pad_x))
        nx2 = min(0.98, max(0.80, x2 + pad_x))
        ny = max(0.50, y1 - pad_y)
        ny2 = min(0.985, y2 + pad_y)

        box = {
            "x": round(nx, 4),
            "y": round(ny, 4),
            "w": round(max(0.25, nx2 - nx), 4),
            "h": round(max(0.08, ny2 - ny), 4),
        }
        joined_sample = " | ".join(sample_texts[:2])
        lang = guess_language_from_text(" ".join(sample_texts))
        conf = round(min(0.99, 0.55 + 0.44 * (frames_with_sub / total)), 2)
        reason = f"RapidOCR phát hiện chữ phụ đề in cứng ({lang}) ở {frames_with_sub}/{total} khung hình mẫu."
    else:
        box = {"x": 0.06, "y": 0.78, "w": 0.88, "h": 0.16}
        joined_sample = ""
        lang = "Không rõ"
        conf = 0.1
        reason = "RapidOCR không thấy phụ đề in cứng ở phần dưới video."

    emit(
        {
            "type": "result",
            "ok": True,
            "hasHardsub": has_hardsub,
            "language": lang,
            "confidence": conf,
            "box": box,
            "hasBackgroundBar": False,
            "sampleText": joined_sample,
            "reason": reason,
        }
    )


def text_similarity(a: str, b: str) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def read_exact(stream, n: int) -> bytes:
    """Read exactly n bytes from a binary pipe until EOF (prevents premature break on partial Windows pipe reads)."""
    chunks = []
    remaining = n
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def cmd_detect_watermark(frames_json: str):
    """
    Auto-detect static corner watermarks / channel logos (Bilibili, CCTV, Douyin, TikTok, YouTube, etc.)
    using TWO complementary 100%-offline signals:
      1. Temporal Static Edge Persistence across sample frames (moving video disappears; static corner logo persists).
      2. Corner RapidOCR repetition across frames (catches text watermarks like '央视新闻 bilibili' or '@handle').
    Explicitly ignores the bottom-center subtitle zone so hardsubs are NEVER mistaken for watermarks.
    """
    frame_paths = json.loads(frames_json)
    imgs = []
    for fp in frame_paths:
        if os.path.exists(fp):
            im = imread_unicode(fp)
            if im is not None and im.size > 0:
                imgs.append(im)

    default_box = {"x": 0.74, "y": 0.03, "w": 0.23, "h": 0.08}
    if len(imgs) < 2:
        emit(
            {
                "type": "result",
                "ok": True,
                "hasWatermark": False,
                "corner": "top-right",
                "box": default_box,
                "boxes": [],
                "sampleText": "",
                "reason": "Không đủ khung hình mẫu để quét watermark.",
            }
        )
        return

    # Normalize all sample frames to identical (W, H) for pixel-wise temporal analysis
    base_h, base_w = imgs[0].shape[:2]
    norm_imgs = [
        im if (im.shape[0] == base_h and im.shape[1] == base_w) else cv2.resize(im, (base_w, base_h))
        for im in imgs
    ]

    # Define 4 corner search zones (normalized) — bottom zones stay strictly in outer corners away from centered hardsubs!
    corners = {
        "top-right": (0.55, 0.00, 1.00, 0.26),
        "top-left": (0.00, 0.00, 0.45, 0.26),
        "bottom-right": (0.72, 0.78, 1.00, 1.00),
        "bottom-left": (0.00, 0.78, 0.28, 1.00),
    }

    # --- Signal 1: Temporal static edge persistence ---
    mags = []
    grays = []
    for im in norm_imgs:
        g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32)
        grays.append(g)
        gx = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
        mags.append(cv2.magnitude(gx, gy))

    mag_stack = np.stack(mags, axis=0)
    gray_stack = np.stack(grays, axis=0)

    # 25th percentile edge magnitude: static logos persist across >=75% of frames; moving scenes drop to ~0
    p25_edge = np.percentile(mag_stack, 25, axis=0)
    gray_std = np.std(gray_stack, axis=0)
    # Require the scene itself to actually change overall (avoid flagging everything on a static-image video!)
    global_motion = float(np.median(gray_std))

    # --- Signal 2: Corner RapidOCR repetition across up to 4 frames ---
    ocr = get_ocr_engine()
    ocr_corner_hits = {k: [] for k in corners}
    ocr_frames = norm_imgs[:4] if len(norm_imgs) <= 4 else [norm_imgs[0], norm_imgs[len(norm_imgs)//3], norm_imgs[(2*len(norm_imgs))//3], norm_imgs[-1]]

    for f_idx, im in enumerate(ocr_frames):
        for cname, (cx1, cy1, cx2, cy2) in corners.items():
            px1, py1 = int(cx1 * base_w), int(cy1 * base_h)
            px2, py2 = int(cx2 * base_w), int(cy2 * base_h)
            crop = im[py1:py2, px1:px2]
            if crop.size == 0:
                continue
            try:
                res, _ = ocr(crop)
            except Exception:
                res = None
            if not res:
                continue
            for item in res:
                pts, txt, score = item[0], str(item[1] or "").strip(), float(item[2] or 0.0)
                if score < 0.50 or len(txt) < 2:
                    continue
                xs = [p[0] + px1 for p in pts]
                ys = [p[1] + py1 for p in pts]
                bx1, bx2 = min(xs) / base_w, max(xs) / base_w
                by1, by2 = min(ys) / base_h, max(ys) / base_h
                # Skip huge banners (>42% width or >16% height)
                if (bx2 - bx1) > 0.42 or (by2 - by1) > 0.16:
                    continue
                # In bottom corners, reject text clipped at the inner crop edge (that's a centered hardsub bleeding in!)
                if cname == "bottom-left" and bx2 >= (cx2 - 0.015):
                    continue
                if cname == "bottom-right" and bx1 <= (cx1 + 0.015):
                    continue
                ocr_corner_hits[cname].append(
                    {"frame": f_idx, "x1": bx1, "y1": by1, "x2": bx2, "y2": by2, "text": txt, "score": score}
                )

    detected_boxes = []

    for cname, (cx1, cy1, cx2, cy2) in corners.items():
        px1, py1 = int(cx1 * base_w), int(cy1 * base_h)
        px2, py2 = int(cx2 * base_w), int(cy2 * base_h)

        # Evaluate OCR persistence in this corner: require identical/similar static text across >= 2 frames
        hits = ocr_corner_hits[cname]
        per_frame_text = {}
        for h in hits:
            per_frame_text.setdefault(h["frame"], []).append(h["text"])
        frame_texts = [" ".join(v).strip() for v in per_frame_text.values() if v]
        has_repeated_text = False
        for i in range(len(frame_texts)):
            for j in range(i + 1, len(frame_texts)):
                if text_similarity(frame_texts[i], frame_texts[j]) >= 0.62:
                    has_repeated_text = True
                    break
            if has_repeated_text:
                break

        unique_ocr_frames = len(per_frame_text)
        ocr_box = None
        ocr_text = ""
        if unique_ocr_frames >= 2 and has_repeated_text:
            # Keep boxes consistent across frames
            ox1 = min(h["x1"] for h in hits)
            oy1 = min(h["y1"] for h in hits)
            ox2 = max(h["x2"] for h in hits)
            oy2 = max(h["y2"] for h in hits)
            if (ox2 - ox1) <= 0.44 and (oy2 - oy1) <= 0.18:
                ocr_box = (ox1, oy1, ox2, oy2)
                first_f = min(h["frame"] for h in hits)
                ocr_text = " ".join(h["text"] for h in hits if h["frame"] == first_f).strip()

        # Evaluate Temporal Static Edge persistence in this corner (catches graphic icons + logos with no text!)
        edge_box = None
        if global_motion >= 4.0:
            sub_edge = p25_edge[py1:py2, px1:px2]
            sub_std = gray_std[py1:py2, px1:px2]
            # Strong persistent edge with stable brightness (characteristic of overlaid watermarks)
            static_mask = ((sub_edge >= 55.0) & (sub_std <= 38.0)).astype(np.uint8) * 255
            k_dil = cv2.getStructuringElement(cv2.MORPH_RECT, (max(7, int(base_w * 0.015)), max(5, int(base_h * 0.014))))
            static_mask = cv2.morphologyEx(static_mask, cv2.MORPH_CLOSE, k_dil)
            static_mask = cv2.dilate(static_mask, k_dil, iterations=1)

            num_l, _labels, stats, _ = cv2.connectedComponentsWithStats(static_mask, connectivity=8)
            valid_rects = []
            for li in range(1, num_l):
                rx = stats[li, cv2.CC_STAT_LEFT]
                ry = stats[li, cv2.CC_STAT_TOP]
                rw = stats[li, cv2.CC_STAT_WIDTH]
                rh = stats[li, cv2.CC_STAT_HEIGHT]
                area = stats[li, cv2.CC_STAT_AREA]
                nw = rw / base_w
                nh = rh / base_h
                # Must look like a logo/badge (not 1px border line, not massive wall/background)
                if area < 90 or nw < 0.025 or nh < 0.018 or nw > 0.36 or nh > 0.16:
                    continue
                gx1, gy1, gx2, gy2 = (px1 + rx) / base_w, (py1 + ry) / base_h, (px1 + rx + rw) / base_w, (py1 + ry + rh) / base_h
                # Reject bottom-corner edge bleed touching inner boundary (centered hardsub line)
                if cname == "bottom-left" and gx2 >= (cx2 - 0.012):
                    continue
                if cname == "bottom-right" and gx1 <= (cx1 + 0.012):
                    continue
                valid_rects.append((gx1, gy1, gx2, gy2, area))

            if valid_rects:
                # Merge rects in the same corner that are reasonably close (e.g. icon + channel text)
                valid_rects.sort(key=lambda r: r[4], reverse=True)
                mx1, my1, mx2, my2, total_a = valid_rects[0]
                for rx1, ry1, rx2, ry2, ra in valid_rects[1:]:
                    # Merge if within 8% horizontally and overlapping/close vertically
                    if (
                        rx1 <= mx2 + 0.08
                        and rx2 >= mx1 - 0.08
                        and ry1 <= my2 + 0.04
                        and ry2 >= my1 - 0.04
                    ):
                        cand_w = max(mx2, rx2) - min(mx1, rx1)
                        cand_h = max(my2, ry2) - min(my1, ry1)
                        if cand_w <= 0.42 and cand_h <= 0.18:
                            mx1, my1, mx2, my2 = min(mx1, rx1), min(my1, ry1), max(mx2, rx2), max(my2, ry2)
                            total_a += ra
                edge_box = (mx1, my1, mx2, my2)

        # Fuse OCR + Edge detections cleanly
        fused = None
        conf = 0.0
        if ocr_box and edge_box:
            # If both found something in the same corner, union them (catches icon next to text!)
            ux1 = min(ocr_box[0], edge_box[0])
            uy1 = min(ocr_box[1], edge_box[1])
            ux2 = max(ocr_box[2], edge_box[2])
            uy2 = max(ocr_box[3], edge_box[3])
            if (ux2 - ux1) <= 0.44 and (uy2 - uy1) <= 0.20:
                fused = (ux1, uy1, ux2, uy2)
            else:
                fused = ocr_box
            conf = 0.95
        elif ocr_box:
            fused = ocr_box
            conf = 0.88 if unique_ocr_frames >= 3 else 0.78
        elif edge_box:
            fused = edge_box
            conf = 0.74

        if fused:
            pad_x = 0.016
            pad_y = 0.014
            fx1 = max(0.008, fused[0] - pad_x)
            fy1 = max(0.008, fused[1] - pad_y)
            fx2 = min(0.992, fused[2] + pad_x)
            fy2 = min(0.992, fused[3] + pad_y)
            detected_boxes.append(
                {
                    "corner": cname,
                    "x": round(fx1, 4),
                    "y": round(fy1, 4),
                    "w": round(max(0.05, fx2 - fx1), 4),
                    "h": round(max(0.035, fy2 - fy1), 4),
                    "confidence": conf,
                    "text": ocr_text,
                }
            )

    # Sort best watermark first (prefer OCR+edge confirmed & top corners)
    corner_priority = {"top-right": 3, "top-left": 2, "bottom-right": 1, "bottom-left": 0}
    detected_boxes.sort(key=lambda b: (b["confidence"], corner_priority.get(b["corner"], 0)), reverse=True)

    corner_names_vi = {
        "top-right": "góc trên phải",
        "top-left": "góc trên trái",
        "bottom-right": "góc dưới phải",
        "bottom-left": "góc dưới trái",
    }

    if detected_boxes:
        primary = detected_boxes[0]
        label_txt = f" ({primary['text']})" if primary.get("text") else ""
        extra = f" + {len(detected_boxes) - 1} vùng phụ" if len(detected_boxes) > 1 else ""
        reason = f"Phát hiện watermark ở {corner_names_vi.get(primary['corner'], primary['corner'])}{label_txt}{extra}."
        emit(
            {
                "type": "result",
                "ok": True,
                "hasWatermark": True,
                "corner": primary["corner"],
                "box": {"x": primary["x"], "y": primary["y"], "w": primary["w"], "h": primary["h"]},
                "boxes": detected_boxes,
                "sampleText": primary.get("text", ""),
                "reason": reason,
            }
        )
    else:
        emit(
            {
                "type": "result",
                "ok": True,
                "hasWatermark": False,
                "corner": "top-right",
                "box": default_box,
                "boxes": [],
                "sampleText": "",
                "reason": "Không phát hiện watermark cố định ở các góc (bạn vẫn có thể bật & kéo khung thủ công hoặc gắn logo ZuuSub).",
            }
        )


def cmd_render_watermark(
    text: str,
    style: str,
    width: int,
    height: int,
    size_scale: float,
    opacity: float,
    out_png: str,
):
    """Render a crisp 2x-supersampled anti-aliased RGBA PNG watermark badge (e.g. 'ZuuSub')."""
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

    label = str(text or "ZuuSub").strip() or "ZuuSub"
    op = max(0.15, min(1.0, float(opacity)))
    sc = max(0.6, min(2.0, float(size_scale)))

    # Scale font proportionally to video height (720p baseline = 26px)
    ref_h = max(360, int(height or 720))
    base_font_px = max(16, int(round((ref_h / 720.0) * 26.0 * sc)))
    SS = 2  # 2x supersampling for ultra-crisp anti-aliased curves & text
    font_px = base_font_px * SS

    font = None
    font_candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ]
    for fp in font_candidates:
        if os.path.exists(fp):
            try:
                font = ImageFont.truetype(fp, font_px)
                break
            except Exception:
                pass
    if font is None:
        font = ImageFont.load_default()

    # Measure text
    dummy = Image.new("RGBA", (10, 10), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dummy)
    tb = dd.textbbox((0, 0), label, font=font)
    tw = max(10, tb[2] - tb[0])
    th = max(10, tb[3] - tb[1])

    if style == "pill":
        dot_r = max(4, int(font_px * 0.16))
        dot_gap = int(font_px * 0.34)
        pad_x = int(font_px * 0.65)
        pad_y = int(font_px * 0.38)
        shadow_pad = 10 * SS
        box_w = pad_x * 2 + dot_r * 2 + dot_gap + tw
        box_h = pad_y * 2 + th
        img_w = box_w + shadow_pad * 2
        img_h = box_h + shadow_pad * 2

        img = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))

        # Soft ambient drop shadow
        sh = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sh)
        radius = box_h // 2
        sd.rounded_rectangle(
            [shadow_pad, shadow_pad + 3 * SS, shadow_pad + box_w, shadow_pad + box_h + 3 * SS],
            radius=radius,
            fill=(4, 8, 20, int(130 * op)),
        )
        sh = sh.filter(ImageFilter.GaussianBlur(radius=4 * SS))
        img = Image.alpha_composite(img, sh)

        # Frosted Midnight-Navy pill body + periwinkle border
        pill_layer = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        pd = ImageDraw.Draw(pill_layer)
        x0, y0, x1, y1 = shadow_pad, shadow_pad, shadow_pad + box_w, shadow_pad + box_h
        pd.rounded_rectangle(
            [x0, y0, x1, y1],
            radius=radius,
            fill=(14, 22, 42, int(204 * op)),
            outline=(169, 200, 255, int(165 * op)),
            width=max(2, SS),
        )
        # Periwinkle glowing brand dot
        dot_cx = x0 + pad_x + dot_r
        dot_cy = y0 + box_h // 2
        pd.ellipse(
            [dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r],
            fill=(154, 196, 255, int(255 * op)),
        )
        # Crisp white brand text
        tx = dot_cx + dot_r + dot_gap - tb[0]
        ty = y0 + (box_h - th) // 2 - tb[1]
        pd.text((tx, ty), label, font=font, fill=(242, 246, 255, int(250 * op)))
        img = Image.alpha_composite(img, pill_layer)

    else:
        # 'clean' (crisp bold text + soft shadow) or 'minimal' (subtle translucent)
        alpha_mult = op * (0.68 if style == "minimal" else 0.96)
        pad = int(font_px * 0.45)
        img_w = tw + pad * 2
        img_h = th + pad * 2
        img = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))

        # Soft shadow layer
        sh = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sh)
        tx = pad - tb[0]
        ty = pad - tb[1]
        sd.text((tx + 2 * SS, ty + 3 * SS), label, font=font, fill=(5, 10, 24, int(195 * alpha_mult)))
        sh = sh.filter(ImageFilter.GaussianBlur(radius=3 * SS))
        img = Image.alpha_composite(img, sh)

        fg = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
        fd = ImageDraw.Draw(fg)
        fd.text((tx, ty), label, font=font, fill=(248, 250, 255, int(255 * alpha_mult)))
        img = Image.alpha_composite(img, fg)

    # Downsample 2x with LANCZOS for razor-sharp edges
    final_w = max(8, (img.width // SS) & ~1)
    final_h = max(8, (img.height // SS) & ~1)
    final_img = img.resize((final_w, final_h), Image.Resampling.LANCZOS)
    final_img.save(out_png, "PNG")
    emit({"type": "result", "ok": True, "path": out_png, "width": final_w, "height": final_h})


def cmd_ocr_video(video_path: str, roi_str: str, duration: float, width: int, height: int, ffmpeg_bin: str):
    rx, ry, rw, rh = [float(v) for v in roi_str.split(",")]
    ocr = get_ocr_engine()

    w = width if width > 0 else 1280
    h = height if height > 0 else 720

    # Convert normalized ROI if <= 1.0, else pixel ROI
    if rx <= 1.0 and ry <= 1.0 and rw <= 1.0 and rh <= 1.0:
        x1 = max(0, int(rx * w))
        y1 = max(0, int(ry * h))
        x2 = min(w, int((rx + rw) * w))
        y2 = min(h, int((ry + rh) * h))
    else:
        x1, y1 = max(0, int(rx)), max(0, int(ry))
        x2, y2 = min(w, int(rx + rw)), min(h, int(ry + rh))

    cw = max(16, (x2 - x1) & ~1)
    ch = max(16, (y2 - y1) & ~1)

    sample_fps = 2.0
    sample_interval_sec = 1.0 / sample_fps

    # Stream cropped ROI frames sequentially via FFmpeg (10x faster than OpenCV seeking + 100% Unicode-path safe!)
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel", "error",
        "-i", video_path,
        "-vf", f"fps={sample_fps},crop={cw}:{ch}:{x1}:{y1}",
        "-f", "rawvideo",
        "-pix_fmt", "bgr24",
        "pipe:1",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    frame_bytes = cw * ch * 3
    entries = []
    cur_text = ""
    cur_start = 0.0
    cur_end = 0.0
    prev_gray = None
    last_emit = time.time()
    sample_idx = 0

    try:
        while True:
            raw = read_exact(proc.stdout, frame_bytes)
            if len(raw) < frame_bytes:
                break

            ts = sample_idx * sample_interval_sec
            crop = np.frombuffer(raw, dtype=np.uint8).reshape((ch, cw, 3))
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)

            # Skip OCR if ROI pixels barely changed since last sample
            if prev_gray is not None and float(np.mean(cv2.absdiff(gray, prev_gray))) < 2.2:
                if cur_text:
                    cur_end = ts + sample_interval_sec
            else:
                prev_gray = gray
                res, _ = ocr(crop)
                lines = []
                if res:
                    valid = [item for item in res if float(item[2] or 0.0) >= 0.55 and str(item[1] or "").strip()]
                    lines = order_ocr_lines(valid)
                detected_text = " ".join(lines).strip()

                if detected_text:
                    if cur_text and text_similarity(cur_text, detected_text) >= 0.78:
                        if len(detected_text) > len(cur_text):
                            cur_text = detected_text
                        cur_end = ts + sample_interval_sec
                    else:
                        if cur_text:
                            entries.append(
                                {
                                    "id": len(entries) + 1,
                                    "start": round(cur_start, 3),
                                    "end": round(max(cur_end, cur_start + 0.4), 3),
                                    "original": cur_text,
                                    "vietnamese": "",
                                    "speaker": "",
                                }
                            )
                        cur_text = detected_text
                        cur_start = ts
                        cur_end = ts + sample_interval_sec
                else:
                    if cur_text:
                        entries.append(
                            {
                                "id": len(entries) + 1,
                                "start": round(cur_start, 3),
                                "end": round(max(cur_end, cur_start + 0.4), 3),
                                "original": cur_text,
                                "vietnamese": "",
                                "speaker": "",
                            }
                        )
                        cur_text = ""

            now = time.time()
            if now - last_emit >= 0.4 and duration > 0:
                pct = int(min(96, max(5, round((ts / duration) * 95))))
                emit(
                    {
                        "type": "progress",
                        "percent": pct,
                        "message": f"RapidOCR đang đọc phụ đề trên màn hình ({pct}%)...",
                    }
                )
                last_emit = now

            sample_idx += 1
    finally:
        if proc.stdout:
            proc.stdout.close()
        err_txt = proc.stderr.read().decode("utf-8", errors="replace") if proc.stderr else ""
        code = proc.wait()
        if code != 0 and sample_idx == 0:
            raise RuntimeError(f"FFmpeg OCR stream lỗi ({code}): {err_txt}")

    if cur_text:
        entries.append(
            {
                "id": len(entries) + 1,
                "start": round(cur_start, 3),
                "end": round(min(duration or cur_end, max(cur_end, cur_start + 0.4)), 3),
                "original": cur_text,
                "vietnamese": "",
                "speaker": "",
            }
        )

    lang = guess_language_from_text(" ".join(e["original"] for e in entries[:8]))
    emit({"type": "result", "ok": True, "language": lang, "entries": entries})


def decode_audio_ffmpeg_16k(ffmpeg_bin: str, audio_path: str) -> np.ndarray:
    """Decode audio via bundled FFmpeg to 16kHz mono float32 PCM (avoids PyAV 19 metadata_errors bug)."""
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel", "error",
        "-i", audio_path,
        "-vn",
        "-ac", "1",
        "-ar", "16000",
        "-f", "f32le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Không thể giải mã âm thanh bằng FFmpeg: {err}")
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def cmd_transcribe(audio_path: str, model_size: str, models_dir: str, ffmpeg_bin: str):
    from faster_whisper import WhisperModel

    whisper_dir = os.path.join(models_dir, "whisper")
    os.makedirs(whisper_dir, exist_ok=True)

    emit(
        {
            "type": "progress",
            "percent": 8,
            "message": "Đang giải mã sóng âm thanh chuẩn 16kHz cho Whisper Offline...",
        }
    )
    audio_np = decode_audio_ffmpeg_16k(ffmpeg_bin, audio_path)
    total_dur = float(audio_np.size) / 16000.0

    emit(
        {
            "type": "progress",
            "percent": 14,
            "message": f"Đang nạp model Whisper Offline ({model_size}) — lần đầu sẽ tự tải về máy...",
        }
    )

    # Prefer CUDA ONLY if cublas64_12.dll is actually loadable on this Windows PC, else fast int8 CPU
    def has_cuda_runtime_dlls() -> bool:
        try:
            import ctypes
            import ctranslate2

            if ctranslate2.get_cuda_device_count() <= 0:
                return False
            ctypes.CDLL("cublas64_12.dll")
            return True
        except Exception:
            return False

    def load_whisper(use_cuda: bool):
        if use_cuda:
            return WhisperModel(
                model_size,
                device="cuda",
                compute_type="float16",
                download_root=whisper_dir,
            )
        return WhisperModel(
            model_size,
            device="cpu",
            compute_type="int8",
            download_root=whisper_dir,
        )

    active_device = "cpu"
    model = None
    if has_cuda_runtime_dlls():
        try:
            model = load_whisper(True)
            active_device = "cuda"
        except Exception:
            model = None

    if model is None:
        model = load_whisper(False)
        active_device = "cpu"

    emit(
        {
            "type": "progress",
            "percent": 25,
            "message": f"Whisper Offline ({model_size} • {active_device.upper()}) đang nghe lời thoại...",
        }
    )

    def run_transcribe_loop(whisper_model):
        segments_gen, info = whisper_model.transcribe(
            audio_np,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400},
            beam_size=5,
        )
        dur = total_dur if total_dur > 0 else float(getattr(info, "duration", 0) or 0)
        lang = getattr(info, "language", "auto") or "auto"
        out = []
        last_t = time.time()
        for seg in segments_gen:
            text = str(seg.text or "").strip()
            if not text:
                continue
            out.append(
                {
                    "id": len(out) + 1,
                    "start": round(float(seg.start), 3),
                    "end": round(float(seg.end), 3),
                    "original": text,
                    "vietnamese": "",
                    "speaker": "",
                }
            )
            now = time.time()
            if dur > 0 and now - last_t >= 0.35:
                pct = int(min(95, max(26, round(25 + (seg.end / dur) * 70))))
                emit(
                    {
                        "type": "progress",
                        "percent": pct,
                        "message": f"Whisper Offline đang tách lời thoại ({pct}%)...",
                    }
                )
                last_t = now
        return out, lang

    try:
        entries, detected_lang = run_transcribe_loop(model)
    except Exception as e:
        if active_device == "cuda":
            emit(
                {
                    "type": "progress",
                    "percent": 25,
                    "message": "CUDA thiếu thư viện — tự động chuyển sang CPU (int8) ổn định...",
                }
            )
            active_device = "cpu"
            model = load_whisper(False)
            entries, detected_lang = run_transcribe_loop(model)
        else:
            raise e

    lang_map = {
        "zh": "Tiếng Trung",
        "en": "Tiếng Anh",
        "ja": "Tiếng Nhật",
        "ko": "Tiếng Hàn",
        "th": "Tiếng Thái",
        "fr": "Tiếng Pháp",
        "de": "Tiếng Đức",
        "es": "Tiếng Tây Ban Nha",
        "ru": "Tiếng Nga",
        "vi": "Tiếng Việt",
    }
    lang_label = lang_map.get(detected_lang.lower(), detected_lang)

    emit(
        {
            "type": "result",
            "ok": True,
            "language": lang_label,
            "device": active_device,
            "entries": entries,
        }
    )


def gtx_translate(text: str, target_lang: str = "vi") -> str:
    import urllib.parse
    import urllib.request

    tl = "en" if str(target_lang or "vi").lower().startswith("en") else "vi"
    q = urllib.parse.quote(text)
    url = f"https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={tl}&dt=t&q={q}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if isinstance(data, list) and data and isinstance(data[0], list):
        return "".join(seg[0] for seg in data[0] if isinstance(seg, list) and seg and seg[0]).strip()
    return ""


def translate_text_free(text: str, target_lang: str = "vi") -> str:
    tl = "en" if str(target_lang or "vi").lower().startswith("en") else "vi"
    try:
        out = gtx_translate(text, tl)
        if out:
            return out
    except Exception:
        pass
    try:
        from deep_translator import GoogleTranslator

        return GoogleTranslator(source="auto", target=tl).translate(text) or text
    except Exception:
        return text


def cmd_translate_free(input_json_path: str, target_lang: str = "vi"):
    tl = "en" if str(target_lang or "vi").lower().startswith("en") else "vi"
    target_label = "Tiếng Anh" if tl == "en" else "Tiếng Việt"
    with open(input_json_path, "r", encoding="utf-8") as f:
        entries = json.load(f)

    total = max(1, len(entries))
    out_entries = []

    BATCH = 16
    for i in range(0, len(entries), BATCH):
        chunk = entries[i : i + BATCH]
        pct = int(min(96, round(10 + (i / total) * 85)))
        emit(
            {
                "type": "progress",
                "percent": pct,
                "message": f"Đang dịch miễn phí sang {target_label} ({min(i + BATCH, total)}/{total} câu)...",
            }
        )

        # Batch translate with clear line numbers for continuity and speed
        joined = "\n".join(
            f"[{idx}] {str(e.get('original') or '').replace(chr(10), ' ')}"
            for idx, e in enumerate(chunk)
        )
        batch_ok = False
        translated_map = {}

        if len(joined) < 3500:
            try:
                res = translate_text_free(joined, tl)
                if res:
                    for line in res.splitlines():
                        m = re.match(r"^\s*\[(\d+)\]\s*(.+)$", line.strip())
                        if m:
                            translated_map[int(m.group(1))] = m.group(2).strip()
                    if len(translated_map) >= max(1, int(len(chunk) * 0.85)):
                        batch_ok = True
            except Exception:
                batch_ok = False

        for idx, e in enumerate(chunk):
            orig = str(e.get("original") or "").strip()
            tr = translated_map.get(idx) if batch_ok else None
            if not tr and orig:
                tr = translate_text_free(orig, tl)
            out_entries.append({**e, "vietnamese": (tr or orig).strip()})

    lang = guess_language_from_text(" ".join(str(e.get("original") or "") for e in entries[:8]))
    emit(
        {
            "type": "result",
            "ok": True,
            "detectedLanguage": lang,
            "contextSummary": f"Đã dịch miễn phí sang {target_label} không cần API Key. Mẹo: Dùng Groq API Free (không cần thẻ) hoặc Ollama (qwen2.5:7b) để AI dịch sát ngữ cảnh tự nhiên hơn!",
            "entries": out_entries,
        }
    )


def main():
    parser = argparse.ArgumentParser(description="GHSub Studio Local AI Worker")
    parser.add_argument("--detect-hardsub", action="store_true")
    parser.add_argument("--detect-watermark", action="store_true")
    parser.add_argument("--render-watermark", action="store_true")
    parser.add_argument("--ocr-video", action="store_true")
    parser.add_argument("--transcribe", action="store_true")
    parser.add_argument("--translate-free", action="store_true")

    parser.add_argument("--frames", default="[]")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--input", default="")
    parser.add_argument("--output", default="")
    parser.add_argument("--wm-text", default="ZuuSub")
    parser.add_argument("--wm-style", default="pill")
    parser.add_argument("--wm-scale", type=float, default=1.0)
    parser.add_argument("--wm-opacity", type=float, default=0.88)
    parser.add_argument("--roi", default="0.06,0.78,0.88,0.16")
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--duration", type=float, default=0.0)
    parser.add_argument("--audio", default="")
    parser.add_argument("--model", default="small")
    parser.add_argument("--models-dir", default="models")
    parser.add_argument("--input-json", default="")
    parser.add_argument("--target-lang", default="vi")

    args = parser.parse_args()

    try:
        if args.detect_hardsub:
            cmd_detect_hardsub(args.frames)
        elif args.detect_watermark:
            cmd_detect_watermark(args.frames)
        elif args.render_watermark:
            cmd_render_watermark(
                args.wm_text,
                args.wm_style,
                args.width,
                args.height,
                args.wm_scale,
                args.wm_opacity,
                args.output,
            )
        elif args.ocr_video:
            cmd_ocr_video(args.input, args.roi, args.duration, args.width, args.height, args.ffmpeg)
        elif args.transcribe:
            cmd_transcribe(args.audio, args.model, args.models_dir, args.ffmpeg)
        elif args.translate_free:
            cmd_translate_free(args.input_json, args.target_lang)
        else:
            parser.print_help()
    except Exception as e:
        emit({"type": "error", "message": str(e)})
        sys.stderr.write(f"ERROR: {e}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
