#!/usr/bin/env python3
"""
GHSub Studio - Python GPU AI Inpainting Worker
Supports:
  - Status check (OpenCV, ONNX Runtime DirectML GPU, LaMa model status)
  - Model download (Carve/LaMa-ONNX lama_fp32.onnx from HuggingFace)
  - Single-pass FFmpeg-piped subtitle removal with LaMa ONNX (DirectML GPU / CPU)
    or OpenCV Telea inpainting + Vietnamese ASS subtitle burn-in.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import cv2
import numpy as np

LAMA_MODEL_FILENAME = "lama_fp32.onnx"
LAMA_MODEL_URL = "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
MIN_MODEL_BYTES = 100 * 1024 * 1024  # >100 MB sanity check


def emit(payload: dict):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def get_ort_info():
    try:
        import onnxruntime as ort

        providers = ort.get_available_providers()
        has_dml = "DmlExecutionProvider" in providers
        has_cuda = "CUDAExecutionProvider" in providers
        return {
            "available": True,
            "version": ort.__version__,
            "providers": providers,
            "hasGpu": has_dml or has_cuda,
            "gpuBackend": "DirectML (GPU)" if has_dml else ("CUDA (GPU)" if has_cuda else "CPU"),
        }
    except Exception as e:
        return {
            "available": False,
            "version": None,
            "providers": [],
            "hasGpu": False,
            "gpuBackend": "Unavailable",
            "error": str(e),
        }


def check_status(models_dir: str):
    model_path = Path(models_dir) / LAMA_MODEL_FILENAME
    model_ready = model_path.exists() and model_path.stat().st_size >= MIN_MODEL_BYTES
    model_mb = round(model_path.stat().st_size / (1024 * 1024), 1) if model_path.exists() else 0
    ort_info = get_ort_info()

    emit(
        {
            "type": "result",
            "ok": True,
            "python": sys.version.split()[0],
            "opencv": cv2.__version__,
            "onnxruntime": ort_info,
            "lamaModelReady": model_ready,
            "lamaModelPath": str(model_path),
            "lamaModelSizeMB": model_mb,
        }
    )


def download_lama_model(models_dir: str):
    out_dir = Path(models_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    final_path = out_dir / LAMA_MODEL_FILENAME
    tmp_path = out_dir / (LAMA_MODEL_FILENAME + ".part")

    if final_path.exists() and final_path.stat().st_size >= MIN_MODEL_BYTES:
        emit(
            {
                "type": "result",
                "ok": True,
                "alreadyDownloaded": True,
                "path": str(final_path),
                "sizeMB": round(final_path.stat().st_size / (1024 * 1024), 1),
            }
        )
        return str(final_path)

    emit(
        {
            "type": "progress",
            "percent": 1,
            "message": "Đang kết nối tải model AI Inpainting (LaMa ~200MB)...",
        }
    )

    req = urllib.request.Request(
        LAMA_MODEL_URL,
        headers={"User-Agent": "GHSubStudio/2.0"},
    )

    with urllib.request.urlopen(req, timeout=60) as resp:
        total = int(resp.headers.get("Content-Length") or 0)
        downloaded = 0
        chunk_size = 512 * 1024
        last_emit = 0.0

        with open(tmp_path, "wb") as f:
            while True:
                buf = resp.read(chunk_size)
                if not buf:
                    break
                f.write(buf)
                downloaded += len(buf)
                now = time.time()
                if now - last_emit >= 0.35 or (total and downloaded >= total):
                    pct = int(min(99, round((downloaded / total) * 100))) if total else 50
                    dl_mb = round(downloaded / (1024 * 1024), 1)
                    tot_mb = round(total / (1024 * 1024), 1) if total else 0
                    emit(
                        {
                            "type": "progress",
                            "percent": pct,
                            "downloadedMB": dl_mb,
                            "totalMB": tot_mb,
                            "message": f"Đang tải model AI LaMa ({dl_mb}/{tot_mb} MB - {pct}%)...",
                        }
                    )
                    last_emit = now

    if tmp_path.stat().st_size < MIN_MODEL_BYTES:
        tmp_path.unlink(missing_ok=True)
        raise RuntimeError("File model tải về bị thiếu dung lượng. Vui lòng thử lại.")

    shutil.move(str(tmp_path), str(final_path))
    emit(
        {
            "type": "result",
            "ok": True,
            "path": str(final_path),
            "sizeMB": round(final_path.stat().st_size / (1024 * 1024), 1),
        }
    )
    return str(final_path)


class LamaInpainter:
    def __init__(self, model_path: str):
        import onnxruntime as ort

        self.model_path = model_path
        avail = ort.get_available_providers()
        # Note: LaMa's Fast Fourier Convolution (FFC) MatMul nodes are incompatible with DirectML
        # (throws 80070057 after ~25s shader compilation). Prefer CUDA if present, else multi-threaded CPU!
        candidate_lists = []
        if "CUDAExecutionProvider" in avail:
            candidate_lists.append(["CUDAExecutionProvider", "CPUExecutionProvider"])
        candidate_lists.append(["CPUExecutionProvider"])

        self.session = None
        for providers in candidate_lists:
            sess = None
            try:
                sess_opts = ort.SessionOptions()
                sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                if providers[0] == "DmlExecutionProvider":
                    sess_opts.enable_mem_pattern = False
                    sess_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                else:
                    sess_opts.intra_op_num_threads = max(4, (os.cpu_count() or 4))

                sess = ort.InferenceSession(model_path, sess_options=sess_opts, providers=providers)
                inputs = sess.get_inputs()
                out_name = sess.get_outputs()[0].name
                shape = inputs[0].shape
                h_dim = shape[2] if len(shape) >= 4 and isinstance(shape[2], int) and shape[2] > 0 else 512
                w_dim = shape[3] if len(shape) >= 4 and isinstance(shape[3], int) and shape[3] > 0 else 512

                # Warmup self-test (catches DirectML MatMul/FFC incompatibility immediately and falls back cleanly!)
                if providers[0] != "CPUExecutionProvider":
                    dummy_img = np.zeros((1, 3, int(h_dim), int(w_dim)), dtype=np.float32)
                    dummy_msk = np.zeros((1, 1, int(h_dim), int(w_dim)), dtype=np.float32)
                    dummy_msk[0, 0, 16:32, 16:32] = 1.0
                    sess.run([out_name], {inputs[0].name: dummy_img, inputs[1].name: dummy_msk})

                self.session = sess
                self.active_provider = sess.get_providers()[0]
                self.img_input_name = inputs[0].name
                self.mask_input_name = inputs[1].name
                self.output_name = out_name
                self.model_h = int(h_dim)
                self.model_w = int(w_dim)
                break
            except Exception:
                sess = None
                continue

        if self.session is None:
            raise RuntimeError("Không thể khởi tạo phiên chạy model LaMa ONNX.")

    def inpaint_patch(self, patch_bgr: np.ndarray, mask_u8: np.ndarray) -> np.ndarray:
        orig_h, orig_w = patch_bgr.shape[:2]

        rgb = cv2.cvtColor(patch_bgr, cv2.COLOR_BGR2RGB)
        rgb_resized = cv2.resize(rgb, (self.model_w, self.model_h), interpolation=cv2.INTER_AREA)
        mask_resized = cv2.resize(mask_u8, (self.model_w, self.model_h), interpolation=cv2.INTER_NEAREST)

        img_tensor = rgb_resized.astype(np.float32) / 255.0
        img_tensor = np.transpose(img_tensor, (2, 0, 1))[None, ...]  # (1, 3, H, W)

        mask_tensor = (mask_resized > 127).astype(np.float32)[None, None, ...]  # (1, 1, H, W)

        out = self.session.run(
            [self.output_name],
            {self.img_input_name: img_tensor, self.mask_input_name: mask_tensor},
        )[0]

        out = np.squeeze(out, axis=0)  # (3, H, W)
        out = np.transpose(out, (1, 2, 0))  # (H, W, 3)

        # Some ONNX exports output [0..255], others output [0..1]
        if float(np.max(out)) <= 2.0:
            out = out * 255.0

        out_u8 = np.clip(out, 0, 255).astype(np.uint8)
        out_bgr = cv2.cvtColor(out_u8, cv2.COLOR_RGB2BGR)
        return cv2.resize(out_bgr, (orig_w, orig_h), interpolation=cv2.INTER_CUBIC)


def build_text_mask(roi_bgr: np.ndarray, mask_mode: str = "text") -> np.ndarray:
    """
    Build a binary uint8 mask (0 or 255) over the ROI indicating pixels to inpaint.
    - 'box': covers the full ROI interior with a gentle margin
    - 'text': isolates bright/high-contrast subtitle letter strokes + outlines so
              background textures around every character stay untouched.
    """
    h, w = roi_bgr.shape[:2]

    if mask_mode == "box":
        mask = np.zeros((h, w), dtype=np.uint8)
        pad = max(2, min(6, min(h, w) // 16))
        mask[pad : h - pad, pad : w - pad] = 255
        return mask

    gray = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2HSV)
    v_chan = hsv[:, :, 2]
    s_chan = hsv[:, :, 1]

    # 1. Classic white/near-white hardsub text (high brightness, low-moderate saturation)
    white_text = (v_chan >= 205) & (s_chan <= 70)

    # 2. Bright yellow / cyan / gold hardsub text (common in anime & Chinese dramas)
    hue = hsv[:, :, 0]
    colored_text = (v_chan >= 195) & (s_chan >= 65) & (
        ((hue >= 15) & (hue <= 40)) | ((hue >= 80) & (hue <= 105))
    )

    # 3. High-contrast local stroke response (top-hat picks up thin bright text even on medium bg)
    k_stroke = max(7, int(round(h * 0.14)) | 1)
    kernel_th = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_stroke, k_stroke))
    tophat = cv2.morphologyEx(gray, cv2.MORPH_TOPHAT, kernel_th)
    stroke_mask = tophat >= 38

    # Combine candidates and require edges nearby (text has crisp high gradients; bright sky does not)
    edges = cv2.Canny(gray, 70, 180)
    edges_dilated = cv2.dilate(edges, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))

    raw = ((white_text | colored_text) & (edges_dilated > 0)) | (stroke_mask & (edges_dilated > 0))
    cand = (raw.astype(np.uint8)) * 255

    # Clean tiny noise specks
    cand = cv2.morphologyEx(cand, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))

    # Connected component filtering: reject massive non-text blobs (e.g. bright shirt/window/sky)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
    filtered = np.zeros((h, w), dtype=np.uint8)
    max_comp_h = max(18, int(h * 0.72))
    max_comp_w = max(24, int(w * 0.45))

    for i in range(1, num_labels):
        cw = stats[i, cv2.CC_STAT_WIDTH]
        ch = stats[i, cv2.CC_STAT_HEIGHT]
        area = stats[i, cv2.CC_STAT_AREA]
        if area < 8:
            continue
        if ch > max_comp_h and cw > max_comp_w:
            continue
        if area > (h * w * 0.25):
            continue
        filtered[labels == i] = 255

    # Dilate generously to swallow dark borders & drop shadows around every letter
    dil_size = max(7, int(round(h * 0.085)) | 1)
    dil_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (dil_size, dil_size))
    mask = cv2.dilate(filtered, dil_kernel, iterations=1)

    # Close small interior gaps inside characters (like O, B, 8, Chinese radicals)
    close_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, close_kernel)
    return mask


def blend_with_soft_mask(original_crop: np.ndarray, inpainted_crop: np.ndarray, mask_u8: np.ndarray) -> np.ndarray:
    soft = cv2.GaussianBlur(mask_u8.astype(np.float32) / 255.0, (9, 9), 0)
    # Boost core opacity so text never ghosts through, while keeping edges feathered
    soft = np.clip(soft * 1.45, 0.0, 1.0)[..., None]
    blended = inpainted_crop.astype(np.float32) * soft + original_crop.astype(np.float32) * (1.0 - soft)
    return np.clip(blended, 0, 255).astype(np.uint8)


def read_exact(stream, n: int) -> bytes:
    """Read exact frame byte count from FFmpeg stdout pipe so partial OS pipe reads NEVER truncate/freeze video."""
    chunks = []
    remaining = n
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def run_inpaint(args):
    rx, ry, rw, rh = [int(v) for v in args.roi.split(",")]
    W, H = args.width, args.height
    fps = args.fps if (10.0 <= float(args.fps or 30.0) <= 65.0) else 30.0
    duration = args.duration
    total_frames = max(1, int(round(duration * fps))) if duration > 0 else 0

    # Parse optional watermark pixel ROI boxes: JSON list of [x, y, w, h]
    wm_pixel_boxes = []
    if args.wm_rois:
        try:
            for b in json.loads(args.wm_rois):
                bx, by, bw, bh = int(b[0]), int(b[1]), int(b[2]), int(b[3])
                if bw >= 8 and bh >= 8:
                    wm_pixel_boxes.append((bx, by, bw, bh))
        except Exception:
            wm_pixel_boxes = []

    lama = None
    backend_label = "OpenCV Telea"

    if args.method == "lama":
        model_path = Path(args.models_dir) / LAMA_MODEL_FILENAME
        if not (model_path.exists() and model_path.stat().st_size >= MIN_MODEL_BYTES):
            download_lama_model(args.models_dir)
        emit({"type": "progress", "percent": 2, "message": "Đang nạp model AI LaMa..."})
        lama = LamaInpainter(str(model_path))
        backend_label = f"LaMa AI ({lama.active_provider.replace('ExecutionProvider', '')})"
        emit(
            {
                "type": "progress",
                "percent": 4,
                "message": f"Đã nạp {backend_label} — bắt đầu tái tạo nền xóa sub...",
            }
        )
    else:
        emit({"type": "progress", "percent": 3, "message": "Đang khởi chạy OpenCV Inpainting..."})

    # Compute generous context crop around hardsub ROI
    pad_y = max(48, rh // 2)
    pad_x = max(48, rw // 12)
    cx1 = max(0, rx - pad_x)
    cy1 = max(0, ry - pad_y)
    cx2 = min(W, rx + rw + pad_x)
    cy2 = min(H, ry + rh + pad_y)
    cw, ch = cx2 - cx1, cy2 - cy1
    rel_x, rel_y = rx - cx1, ry - cy1

    # Precompute context crops + masks for watermark boxes (full-box mask erases semi-transparent logos cleanly!)
    wm_specs = []
    for (wx, wy, ww, wh) in wm_pixel_boxes:
        wpx = max(32, ww // 3)
        wpy = max(32, wh // 2)
        wcx1 = max(0, wx - wpx)
        wcy1 = max(0, wy - wpy)
        wcx2 = min(W, wx + ww + wpx)
        wcy2 = min(H, wy + wh + wpy)
        wcw, wch = wcx2 - wcx1, wcy2 - wcy1
        wmask = np.zeros((wch, wcw), dtype=np.uint8)
        wmask[wy - wcy1 : wy - wcy1 + wh, wx - wcx1 : wx - wcx1 + ww] = 255
        wm_specs.append({
            "cx1": wcx1, "cy1": wcy1, "cx2": wcx2, "cy2": wcy2,
            "mask": wmask, "prev_crop": None, "prev_out": None
        })

    # Decoder process: CFR + exact WxH + resilient error flags so VFR / minor packet corruption NEVER freezes video!
    dec_cmd = [
        args.ffmpeg,
        "-hide_banner",
        "-loglevel", "error",
        "-fflags", "+genpts+discardcorrupt",
        "-err_detect", "ignore_err",
        "-i", args.input,
        "-vf", f"fps={fps},scale={W}:{H}:flags=lanczos",
        "-vsync", "cfr",
        "-f", "rawvideo",
        "-pix_fmt", "bgr24",
        "pipe:1",
    ]

    # Encoder process: raw bgr24 stdin + original/dubbed audio + optional ASS + optional ZuuSub PNG (single pass!)
    enc_cwd = None
    has_dub = bool(args.dub_audio and os.path.exists(args.dub_audio))
    has_wm_png = bool(args.wm_png and os.path.exists(args.wm_png))
    orig_vol = max(0.0, min(1.0, float(args.orig_vol or 0.0)))

    enc_cmd = [
        args.ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel", "error",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-pix_fmt", "bgr24",
        "-s", f"{W}x{H}",
        "-r", str(fps),
        "-i", "pipe:0",
        "-i", args.input,
    ]
    next_idx = 2
    dub_idx = -1
    if has_dub:
        dub_idx = next_idx
        next_idx += 1
        enc_cmd += ["-i", args.dub_audio]
    wm_idx = -1
    if has_wm_png:
        wm_idx = next_idx
        next_idx += 1
        enc_cmd += ["-i", args.wm_png]

    filter_parts = []
    cur_v = "[0:v]"
    v_step = 0
    has_v_filter = False
    if args.ass and os.path.exists(args.ass):
        enc_cwd = os.path.dirname(os.path.abspath(args.ass))
        ass_name = os.path.basename(args.ass)
        nxt = f"[v{v_step}]"
        v_step += 1
        filter_parts.append(f"{cur_v}ass={ass_name}{nxt}")
        cur_v = nxt
        has_v_filter = True

    if has_wm_png:
        wx, wy = 20, 20
        try:
            parts_xy = [int(p) for p in str(args.wm_pos or "20,20").split(",")]
            if len(parts_xy) == 2:
                wx, wy = parts_xy[0], parts_xy[1]
        except Exception:
            pass
        nxt = f"[v{v_step}]"
        v_step += 1
        filter_parts.append(f"{cur_v}[{wm_idx}:v]overlay={wx}:{wy}:format=auto{nxt}")
        cur_v = nxt
        has_v_filter = True

    v_map = cur_v if has_v_filter else "0:v:0"

    a_map = None
    if has_dub:
        if args.has_audio == "1" and orig_vol > 0.01:
            filter_parts.append(
                f"[1:a:0]volume={orig_vol:.2f}[orig_a];"
                f"[{dub_idx}:a:0]apad,volume=1.0[dub_a];"
                f"[orig_a][dub_a]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]"
            )
            a_map = "[aout]"
        elif duration > 0:
            filter_parts.append(f"[{dub_idx}:a:0]apad,atrim=0:{duration:.3f}[aout]")
            a_map = "[aout]"
        else:
            a_map = f"{dub_idx}:a:0"
    elif args.has_audio == "1":
        a_map = "1:a:0?"

    if filter_parts:
        enc_cmd += ["-filter_complex", ";".join(filter_parts)]

    enc_cmd += ["-map", v_map]
    if a_map:
        enc_cmd += ["-map", a_map]

    enc_cmd += [
        "-sn",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "19",
        "-pix_fmt", "yuv420p",
        "-max_muxing_queue_size", "4096",
        "-avoid_negative_ts", "make_zero",
    ]
    if a_map:
        enc_cmd += ["-c:a", "aac", "-b:a", "192k"]
    else:
        enc_cmd += ["-an"]
    if has_dub:
        enc_cmd += ["-shortest"]

    enc_cmd += ["-movflags", "+faststart", args.output]

    decoder = subprocess.Popen(dec_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    encoder = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE, cwd=enc_cwd)

    frame_bytes = W * H * 3
    frame_idx = 0
    inpainted_count = 0
    cached_reused = 0
    skipped_clean = 0
    last_emit = time.time()

    prev_crop = None
    prev_out_crop = None
    prev_mask = None

    def maybe_emit_progress():
        nonlocal last_emit
        now = time.time()
        if now - last_emit >= 0.4:
            pct = (
                int(min(98, max(5, round(5 + (frame_idx / total_frames) * 93))))
                if total_frames > 0
                else 50
            )
            emit(
                {
                    "type": "progress",
                    "percent": pct,
                    "frame": frame_idx,
                    "totalFrames": total_frames,
                    "message": f"{backend_label}: đã xử lý {frame_idx}/{total_frames} khung hình ({pct}%)...",
                }
            )
            last_emit = now

    loop_err = None
    try:
        while True:
            raw = read_exact(decoder.stdout, frame_bytes)
            if len(raw) < frame_bytes:
                break

            frame = np.frombuffer(raw, dtype=np.uint8).reshape((H, W, 3)).copy()

            # 1. Optional AI Watermark Removal on every detected watermark box (with temporal cache!)
            for ws in wm_specs:
                wcrop = frame[ws["cy1"]:ws["cy2"], ws["cx1"]:ws["cx2"]]
                if ws["prev_crop"] is not None and ws["prev_out"] is not None:
                    if float(np.mean(cv2.absdiff(wcrop, ws["prev_crop"]))) < 2.2:
                        frame[ws["cy1"]:ws["cy2"], ws["cx1"]:ws["cx2"]] = ws["prev_out"]
                        continue
                if lama is not None:
                    wrec = lama.inpaint_patch(wcrop, ws["mask"])
                else:
                    wrec = cv2.inpaint(wcrop, ws["mask"], 4, cv2.INPAINT_TELEA)
                wblend = blend_with_soft_mask(wcrop, wrec, ws["mask"])
                frame[ws["cy1"]:ws["cy2"], ws["cx1"]:ws["cx2"]] = wblend
                ws["prev_crop"] = wcrop.copy()
                ws["prev_out"] = wblend

            # 2. Hardsub AI Inpainting (only if ROI width/height > 0)
            if rw > 0 and rh > 0:
                crop = frame[cy1:cy2, cx1:cx2]
                roi = frame[ry : ry + rh, rx : rx + rw]

                # Temporal cache check: if the crop barely moved, reuse previous cleaned patch
                if prev_crop is not None and prev_out_crop is not None:
                    diff = float(np.mean(cv2.absdiff(crop, prev_crop)))
                    if diff < 1.6:
                        frame[cy1:cy2, cx1:cx2] = prev_out_crop
                        encoder.stdin.write(frame.tobytes())
                        cached_reused += 1
                        frame_idx += 1
                        maybe_emit_progress()
                        continue

                roi_mask = build_text_mask(roi, args.mask_mode)
                mask_ratio = float(np.count_nonzero(roi_mask)) / float(max(1, rw * rh))

                if prev_mask is not None and prev_crop is not None:
                    roi_diff = float(np.mean(cv2.absdiff(crop, prev_crop)))
                    if roi_diff < 10.0 and mask_ratio > 0.0012:
                        roi_mask = cv2.bitwise_or(roi_mask, prev_mask)

                if mask_ratio < 0.0012:
                    skipped_clean += 1
                    prev_crop = crop.copy()
                    prev_out_crop = crop.copy()
                    prev_mask = None
                else:
                    full_crop_mask = np.zeros((ch, cw), dtype=np.uint8)
                    full_crop_mask[rel_y : rel_y + rh, rel_x : rel_x + rw] = roi_mask

                    if lama is not None:
                        reconstructed = lama.inpaint_patch(crop, full_crop_mask)
                    else:
                        reconstructed = cv2.inpaint(crop, full_crop_mask, 4, cv2.INPAINT_TELEA)

                    blended = blend_with_soft_mask(crop, reconstructed, full_crop_mask)
                    frame[cy1:cy2, cx1:cx2] = blended

                    prev_crop = crop.copy()
                    prev_out_crop = blended
                    prev_mask = roi_mask
                    inpainted_count += 1

            encoder.stdin.write(frame.tobytes())
            frame_idx += 1
            maybe_emit_progress()
    except Exception as e:
        loop_err = e
        raise
    finally:
        # Close pipes safely before waiting so decoder/encoder NEVER deadlock on broken pipes
        for pipe in (encoder.stdin, decoder.stdout):
            if pipe:
                try:
                    pipe.close()
                except Exception:
                    pass
        if loop_err is not None:
            for p in (decoder, encoder):
                if p.poll() is None:
                    try:
                        p.terminate()
                    except Exception:
                        pass
        dec_err = ""
        enc_err = ""
        try:
            if decoder.stderr:
                dec_err = decoder.stderr.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        try:
            if encoder.stderr:
                enc_err = encoder.stderr.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        dec_code = decoder.wait()
        enc_code = encoder.wait()

        if loop_err is None:
            if dec_code != 0:
                raise RuntimeError(f"FFmpeg decoder failed ({dec_code}): {dec_err}")
            if enc_code != 0:
                raise RuntimeError(f"FFmpeg encoder failed ({enc_code}): {enc_err}")

    emit(
        {
            "type": "result",
            "ok": True,
            "frames": frame_idx,
            "inpaintedFrames": inpainted_count,
            "cachedFrames": cached_reused,
            "cleanSkippedFrames": skipped_clean,
            "backend": backend_label,
            "output": args.output,
        }
    )


def main():
    parser = argparse.ArgumentParser(description="GHSub Studio AI Inpainting Worker")
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--download-model", action="store_true")
    parser.add_argument("--inpaint", action="store_true")
    parser.add_argument("--models-dir", default="models")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--input", default="")
    parser.add_argument("--output", default="")
    parser.add_argument("--ass", default="")
    parser.add_argument("--roi", default="0,0,100,50")
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--fps", type=float, default=30.0)
    parser.add_argument("--duration", type=float, default=0.0)
    parser.add_argument("--has-audio", default="1")
    parser.add_argument("--method", choices=["lama", "opencv"], default="lama")
    parser.add_argument("--mask-mode", choices=["text", "box"], default="text")
    parser.add_argument("--dub-audio", default="")
    parser.add_argument("--orig-vol", type=float, default=0.0)
    parser.add_argument("--wm-rois", default="")
    parser.add_argument("--wm-png", default="")
    parser.add_argument("--wm-pos", default="20,20")

    args = parser.parse_args()

    try:
        if args.status:
            check_status(args.models_dir)
        elif args.download_model:
            download_lama_model(args.models_dir)
        elif args.inpaint:
            run_inpaint(args)
        else:
            parser.print_help()
    except Exception as e:
        emit({"type": "error", "message": str(e)})
        sys.stderr.write(f"ERROR: {e}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
