const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;

const activeChildren = new Set();

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    try {
      child.kill();
    } catch {
      // ignore already exited
    }
  }
}

function registerChild(child) {
  activeChildren.add(child);
  const cleanup = () => activeChildren.delete(child);
  child.once('close', cleanup);
  child.once('error', cleanup);
  return child;
}

function killAllActiveChildren() {
  for (const child of [...activeChildren]) {
    killProcessTree(child);
    activeChildren.delete(child);
  }
}

const TEXT_SUBTITLE_CODECS = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
  'tx3g',
  'ttml',
  'sami'
]);

function getFfmpegBin() {
  return ffmpegPath;
}

function getFfprobeBin() {
  return ffprobePath;
}

function runCommand(bin, args, options = {}) {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      return reject(new Error('Đã hủy tác vụ theo yêu cầu.'));
    }

    const child = registerChild(
      spawn(bin, args, {
        windowsHide: true,
        cwd: options.cwd,
        env: options.env || process.env
      })
    );

    let stdout = '';
    let stderr = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };
    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk) => {
      const s = chunk.toString();
      stdout += s;
      if (options.onStdout) options.onStdout(s);
    });

    child.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      stderr += s;
      if (options.onStderr) options.onStderr(s);
    });

    child.on('error', (err) => {
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
      reject(aborted ? new Error('Đã hủy tác vụ theo yêu cầu.') : err);
    });
    child.on('close', (code) => {
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(new Error('Đã hủy tác vụ theo yêu cầu.'));
      } else if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const tail = stderr.trim().split('\n').slice(-10).join('\n');
        reject(new Error(`Command failed (${code}): ${tail || stdout}`));
      }
    });
  });
}

function parseFps(rateStr) {
  if (!rateStr || rateStr === '0/0') return 30;
  const parts = String(rateStr).split('/');
  if (parts.length === 2) {
    const num = parseFloat(parts[0]);
    const den = parseFloat(parts[1]);
    if (den > 0 && num > 0) return Number((num / den).toFixed(3));
  }
  const n = parseFloat(rateStr);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

function resolveSafeFps(videoStream) {
  const avg = parseFps(videoStream.avg_frame_rate);
  const real = parseFps(videoStream.r_frame_rate);
  const avgValid = Number.isFinite(avg) && avg >= 10 && avg <= 65;
  const realValid = Number.isFinite(real) && real >= 10 && real <= 65;
  const fps = avgValid ? avg : (realValid ? real : 30);
  const isVfr = avgValid && realValid && Math.abs(avg - real) > 1.5;
  return { fps: Number(fps.toFixed(3)), isVfr };
}

function parseFfmpegTimeToSeconds(str) {
  const m = String(str).match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

async function probeVideo(videoPath) {
  const { stdout } = await runCommand(ffprobePath, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    videoPath
  ]);

  const data = JSON.parse(stdout);
  const streams = data.streams || [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams.filter((s) => s.codec_type === 'audio');
  const subtitleStreams = streams.filter((s) => s.codec_type === 'subtitle');

  if (!videoStream) {
    throw new Error('Không tìm thấy luồng hình ảnh (video stream) trong file này.');
  }

  let width = Number(videoStream.width) || 1280;
  let height = Number(videoStream.height) || 720;

  // Handle mobile rotation metadata (90 / 270 deg)
  const rotationSide = (videoStream.side_data_list || []).find((d) => d.rotation !== undefined);
  const rotation = Math.abs(
    Number(videoStream.tags?.rotate || rotationSide?.rotation || 0)
  );
  if (rotation === 90 || rotation === 270) {
    [width, height] = [height, width];
  }

  const duration =
    parseFloat(data.format?.duration) ||
    parseFloat(videoStream.duration) ||
    0;

  const softsubs = subtitleStreams.map((s, idx) => ({
    subIndex: idx,
    streamIndex: s.index,
    codec: (s.codec_name || '').toLowerCase(),
    language: s.tags?.language || 'und',
    title: s.tags?.title || '',
    isText: TEXT_SUBTITLE_CODECS.has((s.codec_name || '').toLowerCase())
  }));

  const { fps: safeFps, isVfr } = resolveSafeFps(videoStream);

  return {
    path: videoPath,
    fileName: path.basename(videoPath),
    sizeBytes: Number(data.format?.size) || fs.statSync(videoPath).size,
    duration,
    width,
    height,
    fps: safeFps,
    isVfr,
    videoCodec: (videoStream.codec_name || '').toLowerCase(),
    hasAudio: audioStreams.length > 0,
    audioStreams: audioStreams.map((a) => ({
      index: a.index,
      codec: a.codec_name,
      language: a.tags?.language || 'und'
    })),
    softsubs,
    hasTextSoftsub: softsubs.some((s) => s.isText)
  };
}

async function extractSoftsub(videoPath, streamIndex, outputSrtPath) {
  await runCommand(ffmpegPath, [
    '-y',
    '-i', videoPath,
    '-map', `0:${streamIndex}`,
    '-c:s', 'srt',
    outputSrtPath
  ]);
  return fs.readFileSync(outputSrtPath, 'utf8');
}

async function extractSampleFrames(videoPath, duration, outDir, count = 6) {
  fs.mkdirSync(outDir, { recursive: true });
  const ratios =
    count === 6
      ? [0.10, 0.26, 0.42, 0.58, 0.74, 0.90]
      : count === 4
        ? [0.15, 0.38, 0.62, 0.84]
        : Array.from({ length: count }, (_, i) => (i + 1) / (count + 1));

  const framePaths = [];
  for (let i = 0; i < ratios.length; i++) {
    const ts = Math.max(0.2, Math.min(Math.max(duration - 0.3, 0.2), duration * ratios[i]));
    const outFile = path.join(outDir, `frame_${i}.jpg`);
    await runCommand(ffmpegPath, [
      '-y',
      '-ss', ts.toFixed(3),
      '-i', videoPath,
      '-frames:v', '1',
      '-vf', "scale='min(960,iw)':-2",
      '-q:v', '4',
      outFile
    ]);
    if (fs.existsSync(outFile)) {
      framePaths.push({ path: outFile, time: ts });
    }
  }
  return framePaths;
}

async function extractAudioForAI(videoPath, outputMp3Path) {
  await runCommand(ffmpegPath, [
    '-y',
    '-i', videoPath,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-b:a', '48k',
    outputMp3Path
  ]);
  return outputMp3Path;
}

async function probeAudioDuration(audioPath) {
  try {
    const { stdout } = await runCommand(ffprobePath, [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      audioPath
    ]);
    const d = parseFloat(JSON.parse(stdout)?.format?.duration);
    return Number.isFinite(d) && d > 0 ? d : null;
  } catch {
    return null;
  }
}

async function prepareAudioChunksForGroq(audioPath, chunkDir, maxBytes = 23 * 1024 * 1024) {
  const size = fs.statSync(audioPath).size;
  if (size <= maxBytes) {
    return [{ path: audioPath, offsetSec: 0 }];
  }
  fs.mkdirSync(chunkDir, { recursive: true });
  const segmentSec = 900; // 15 minutes per chunk (~5.4 MB each at 48kbps)
  const pattern = path.join(chunkDir, 'chunk_%03d.mp3');
  await runCommand(ffmpegPath, [
    '-y',
    '-i', audioPath,
    '-f', 'segment',
    '-segment_time', String(segmentSec),
    '-c', 'copy',
    pattern
  ]);
  const files = fs
    .readdirSync(chunkDir)
    .filter((f) => f.endsWith('.mp3'))
    .sort();

  // Measure each chunk's ACTUAL duration to eliminate cumulative MP3 frame boundary drift!
  const chunks = [];
  let runningOffset = 0;
  for (const f of files) {
    const fullPath = path.join(chunkDir, f);
    chunks.push({ path: fullPath, offsetSec: Number(runningOffset.toFixed(3)) });
    const actualDur = await probeAudioDuration(fullPath);
    runningOffset += actualDur || segmentSec;
  }
  return chunks;
}

async function createVideoProxyForAI(videoPath, duration, hasAudio, outputMp4Path) {
  // Compact proxy: readable hardsubs + crisp audio, fast upload to Gemini Files API
  const isLong = duration > 480;
  const targetFps = isLong ? 1 : 2;
  const maxHeight = isLong ? 360 : 480;

  const args = [
    '-y',
    '-i', videoPath,
    '-vf', `fps=${targetFps},scale=-2:'min(${maxHeight},ih)'`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '28',
    '-pix_fmt', 'yuv420p',
    '-sn'
  ];

  if (hasAudio) {
    args.push('-c:a', 'aac', '-ac', '1', '-ar', '16000', '-b:a', '64k');
  } else {
    args.push('-an');
  }

  args.push('-movflags', '+faststart', outputMp4Path);
  await runCommand(ffmpegPath, args);
  return outputMp4Path;
}

function clampRoiToPixels(roi, width, height) {
  const rawX = Math.round((roi?.x ?? 0.05) * width);
  const rawY = Math.round((roi?.y ?? 0.78) * height);
  const rawW = Math.round((roi?.w ?? 0.9) * width);
  const rawH = Math.round((roi?.h ?? 0.16) * height);

  // delogo requires strictly interior coordinates (at least 2px from border)
  const x = Math.max(2, Math.min(width - 20, rawX));
  const y = Math.max(2, Math.min(height - 20, rawY));
  const w = Math.max(16, Math.min(width - x - 2, rawW));
  const h = Math.max(16, Math.min(height - y - 2, rawH));

  // Ensure even dimensions for crop/blur filters
  const evenW = w % 2 === 0 ? w : Math.max(16, w - 1);
  const evenH = h % 2 === 0 ? h : Math.max(16, h - 1);

  return { x, y, w: evenW, h: evenH };
}

function computeWatermarkOverlayCoords({
  position = 'auto',
  wmRoi = null,
  wmCorner = 'top-right',
  videoWidth = 1280,
  videoHeight = 720,
  pngWidth = 140,
  pngHeight = 44
}) {
  const padX = Math.max(14, Math.round(videoWidth * 0.022));
  const padY = Math.max(14, Math.round(videoHeight * 0.025));

  if (position === 'auto' && wmRoi) {
    // Center the ZuuSub badge cleanly over the removed watermark box!
    const rx = Math.round(wmRoi.x * videoWidth);
    const ry = Math.round(wmRoi.y * videoHeight);
    const rw = Math.round(wmRoi.w * videoWidth);
    const rh = Math.round(wmRoi.h * videoHeight);
    const cx = Math.round(rx + (rw - pngWidth) / 2);
    const cy = Math.round(ry + (rh - pngHeight) / 2);
    return {
      x: Math.max(6, Math.min(videoWidth - pngWidth - 6, cx)),
      y: Math.max(6, Math.min(videoHeight - pngHeight - 6, cy))
    };
  }

  const effectiveCorner = position === 'auto' ? (wmCorner || 'top-right') : position;
  let x = videoWidth - pngWidth - padX;
  let y = padY;
  if (effectiveCorner === 'top-left') {
    x = padX;
    y = padY;
  } else if (effectiveCorner === 'bottom-left') {
    x = padX;
    y = videoHeight - pngHeight - padY;
  } else if (effectiveCorner === 'bottom-right') {
    x = videoWidth - pngWidth - padX;
    y = videoHeight - pngHeight - padY;
  }
  return {
    x: Math.max(6, Math.min(videoWidth - pngWidth - 6, x)),
    y: Math.max(6, Math.min(videoHeight - pngHeight - 6, y))
  };
}

async function renderVideoFast({
  videoPath,
  outputPath,
  assContent,
  meta,
  removeHardsub,
  fastMethod = 'delogo',
  roi,
  watermarkBoxes = [], // array of normalized {x,y,w,h} to remove
  watermarkRemoveMethod = 'delogo',
  watermarkOverlayPath = null, // rendered ZuuSub PNG path
  watermarkOverlayPos = null, // { x, y }
  burnSubtitles = true,
  dubAudioPath = null,
  originalVolume = 0,
  onProgress,
  signal = null
}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-render-'));
  const assPath = path.join(tempDir, 'subtitles.ass');
  if (burnSubtitles && assContent) {
    fs.writeFileSync(assPath, assContent, 'utf8');
  }

  try {
    // Resilient input flags prevent 1 corrupt packet / VFR PTS discontinuity from freezing video mid-way!
    const args = [
      '-y',
      '-fflags', '+genpts+discardcorrupt',
      '-err_detect', 'ignore_err',
      '-i', videoPath
    ];

    let nextInputIdx = 1;
    const hasDub = Boolean(dubAudioPath && fs.existsSync(dubAudioPath));
    let dubInputIdx = -1;
    if (hasDub) {
      dubInputIdx = nextInputIdx++;
      args.push('-i', dubAudioPath);
    }

    const hasWmOverlay = Boolean(watermarkOverlayPath && fs.existsSync(watermarkOverlayPath));
    let wmInputIdx = -1;
    if (hasWmOverlay) {
      wmInputIdx = nextInputIdx++;
      args.push('-i', watermarkOverlayPath);
    }

    const validWmBoxes = Array.isArray(watermarkBoxes)
      ? watermarkBoxes.filter((b) => b && Number.isFinite(Number(b.w)) && Number(b.w) > 0.01)
      : [];

    const hasVideoFilters = Boolean(
      (removeHardsub && roi) ||
      validWmBoxes.length > 0 ||
      hasWmOverlay ||
      (burnSubtitles && assContent)
    );

    const safeFps = Number(meta.fps) >= 10 && Number(meta.fps) <= 65 ? Number(meta.fps) : 30;
    const filterParts = [];
    let curV = '[0:v]';
    let stepIdx = 0;
    let needsComplex = false;

    if (hasVideoFilters) {
      // Normalize PTS and enforce constant frame rate FIRST so overlay/blur/ass NEVER desync or freeze at VFR jumps!
      filterParts.push(`[0:v]fps=${safeFps},setpts=PTS-STARTPTS[v0]`);
      curV = '[v0]';
      stepIdx = 1;
      needsComplex = true;

      // 1. Remove Watermark(s)
      for (const wb of validWmBoxes) {
        const box = clampRoiToPixels(wb, meta.width, meta.height);
        const nxt = `[v${stepIdx++}]`;
        if (watermarkRemoveMethod === 'blur') {
          const b1 = `[wb_base_${stepIdx}]`;
          const b2 = `[wb_crop_${stepIdx}]`;
          const b3 = `[wb_blur_${stepIdx}]`;
          filterParts.push(
            `${curV}split${b1}${b2};` +
            `${b2}crop=${box.w}:${box.h}:${box.x}:${box.y},gblur=sigma=16:steps=2${b3};` +
            `${b1}${b3}overlay=${box.x}:${box.y}:eof_action=pass:shortest=1${nxt}`
          );
        } else {
          filterParts.push(`${curV}delogo=x=${box.x}:y=${box.y}:w=${box.w}:h=${box.h}${nxt}`);
        }
        curV = nxt;
      }

      // 2. Remove Hardsub
      if (removeHardsub && roi) {
        const box = clampRoiToPixels(roi, meta.width, meta.height);
        const nxt = `[v${stepIdx++}]`;
        if (fastMethod === 'delogo') {
          filterParts.push(`${curV}delogo=x=${box.x}:y=${box.y}:w=${box.w}:h=${box.h}${nxt}`);
        } else if (fastMethod === 'blur') {
          filterParts.push(
            `${curV}split[hs_base][hs_crop];` +
            `[hs_crop]crop=${box.w}:${box.h}:${box.x}:${box.y},gblur=sigma=18:steps=2[hs_blur];` +
            `[hs_base][hs_blur]overlay=${box.x}:${box.y}:eof_action=pass:shortest=1${nxt}`
          );
        } else if (fastMethod === 'band') {
          const bandY = box.y;
          const bandH = box.h;
          filterParts.push(
            `${curV}split[hs_base][hs_strip];` +
            `[hs_strip]crop=${meta.width}:${bandH}:0:${bandY},gblur=sigma=14:steps=2,drawbox=x=0:y=0:w=iw:h=ih:color=black@0.62:t=fill[hs_bar];` +
            `[hs_base][hs_bar]overlay=0:${bandY}:eof_action=pass:shortest=1${nxt}`
          );
        }
        curV = nxt;
      }

      // 3. Burn Subtitles (ASS)
      if (burnSubtitles && assContent) {
        const nxt = `[v${stepIdx++}]`;
        filterParts.push(`${curV}ass=subtitles.ass${nxt}`);
        curV = nxt;
      }

      // 4. Overlay Replacement Brand Watermark (ZuuSub PNG)
      if (hasWmOverlay) {
        const pos = watermarkOverlayPos || { x: Math.max(12, meta.width - 160), y: 18 };
        const nxt = `[v${stepIdx++}]`;
        // Single-image PNG overlays cleanly across all video frames without altering duration
        filterParts.push(`${curV}[${wmInputIdx}:v]overlay=${pos.x}:${pos.y}:format=auto${nxt}`);
        curV = nxt;
      }
    }

    const vLabel = hasVideoFilters ? curV : '0:v:0';

    // Audio routing (Original vs Pure Dub vs Mixed Dub + Ducked Original)
    let aLabel = null;
    const origVol = Math.max(0, Math.min(1, Number(originalVolume) || 0));
    const targetDur = Number(meta.duration) || 0;
    if (hasDub) {
      if (meta.hasAudio && origVol > 0.01) {
        filterParts.push(
          `[0:a:0]asetpts=PTS-STARTPTS,volume=${origVol.toFixed(2)}[orig_a];` +
          `[${dubInputIdx}:a:0]apad,volume=1.0[dub_a];` +
          `[orig_a][dub_a]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`
        );
        aLabel = '[aout]';
        needsComplex = true;
      } else if (targetDur > 0) {
        filterParts.push(`[${dubInputIdx}:a:0]apad,atrim=0:${targetDur.toFixed(3)}[aout]`);
        aLabel = '[aout]';
        needsComplex = true;
      } else {
        aLabel = `${dubInputIdx}:a:0`;
      }
    } else if (meta.hasAudio) {
      if (needsComplex) {
        filterParts.push(`[0:a:0]asetpts=PTS-STARTPTS[aout]`);
        aLabel = '[aout]';
      } else {
        aLabel = '0:a:0?';
      }
    }

    if (needsComplex && filterParts.length > 0) {
      args.push('-filter_complex', filterParts.join(';'));
    }

    args.push('-map', vLabel);
    if (aLabel) {
      args.push('-map', aLabel);
    }

    // Only allow -c:v copy when video is untouched AND clean CFR H.264 MP4/MOV;
    // VFR or non-H.264 videos MUST be re-encoded to CFR H.264 so playback NEVER freezes mid-video!
    const ext = path.extname(videoPath || '').toLowerCase();
    const canStreamCopy =
      !hasVideoFilters &&
      !meta.isVfr &&
      meta.videoCodec === 'h264' &&
      ['.mp4', '.mov', '.m4v'].includes(ext);

    if (canStreamCopy) {
      args.push('-sn', '-c:v', 'copy');
    } else {
      args.push(
        '-sn',
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '19',
        '-pix_fmt', 'yuv420p',
        '-vsync', 'cfr',
        '-r', String(safeFps)
      );
    }

    if (aLabel) {
      args.push('-c:a', 'aac', '-b:a', '192k');
    } else {
      args.push('-an');
    }

    // Prevent muxing queue overflow & prevent padded audio from extending past the final video frame!
    args.push('-max_muxing_queue_size', '4096', '-avoid_negative_ts', 'make_zero');
    if (hasDub) {
      args.push('-shortest');
    }
    args.push('-movflags', '+faststart', outputPath);

    await runCommand(ffmpegPath, args, {
      cwd: tempDir,
      signal,
      onStderr: (chunk) => {
        if (!onProgress || !meta.duration) return;
        const t = parseFfmpegTimeToSeconds(chunk);
        if (t !== null) {
          const pct = Math.max(0, Math.min(99, Math.round((t / meta.duration) * 100)));
          onProgress({ percent: pct, message: `Đang render video (${pct}%)...` });
        }
      }
    });

    if (onProgress) onProgress({ percent: 100, message: 'Render hoàn tất!' });
    return outputPath;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

module.exports = {
  getFfmpegBin,
  getFfprobeBin,
  registerChild,
  killProcessTree,
  killAllActiveChildren,
  runCommand,
  probeVideo,
  extractSoftsub,
  extractSampleFrames,
  extractAudioForAI,
  prepareAudioChunksForGroq,
  createVideoProxyForAI,
  clampRoiToPixels,
  computeWatermarkOverlayCoords,
  renderVideoFast
};
