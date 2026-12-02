const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const {
  getFfmpegBin,
  registerChild,
  killProcessTree,
  killAllActiveChildren,
  probeVideo,
  extractSoftsub,
  extractSampleFrames,
  extractAudioForAI,
  prepareAudioChunksForGroq,
  createVideoProxyForAI,
  clampRoiToPixels,
  computeWatermarkOverlayCoords,
  renderVideoFast
} = require('./ffmpeg');
const { parseSrt, generateAss, generateSrt, normalizeEntries, mergeShortSegments } = require('./subtitle');
const {
  checkOllamaStatus,
  translateEntriesWithOllama,
  transcribeAudioGroq,
  translateEntriesWithGroq,
  detectHardsubGemini,
  analyzeVideoWithGemini,
  translateEntriesWithGemini
} = require('./ai');
const { getModelsDir } = require('./config');

const PROJECT_ROOT = path.resolve(__dirname, '..');

function getPythonBin() {
  const venvPy = path.join(PROJECT_ROOT, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venvPy)) return venvPy;
  return 'python';
}

function getInpaintWorkerPath() {
  return path.join(PROJECT_ROOT, 'engine', 'inpaint_worker.py');
}

function getLocalAiWorkerPath() {
  return path.join(PROJECT_ROOT, 'engine', 'local_ai_worker.py');
}

function getDubbingWorkerPath() {
  return path.join(PROJECT_ROOT, 'engine', 'dubbing_worker.py');
}

let activeJobController = null;

function beginJobSignal() {
  activeJobController = new AbortController();
  return activeJobController.signal;
}

function endJobSignal(signal) {
  if (activeJobController && activeJobController.signal === signal) {
    activeJobController = null;
  }
}

function cancelActiveJob() {
  if (activeJobController) {
    try {
      activeJobController.abort();
    } catch {
      // ignore
    }
    activeJobController = null;
  }
  killAllActiveChildren();
  return { ok: true };
}

function parseOptionalSec(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function runPythonWorker(scriptPath, args, onEvent, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new Error('Đã hủy tác vụ theo yêu cầu.'));
    }

    const child = registerChild(
      spawn(getPythonBin(), [scriptPath, ...args], {
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUNBUFFERED: '1',
          HF_HUB_DISABLE_SYMLINKS_WARNING: '1'
        }
      })
    );

    let lastResult = null;
    let lastErrorMsg = '';
    let stderr = '';
    let buffer = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        if (obj.type === 'result') lastResult = obj;
        if (obj.type === 'error' && obj.message) lastErrorMsg = obj.message;
        if (onEvent) onEvent(obj);
      } catch {
        // ignore non-JSON informational lines
      }
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(aborted ? new Error('Đã hủy tác vụ theo yêu cầu.') : err);
    });
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (buffer.trim()) handleLine(buffer.trim());
      if (aborted) {
        reject(new Error('Đã hủy tác vụ theo yêu cầu.'));
      } else if (code === 0) {
        resolve(lastResult);
      } else {
        const tail = stderr.trim().split('\n').slice(-10).join('\n');
        reject(new Error(lastErrorMsg || `Python worker lỗi (${code}): ${tail}`));
      }
    });
  });
}

// Cache static hardware probes so Settings Save & refreshes finish in ~10ms instead of re-importing PyTorch (5-6s)!
let cachedHwBase = null;
let cachedHwVc = null;

function checkSeedVcModelsOnDisk(modelsDir) {
  const dir = path.join(modelsDir, 'seed-vc');
  if (!fs.existsSync(dir)) return false;
  let hasDit = false;
  let hasCamp = false;
  let hasBigvgan = false;
  let hasWhisper = false;
  const walk = (d, depth = 0) => {
    if (depth > 6) return;
    let items = [];
    try {
      items = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    const dLow = d.toLowerCase();
    for (const it of items) {
      if (it.isDirectory()) {
        walk(path.join(d, it.name), depth + 1);
      } else {
        const n = it.name.toLowerCase();
        if (n.includes('dit_seed_v2_uvit_whisper_small')) hasDit = true;
        if (n.includes('campplus_cn_common')) hasCamp = true;
        if (n.includes('bigvgan_generator')) hasBigvgan = true;
        if (dLow.includes('whisper') && (n === 'model.safetensors' || n === 'pytorch_model.bin')) hasWhisper = true;
      }
    }
  };
  walk(dir);
  return hasDit && hasCamp && hasBigvgan && hasWhisper;
}

async function getEngineStatus(config = null, forceRefresh = false) {
  const modelsDir = getModelsDir();

  if (!cachedHwBase || !cachedHwBase.ok || forceRefresh) {
    let base = { ok: false, error: 'Không nhận được trạng thái engine.' };
    try {
      const result = await runPythonWorker(getInpaintWorkerPath(), [
        '--status',
        '--models-dir',
        modelsDir
      ]);
      if (result) base = result;
    } catch (err) {
      base = { ok: false, error: err.message };
    }
    cachedHwBase = base;
  }

  if (!cachedHwVc || forceRefresh) {
    let vc = {
      cudaAvailable: false,
      gpuName: '',
      seedVcInstalled: false,
      seedVcModelsReady: false,
      ormsgpackReady: false
    };
    try {
      const vcRes = await runPythonWorker(getDubbingWorkerPath(), [
        '--vc-status',
        '--models-dir',
        modelsDir
      ]);
      if (vcRes) {
        vc = {
          cudaAvailable: Boolean(vcRes.cudaAvailable),
          gpuName: vcRes.gpuName || '',
          seedVcInstalled: Boolean(vcRes.seedVcInstalled),
          seedVcModelsReady: Boolean(vcRes.seedVcModelsReady),
          ormsgpackReady: Boolean(vcRes.ormsgpackReady)
        };
      }
    } catch {
      // non-fatal
    }
    cachedHwVc = vc;
  }

  // Always check disk live for LaMa & Seed-VC model readiness (~1ms!)
  const lamaPath = path.join(modelsDir, 'lama_fp32.onnx');
  let lamaReady = false;
  let lamaMB = 0;
  try {
    if (fs.existsSync(lamaPath)) {
      const sz = fs.statSync(lamaPath).size;
      lamaMB = Number((sz / (1024 * 1024)).toFixed(1));
      lamaReady = sz >= 100 * 1024 * 1024;
    }
  } catch {
    // ignore
  }

  const seedVcModelsReady = checkSeedVcModelsOnDisk(modelsDir);
  const ollama = await checkOllamaStatus(config?.ollamaUrl || 'http://127.0.0.1:11434');
  return {
    ...cachedHwBase,
    lamaModelReady: lamaReady,
    lamaModelSizeMB: lamaMB,
    localAiReady: Boolean(cachedHwBase.ok),
    ollama,
    voiceClone: {
      ...cachedHwVc,
      seedVcModelsReady
    }
  };
}

async function downloadLamaModel(onProgress) {
  return runPythonWorker(
    getInpaintWorkerPath(),
    ['--download-model', '--models-dir', getModelsDir()],
    (ev) => {
      if (ev.type === 'progress' && onProgress) onProgress(ev);
    }
  );
}

async function downloadSeedVcModels(onProgress) {
  return runPythonWorker(
    getDubbingWorkerPath(),
    ['--download-vc-models', '--models-dir', getModelsDir()],
    (ev) => {
      if (ev.type === 'progress' && onProgress) onProgress(ev);
    }
  );
}

// ===========================
// LOCAL AI HELPERS (ZERO API KEY)
// ===========================

async function detectHardsubLocal(framePaths) {
  const paths = framePaths.map((f) => f.path);
  const res = await runPythonWorker(getLocalAiWorkerPath(), [
    '--detect-hardsub',
    '--frames',
    JSON.stringify(paths)
  ]);
  return (
    res || {
      hasHardsub: false,
      language: 'Không rõ',
      confidence: 0,
      box: { x: 0.06, y: 0.78, w: 0.88, h: 0.16 },
      hasBackgroundBar: false,
      sampleText: '',
      reason: 'Không phát hiện phụ đề in cứng.'
    }
  );
}

async function detectWatermarkLocal(framePaths) {
  const paths = framePaths.map((f) => f.path);
  const res = await runPythonWorker(getLocalAiWorkerPath(), [
    '--detect-watermark',
    '--frames',
    JSON.stringify(paths)
  ]);
  return (
    res || {
      hasWatermark: false,
      corner: 'top-right',
      box: { x: 0.74, y: 0.03, w: 0.23, h: 0.08 },
      boxes: [],
      sampleText: '',
      reason: 'Không phát hiện watermark cố định.'
    }
  );
}

async function scanVideoWatermark(videoPath) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-wmscan-'));
  try {
    const meta = await probeVideo(videoPath);
    const framePaths = await extractSampleFrames(videoPath, meta.duration, workDir, 6);
    return await detectWatermarkLocal(framePaths);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function renderWatermarkPng({
  text = 'ZuuSub',
  style = 'pill',
  width = 1280,
  height = 720,
  scale = 1.0,
  opacity = 0.88,
  outputPngPath
}) {
  const res = await runPythonWorker(getLocalAiWorkerPath(), [
    '--render-watermark',
    '--wm-text', String(text || 'ZuuSub').trim() || 'ZuuSub',
    '--wm-style', String(style || 'pill'),
    '--width', String(width || 1280),
    '--height', String(height || 720),
    '--wm-scale', String(Number(scale) || 1.0),
    '--wm-opacity', String(Number(opacity) || 0.88),
    '--output', outputPngPath
  ]);
  return {
    path: outputPngPath,
    width: Number(res?.width) || 140,
    height: Number(res?.height) || 44
  };
}

async function ocrVideoHardsubLocal(videoPath, roi, meta, onProgress) {
  const roiStr = `${roi.x},${roi.y},${roi.w},${roi.h}`;
  const duration = meta?.duration || 0;
  const res = await runPythonWorker(
    getLocalAiWorkerPath(),
    [
      '--ocr-video',
      '--ffmpeg',
      getFfmpegBin(),
      '--input',
      videoPath,
      '--roi',
      roiStr,
      '--width',
      String(meta?.width || 1280),
      '--height',
      String(meta?.height || 720),
      '--duration',
      String(duration)
    ],
    (ev) => {
      if (ev.type === 'progress' && onProgress) {
        onProgress({
          percent: 22 + Math.round((ev.percent / 100) * 32),
          message: ev.message
        });
      }
    }
  );
  return {
    language: res?.language || 'Ngoại ngữ',
    entries: normalizeEntries(res?.entries || [], duration)
  };
}

async function transcribeAudioLocal(audioPath, modelSize, onProgress) {
  const res = await runPythonWorker(
    getLocalAiWorkerPath(),
    [
      '--transcribe',
      '--ffmpeg',
      getFfmpegBin(),
      '--audio',
      audioPath,
      '--model',
      modelSize || 'small',
      '--models-dir',
      getModelsDir()
    ],
    (ev) => {
      if (ev.type === 'progress' && onProgress) {
        onProgress({
          percent: 22 + Math.round((ev.percent / 100) * 34),
          message: ev.message
        });
      }
    }
  );
  return {
    language: res?.language || 'Ngoại ngữ',
    device: res?.device || 'cpu',
    entries: normalizeEntries(res?.entries || [])
  };
}

async function translateFreeLocal(entries, targetLang = 'vi', onProgress) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-tr-'));
  const jsonPath = path.join(tempDir, 'entries.json');
  try {
    fs.writeFileSync(jsonPath, JSON.stringify(entries), 'utf8');
    const res = await runPythonWorker(
      getLocalAiWorkerPath(),
      ['--translate-free', '--input-json', jsonPath, '--target-lang', targetLang === 'en' ? 'en' : 'vi'],
      (ev) => {
        if (ev.type === 'progress' && onProgress) {
          onProgress({
            percent: 58 + Math.round((ev.percent / 100) * 38),
            message: ev.message
          });
        }
      }
    );
    return {
      detectedLanguage: res?.detectedLanguage || 'Ngoại ngữ',
      contextSummary: res?.contextSummary || '',
      entries: normalizeEntries(res?.entries || entries)
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function translateForCurrentProvider({ entries, framePaths, tone, customContext, dubbingMode = false, targetLang = 'vi', config, onProgress, signal = null }) {
  const provider = config.provider || 'offline';
  const lang = targetLang === 'en' ? 'en' : 'vi';

  if (provider === 'gemini') {
    try {
      return await translateEntriesWithGemini({ entries, framePaths, tone, customContext, dubbingMode, targetLang: lang, config, onProgress, signal });
    } catch (err) {
      const msg = String(err?.message || '');
      const isTransient = /(503|429|500|502|504|high demand|overloaded|quá chậm|timeout|mất kết nối)/i.test(msg);
      const isCancelled = /Đã hủy/i.test(msg) || signal?.aborted;
      if (!isTransient || isCancelled) throw err;

      // Seamless rescue when ALL 9 Gemini 3.x models are down with 503 simultaneously!
      if (config.groqApiKey?.trim()) {
        if (onProgress) {
          onProgress({
            percent: 60,
            message: 'Tất cả model Gemini 3.x đang cao tải (503) — tự động chuyển dự phòng sang Groq Free!'
          });
        }
        const rescued = await translateEntriesWithGroq({ entries, tone, customContext, dubbingMode, targetLang: lang, config, onProgress, signal });
        return {
          ...rescued,
          contextSummary: `[Dự phòng Groq do Gemini 503] ${rescued.contextSummary || ''}`.trim()
        };
      }

      const ollamaStatus = await checkOllamaStatus(config.ollamaUrl);
      if (ollamaStatus.running && ollamaStatus.models.length > 0) {
        if (onProgress) {
          onProgress({ percent: 60, message: 'Gemini 3.x đang cao tải (503) — tự chuyển dự phòng sang Ollama Local!' });
        }
        return translateEntriesWithOllama({ entries, tone, customContext, dubbingMode, targetLang: lang, config, onProgress });
      }

      if (onProgress) {
        onProgress({ percent: 60, message: 'Gemini 3.x đang cao tải (503) — tự chuyển dự phòng sang bộ dịch Offline miễn phí!' });
      }
      return translateFreeLocal(entries, lang, onProgress);
    }
  }

  if (provider === 'groq') {
    return translateEntriesWithGroq({ entries, tone, customContext, dubbingMode, targetLang: lang, config, onProgress, signal });
  }

  // Offline mode: prefer local Ollama LLM if available (for contextual translation), fallback to Zero-Key Free translator
  const pref = config.offlineTranslator || 'auto';
  if (pref === 'ollama' || pref === 'auto') {
    const ollamaStatus = await checkOllamaStatus(config.ollamaUrl);
    if (ollamaStatus.running && ollamaStatus.models.length > 0) {
      return translateEntriesWithOllama({ entries, tone, customContext, dubbingMode, targetLang: lang, config, onProgress });
    }
    if (pref === 'ollama') {
      throw new Error(
        'Bạn đang chọn bắt buộc dịch bằng Ollama nhưng Ollama chưa chạy hoặc chưa tải model (hãy cài Ollama + chạy "ollama pull qwen2.5:7b", hoặc đổi về Tự động trong Cài đặt AI).'
      );
    }
  }

  return translateFreeLocal(entries, lang, onProgress);
}

// ===========================
// MASTER ANALYZE & TRANSLATE PIPELINE (3 MODES)
// ===========================

async function analyzeAndTranslateVideo({
  videoPath,
  tone,
  customContext,
  forceMode = 'auto', // 'auto' | 'hardsub' | 'audio'
  dubbingMode = false,
  targetLang = 'vi',
  config,
  onProgress
}) {
  const provider = config.provider || 'offline';
  const lang = targetLang === 'en' ? 'en' : 'vi';
  const langNameVi = lang === 'en' ? 'Tiếng Anh' : 'Tiếng Việt';
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-work-'));
  const framesDir = path.join(workDir, 'frames');
  const signal = beginJobSignal();

  try {
    if (onProgress) onProgress({ percent: 5, message: 'Đang kiểm tra cấu trúc video & luồng phụ đề...' });
    const meta = await probeVideo(videoPath);

    // Extract 6 sample frames for hardsub + automatic corner watermark detection
    let framePaths = [];
    let watermarkDetection = null;
    if (onProgress) onProgress({ percent: 12, message: 'Đang trích xuất khung hình mẫu để nhận diện phụ đề & watermark...' });
    framePaths = await extractSampleFrames(videoPath, meta.duration, framesDir, 6);
    try {
      watermarkDetection = await detectWatermarkLocal(framePaths);
    } catch {
      watermarkDetection = null;
    }

    // --------------------------------------------------------
    // CASE 1A: Embedded Text Softsub (Works across ALL 3 modes!)
    // --------------------------------------------------------
    if (forceMode === 'auto' && meta.hasTextSoftsub) {
      const targetSub =
        meta.softsubs.find((s) => s.isText && s.language !== 'vie' && s.language !== 'vi') ||
        meta.softsubs.find((s) => s.isText);

      if (onProgress) {
        onProgress({
          percent: 24,
          message: `Phát hiện Softsub nhúng sẵn (${targetSub.language}). Đang trích xuất & dịch ${langNameVi}...`
        });
      }

      const rawSrtPath = path.join(workDir, 'extracted.srt');
      const srtContent = await extractSoftsub(videoPath, targetSub.streamIndex, rawSrtPath);
      const parsedEntries = parseSrt(srtContent);

      if (parsedEntries.length > 0) {
        const translated = await translateForCurrentProvider({
          entries: parsedEntries,
          framePaths,
          tone,
          customContext,
          dubbingMode,
          targetLang: lang,
          config,
          onProgress,
          signal
        });

        if (onProgress) onProgress({ percent: 100, message: `Hoàn tất phân tích & dịch phụ đề ${langNameVi}!` });
        return {
          meta,
          watermarkDetection,
          detection: {
            mode: 'softsub',
            hasHardsub: false,
            hasSoftsub: true,
            language: translated.detectedLanguage || targetSub.language,
            box: { x: 0.06, y: 0.78, w: 0.88, h: 0.16 },
            reason: `Phát hiện phụ đề mềm (Softsub) có sẵn trong file (${targetSub.codec}). Sub gốc sẽ được gỡ bỏ khi xuất.`
          },
          contextSummary: translated.contextSummary,
          entries: translated.entries
        };
      }
    }

    // --------------------------------------------------------
    // HARDSUB DETECTION
    // - Offline & Groq modes use Local RapidOCR (pixel-accurate, 0 API quota!)
    // - Gemini mode uses Gemini Vision (or RapidOCR fallback)
    // --------------------------------------------------------
    let hardsubInfo = {
      hasHardsub: false,
      language: 'Không rõ',
      confidence: 0,
      box: { x: 0.06, y: 0.78, w: 0.88, h: 0.16 },
      hasBackgroundBar: false,
      sampleText: '',
      reason: ''
    };

    if (forceMode !== 'audio') {
      if (onProgress) {
        onProgress({
          percent: 18,
          message: 'RapidOCR (Offline) đang quét khung hình tìm phụ đề in cứng (0 tốn quota API)...'
        });
      }

      // Always prefer pixel-accurate local RapidOCR first (0 API calls & immune to Gemini 503 spikes!)
      try {
        hardsubInfo = await detectHardsubLocal(framePaths);
      } catch {
        if (provider === 'gemini') {
          hardsubInfo = await detectHardsubGemini(framePaths, config);
        }
      }

      if (forceMode === 'hardsub') {
        hardsubInfo.hasHardsub = true;
      }
    }

    const hasHardsub = Boolean(hardsubInfo.hasHardsub);

    // --------------------------------------------------------
    // MODE 3: GEMINI MULTIMODAL PIPELINE (WITH HYBRID 503 RESCUE)
    // --------------------------------------------------------
    let geminiVideoRescued = false;
    if (provider === 'gemini') {
      if (onProgress) {
        onProgress({
          percent: 28,
          message: hasHardsub
            ? `Phát hiện Hardsub (${hardsubInfo.language}). Đang nén bản nhẹ gửi Gemini 3.x đọc & dịch ngữ cảnh...`
            : 'Không có sub gốc. Đang gửi bản nhẹ cho Gemini 3.x nghe lời thoại & dịch ngữ cảnh...'
        });
      }
      const proxyPath = path.join(workDir, 'proxy.mp4');
      await createVideoProxyForAI(videoPath, meta.duration, meta.hasAudio, proxyPath);

      try {
        const aiResult = await analyzeVideoWithGemini({
          videoProxyPath: proxyPath,
          duration: meta.duration,
          hasHardsub,
          hardsubInfo,
          tone,
          customContext,
          dubbingMode,
          targetLang: lang,
          config,
          onProgress,
          signal
        });

        if (onProgress) onProgress({ percent: 100, message: `Hoàn tất phân tích & dịch phụ đề ${langNameVi}!` });
        return {
          meta,
          watermarkDetection,
          detection: {
            mode: hasHardsub ? 'hardsub' : 'audio',
            hasHardsub,
            hasSoftsub: false,
            language: aiResult.detectedLanguage || hardsubInfo.language,
            box: hardsubInfo.box,
            hasBackgroundBar: hardsubInfo.hasBackgroundBar,
            sampleText: hardsubInfo.sampleText,
            reason: hasHardsub
              ? hardsubInfo.reason || 'Phát hiện phụ đề in cứng ở vùng dưới video.'
              : 'Video không có phụ đề gốc — Gemini đã nghe giọng nói & dịch theo ngữ cảnh.'
          },
          contextSummary: aiResult.contextSummary,
          entries: aiResult.entries
        };
      } catch (gemErr) {
        const msg = String(gemErr?.message || '');
        const isTransient = /(503|429|500|502|504|high demand|overloaded|quá chậm|timeout|mất kết nối|rỗng)/i.test(msg);
        const isCancelled = /Đã hủy/i.test(msg) || signal?.aborted;
        if (!isTransient || isCancelled) {
          throw gemErr;
        }
        // Seamless Hybrid Rescue: extract speech/OCR locally (or Groq Whisper) -> translate lightweight text batches with Gemini 3.x!
        geminiVideoRescued = true;
        if (onProgress) {
          onProgress({
            percent: 32,
            message: 'Gemini Video đang quá tải (503) — tự động tách lời trên máy rồi dịch nhẹ bằng Gemini 3.x (không bị 503)...'
          });
        }
      }
    }

    // --------------------------------------------------------
    // MODE 1 (OFFLINE 100%), MODE 2 (GROQ API FREE), OR GEMINI 503 HYBRID RESCUE
    // --------------------------------------------------------
    const effectiveSpeechProvider =
      provider === 'groq' || (geminiVideoRescued && config.groqApiKey?.trim())
        ? 'groq'
        : 'offline';
    let extractedEntries = [];
    let detectedLang = hardsubInfo.language || 'Ngoại ngữ';

    if (hasHardsub && (forceMode === 'hardsub' || !meta.hasAudio)) {
      // Read directly from burned-in hardsub via local RapidOCR
      if (onProgress) {
        onProgress({ percent: 24, message: 'RapidOCR (Offline) đang đọc từng dòng Hardsub ở dưới video...' });
      }
      const ocrRes = await ocrVideoHardsubLocal(videoPath, hardsubInfo.box, meta, onProgress);
      extractedEntries = ocrRes.entries;
      if (ocrRes.language) detectedLang = ocrRes.language;
    } else if (hasHardsub && effectiveSpeechProvider === 'offline') {
      // Offline mode with Hardsub: read hardsub directly via RapidOCR first
      if (onProgress) {
        onProgress({ percent: 24, message: 'Phát hiện Hardsub — RapidOCR đang trích xuất từng dòng sub gốc...' });
      }
      const ocrRes = await ocrVideoHardsubLocal(videoPath, hardsubInfo.box, meta, onProgress);
      extractedEntries = ocrRes.entries;
      if (ocrRes.language) detectedLang = ocrRes.language;

      // Smart safety fallback: if OCR found too few lines for a long video with audio (e.g. only TV nameplates), transcribe speech instead!
      const minExpectedLines = meta.duration > 90 ? Math.max(2, Math.floor(meta.duration / 60)) : 1;
      if (extractedEntries.length < minExpectedLines && meta.hasAudio) {
        if (onProgress) {
          onProgress({
            percent: 28,
            message: 'Phát hiện ít chữ trên màn hình — tự chuyển sang Whisper Offline nghe lời thoại...'
          });
        }
        const audioPath = path.join(workDir, 'audio.mp3');
        await extractAudioForAI(videoPath, audioPath);
        const wRes = await transcribeAudioLocal(audioPath, config.offlineWhisperModel, onProgress);
        if (wRes.entries.length > extractedEntries.length) {
          extractedEntries = wRes.entries;
          detectedLang = wRes.language;
        }
      }
    } else {
      // Speech-to-text path (No-sub video OR Groq mode with audio)
      if (!meta.hasAudio) {
        // Silent video without detected hardsub -> scan default bottom box via OCR as last resort
        const ocrRes = await ocrVideoHardsubLocal(videoPath, hardsubInfo.box, meta, onProgress);
        extractedEntries = ocrRes.entries;
        detectedLang = ocrRes.language;
      } else {
        if (onProgress) onProgress({ percent: 24, message: 'Đang tách âm thanh từ video...' });
        const audioPath = path.join(workDir, 'audio.mp3');
        await extractAudioForAI(videoPath, audioPath);

        if (effectiveSpeechProvider === 'groq') {
          const audioChunks = await prepareAudioChunksForGroq(audioPath, path.join(workDir, 'audio_chunks'));
          if (onProgress) {
            onProgress({
              percent: 34,
              message:
                audioChunks.length > 1
                  ? `Video dài — đã chia âm thanh thành ${audioChunks.length} phần, Groq Whisper đang nghe...`
                  : 'Groq Whisper Large v3 (Free) đang nghe lời thoại siêu tốc...'
            });
          }
          const gRes = await transcribeAudioGroq(
            audioChunks,
            config.groqApiKey,
            config.groqWhisperModel,
            onProgress
          );
          extractedEntries = mergeShortSegments(gRes.entries);
          detectedLang = gRes.language;

          // If video had hardsub & only background music (Whisper returned empty), fallback to local RapidOCR!
          if (extractedEntries.length === 0 && hasHardsub) {
            if (onProgress) {
              onProgress({
                percent: 42,
                message: 'Video không có lời thoại — chuyển sang RapidOCR đọc trực tiếp sub chữ trên màn hình...'
              });
            }
            const ocrRes = await ocrVideoHardsubLocal(videoPath, hardsubInfo.box, meta, onProgress);
            extractedEntries = ocrRes.entries;
            detectedLang = ocrRes.language;
          }
        } else {
          // Offline Whisper (faster-whisper)
          const wRes = await transcribeAudioLocal(audioPath, config.offlineWhisperModel, onProgress);
          extractedEntries = mergeShortSegments(wRes.entries);
          detectedLang = wRes.language;
        }
      }
    }

    if (!extractedEntries.length) {
      throw new Error(
        'Không tìm thấy lời thoại hay phụ đề nào trong video này. Hãy kiểm tra xem video có tiếng/chữ không hoặc thử đổi Chế độ nhận diện.'
      );
    }

    // Translate extracted entries using current provider (Ollama / Free fallback / Groq LLM)
    const translated = await translateForCurrentProvider({
      entries: extractedEntries,
      framePaths,
      tone,
      customContext,
      dubbingMode,
      targetLang: lang,
      config,
      onProgress,
      signal
    });

    if (onProgress) onProgress({ percent: 100, message: `Hoàn tất tạo phụ đề ${langNameVi}!` });

    return {
      meta,
      watermarkDetection,
      detection: {
        mode: hasHardsub ? 'hardsub' : 'audio',
        hasHardsub,
        hasSoftsub: false,
        language: translated.detectedLanguage || detectedLang,
        box: hardsubInfo.box,
        hasBackgroundBar: hardsubInfo.hasBackgroundBar,
        sampleText: hardsubInfo.sampleText,
        reason: hasHardsub
          ? hardsubInfo.reason || 'Phát hiện phụ đề in cứng ở vùng dưới video.'
          : provider === 'groq'
            ? 'Không có sub gốc — đã tách giọng nói bằng Groq Whisper Free & dịch ngữ cảnh.'
            : 'Không có sub gốc — đã tách giọng nói bằng Whisper Offline ngay trên máy.'
      },
      contextSummary: translated.contextSummary,
      entries: translated.entries
    };
  } finally {
    endJobSignal(signal);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function retranslateOnly({ entries, tone, customContext, dubbingMode = false, targetLang = 'vi', config, onProgress }) {
  const signal = beginJobSignal();
  try {
    const result = await translateForCurrentProvider({
      entries,
      framePaths: [],
      tone,
      customContext,
      dubbingMode,
      targetLang: targetLang === 'en' ? 'en' : 'vi',
      config,
      onProgress,
      signal
    });
    if (onProgress) onProgress({ percent: 100, message: 'Đã cập nhật bản dịch theo ngữ cảnh mới!' });
    return result;
  } finally {
    endJobSignal(signal);
  }
}

async function previewVoice({
  preset = 'male_mc',
  rateOffset = 0,
  pitchOffset = 0,
  text = '',
  targetLang = 'vi',
  voiceMode = 'preset',
  cloneApiProvider = 'fish',
  cloneDiffusionSteps = 20,
  cloneRefStart = '',
  cloneRefEnd = '',
  videoPath = '',
  entries = [],
  config = {},
  onProgress = null
}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-voice-'));
  const outMp3 = path.join(tempDir, 'preview.mp3');
  const jobJson = path.join(tempDir, 'preview_job.json');
  try {
    fs.writeFileSync(
      jobJson,
      JSON.stringify({
        preset: String(preset || 'male_mc'),
        rateOffset: Math.round(Number(rateOffset) || 0),
        pitchOffset: Math.round(Number(pitchOffset) || 0),
        text: String(text || '').trim(),
        targetLang: targetLang === 'en' ? 'en' : 'vi',
        voiceMode: String(voiceMode || 'preset'),
        cloneApiProvider: String(cloneApiProvider || 'fish'),
        cloneDiffusionSteps: Math.max(8, Math.min(40, Math.round(Number(cloneDiffusionSteps) || 20))),
        cloneRefStart: parseOptionalSec(cloneRefStart),
        cloneRefEnd: parseOptionalSec(cloneRefEnd),
        videoPath: videoPath || '',
        entries: Array.isArray(entries) ? entries.slice(0, 40) : [],
        fishApiKey: config?.fishApiKey || '',
        fishModel: config?.fishModel || 's2.1-pro-free',
        elevenlabsApiKey: config?.elevenlabsApiKey || '',
        elevenlabsModel: config?.elevenlabsModel || 'eleven_multilingual_v2',
        modelsDir: getModelsDir()
      }),
      'utf8'
    );

    const args = [
      '--preview',
      '--ffmpeg', getFfmpegBin(),
      '--job-json', jobJson,
      '--output', outMp3
    ];
    await runPythonWorker(getDubbingWorkerPath(), args, (ev) => {
      if (ev.type === 'progress' && onProgress) onProgress(ev);
    });
    const buf = fs.readFileSync(outMp3);
    return {
      ok: true,
      audioDataUrl: `data:audio/mpeg;base64,${buf.toString('base64')}`
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function synthesizeDubbingTrack({ entries, duration, dubbing, targetLang = 'vi', videoPath = '', config = {}, outputWavPath, onProgress, signal = null }) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-dubmeta-'));
  const jsonPath = path.join(tempDir, 'entries.json');
  const jobJson = path.join(tempDir, 'dub_job.json');
  const lang = targetLang === 'en' ? 'en' : 'vi';
  const activePreset = lang === 'en' ? (dubbing.enPreset || dubbing.preset || 'en_male_mc') : (dubbing.preset || 'male_mc');
  try {
    fs.writeFileSync(jsonPath, JSON.stringify(entries), 'utf8');
    fs.writeFileSync(
      jobJson,
      JSON.stringify({
        targetLang: lang,
        voiceMode: String(dubbing.voiceMode || 'preset'),
        cloneApiProvider: String(dubbing.cloneApiProvider || 'fish'),
        cloneDiffusionSteps: Math.max(8, Math.min(40, Math.round(Number(dubbing.cloneDiffusionSteps) || 20))),
        cloneRefStart: parseOptionalSec(dubbing.cloneRefStart),
        cloneRefEnd: parseOptionalSec(dubbing.cloneRefEnd),
        preset: String(activePreset),
        rateOffset: Math.round(Number(dubbing.rateOffset) || 0),
        pitchOffset: Math.round(Number(dubbing.pitchOffset) || 0),
        autoSync: dubbing.autoSync !== false,
        videoPath: videoPath || '',
        fishApiKey: config?.fishApiKey || '',
        fishModel: config?.fishModel || 's2.1-pro-free',
        elevenlabsApiKey: config?.elevenlabsApiKey || '',
        elevenlabsModel: config?.elevenlabsModel || 'eleven_multilingual_v2',
        modelsDir: getModelsDir()
      }),
      'utf8'
    );

    await runPythonWorker(
      getDubbingWorkerPath(),
      [
        '--dub',
        '--ffmpeg', getFfmpegBin(),
        '--entries-json', jsonPath,
        '--job-json', jobJson,
        '--duration', String(duration || 0),
        '--output', outputWavPath
      ],
      (ev) => {
        if (ev.type === 'progress' && onProgress) {
          onProgress(ev);
        }
      },
      signal
    );
    return outputWavPath;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function buildDubbingPreviewTrack({ entries, duration, dubbing, targetLang = 'vi', videoPath = '', config = {}, onProgress }) {
  const outDir = path.join(os.tmpdir(), 'subviet-dub-cache');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `dub_${Date.now()}.wav`;
  const outputWavPath = path.join(outDir, fileName);
  const signal = beginJobSignal();

  try {
    await synthesizeDubbingTrack({
      entries,
      duration,
      dubbing,
      targetLang,
      videoPath,
      config,
      outputWavPath,
      onProgress,
      signal
    });
  } finally {
    endJobSignal(signal);
  }

  return {
    ok: true,
    wavPath: outputWavPath
  };
}

async function exportSubtitledVideo({
  videoPath,
  outputPath,
  meta,
  entries,
  style,
  removeHardsub,
  removalMode,
  fastMethod,
  aiMethod,
  aiMaskMode,
  roi,
  watermark = null,
  dubbing = null,
  targetLang = 'vi',
  config = {},
  prebuiltDubWavPath = null,
  alsoSaveSrt = true,
  onProgress
}) {
  if (path.resolve(videoPath).toLowerCase() === path.resolve(outputPath).toLowerCase()) {
    throw new Error('Không thể ghi đè trực tiếp lên file video gốc! Hãy chọn tên file xuất khác.');
  }
  const signal = beginJobSignal();
  const lang = targetLang === 'en' ? 'en' : 'vi';
  const langNameVi = lang === 'en' ? 'Tiếng Anh' : 'Tiếng Việt';
  const dubEnabled = Boolean(dubbing && dubbing.enabled && Array.isArray(entries) && entries.length > 0);
  const burnSubtitles = (dubbing && dubbing.burnSubtitles === false ? false : true) && Array.isArray(entries) && entries.length > 0;
  const originalVolume = dubEnabled ? Number(dubbing.originalVolume ?? 0) : 1.0;

  const assContent = burnSubtitles ? generateAss(entries, meta.width, meta.height, style) : '';

  if (alsoSaveSrt && Array.isArray(entries) && entries.length > 0) {
    const srtOut = outputPath.replace(/\.[^.]+$/, '') + (lang === 'en' ? '.en.srt' : '.vi.srt');
    fs.writeFileSync(srtOut, '\uFEFF' + generateSrt(entries, 'vietnamese'), 'utf8');
  }

  // Build Watermark Removal boxes & Replacement Brand Overlay PNG ('ZuuSub')
  const wm = watermark || {};
  const wmRemoveEnabled = Boolean(wm.removeEnabled);
  const wmReplaceEnabled = Boolean(wm.replaceEnabled);
  const watermarkBoxes = [];
  if (wmRemoveEnabled) {
    if (wm.roi && wm.roi.w > 0.01 && wm.roi.h > 0.01) {
      watermarkBoxes.push(wm.roi);
    }
    if (wm.removeAllDetected && Array.isArray(wm.detectedBoxes) && wm.detectedBoxes.length > 1) {
      // Include secondary detected corner watermarks (skip index 0 which is represented by wm.roi)
      for (const extra of wm.detectedBoxes.slice(1)) {
        if (extra && extra.w > 0.01 && extra.h > 0.01) {
          watermarkBoxes.push(extra);
        }
      }
    }
  }

  const canReusePrebuilt = Boolean(dubEnabled && prebuiltDubWavPath && fs.existsSync(prebuiltDubWavPath));
  const dubTempDir = dubEnabled && !canReusePrebuilt ? fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-dubwav-')) : null;
  const wmTempDir = wmReplaceEnabled ? fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-wmpng-')) : null;
  let dubAudioPath = canReusePrebuilt ? prebuiltDubWavPath : null;
  let wmPngPath = null;
  let wmOverlayPos = null;

  try {
    if (wmReplaceEnabled) {
      const pngOut = path.join(wmTempDir, 'zuusub_wm.png');
      const rendered = await renderWatermarkPng({
        text: wm.text || 'ZuuSub',
        style: wm.style || 'pill',
        width: meta.width,
        height: meta.height,
        scale: wm.scale ?? 1.0,
        opacity: wm.opacity ?? 0.88,
        outputPngPath: pngOut
      });
      wmPngPath = rendered.path;
      wmOverlayPos = computeWatermarkOverlayCoords({
        position: wm.position || 'auto',
        wmRoi: wmRemoveEnabled ? wm.roi : null,
        wmCorner: wm.detectedCorner || 'top-right',
        videoWidth: meta.width,
        videoHeight: meta.height,
        pngWidth: rendered.width,
        pngHeight: rendered.height
      });
    }

    if (dubEnabled && !canReusePrebuilt) {
      dubAudioPath = path.join(dubTempDir, 'dub_track.wav');
      await synthesizeDubbingTrack({
        entries,
        duration: meta.duration,
        dubbing,
        targetLang: lang,
        videoPath,
        config,
        outputWavPath: dubAudioPath,
        signal,
        onProgress: (ev) => {
          if (onProgress) {
            onProgress({
              percent: Math.max(1, Math.min(48, Math.round((ev.percent / 100) * 48))),
              message: ev.message
            });
          }
        }
      });
    } else if (canReusePrebuilt && onProgress) {
      onProgress({ percent: 48, message: `Đang ghép bản lồng tiếng ${langNameVi} đã tạo sẵn vào video...` });
    }

    const scaleRenderProgress = (ev) => {
      if (!onProgress) return;
      if (!dubEnabled) {
        onProgress(ev);
      } else {
        const mapped = 48 + Math.round(((Number(ev.percent) || 0) / 100) * 51);
        onProgress({ percent: Math.min(99, mapped), message: ev.message });
      }
    };

    if (!removeHardsub || removalMode !== 'ai') {
      await renderVideoFast({
        videoPath,
        outputPath,
        assContent,
        meta,
        removeHardsub,
        fastMethod,
        roi,
        watermarkBoxes,
        watermarkRemoveMethod: wm.removeMethod || 'delogo',
        watermarkOverlayPath: wmPngPath,
        watermarkOverlayPos: wmOverlayPos,
        burnSubtitles,
        dubAudioPath,
        originalVolume,
        signal,
        onProgress: scaleRenderProgress
      });
      if (onProgress) onProgress({ percent: 100, message: dubEnabled ? `Xuất video lồng tiếng ${langNameVi} hoàn tất!` : 'Render hoàn tất!' });
      return outputPath;
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-inpaint-'));
    const assPath = burnSubtitles ? path.join(tempDir, 'subtitles.ass') : '';
    if (burnSubtitles) {
      fs.writeFileSync(assPath, assContent, 'utf8');
    }

    try {
      const box = clampRoiToPixels(roi, meta.width, meta.height);
      const args = [
        '--inpaint',
        '--ffmpeg', getFfmpegBin(),
        '--input', videoPath,
        '--output', outputPath,
        '--roi', `${box.x},${box.y},${box.w},${box.h}`,
        '--width', String(meta.width),
        '--height', String(meta.height),
        '--fps', String(meta.fps || 30),
        '--duration', String(meta.duration || 0),
        '--has-audio', meta.hasAudio ? '1' : '0',
        '--method', aiMethod || 'lama',
        '--mask-mode', aiMaskMode || 'text',
        '--models-dir', getModelsDir()
      ];
      if (assPath) {
        args.push('--ass', assPath);
      }
      if (dubAudioPath) {
        args.push('--dub-audio', dubAudioPath, '--orig-vol', String(originalVolume));
      }
      if (watermarkBoxes.length > 0) {
        const wmPixelList = watermarkBoxes.map((wb) => {
          const b = clampRoiToPixels(wb, meta.width, meta.height);
          return [b.x, b.y, b.w, b.h];
        });
        args.push('--wm-rois', JSON.stringify(wmPixelList));
      }
      if (wmPngPath && wmOverlayPos) {
        args.push('--wm-png', wmPngPath, '--wm-pos', `${wmOverlayPos.x},${wmOverlayPos.y}`);
      }

      await runPythonWorker(getInpaintWorkerPath(), args, (ev) => {
        if (ev.type === 'progress') {
          scaleRenderProgress({
            percent: ev.percent,
            message: ev.message || `AI đang tái tạo nền xóa sub (${ev.percent}%)...`
          });
        }
      }, signal);

      if (onProgress) {
        onProgress({
          percent: 100,
          message: dubEnabled
            ? `Xuất video AI Inpainting + Lồng tiếng ${langNameVi} hoàn tất!`
            : 'Xuất video với AI Inpainting hoàn tất!'
        });
      }
      return outputPath;
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  } finally {
    endJobSignal(signal);
    if (dubTempDir) {
      fs.rmSync(dubTempDir, { recursive: true, force: true });
    }
    if (wmTempDir) {
      fs.rmSync(wmTempDir, { recursive: true, force: true });
    }
  }
}

module.exports = {
  getEngineStatus,
  cancelActiveJob,
  downloadLamaModel,
  downloadSeedVcModels,
  detectHardsubLocal,
  detectWatermarkLocal,
  scanVideoWatermark,
  renderWatermarkPng,
  ocrVideoHardsubLocal,
  transcribeAudioLocal,
  translateFreeLocal,
  previewVoice,
  buildDubbingPreviewTrack,
  analyzeAndTranslateVideo,
  retranslateOnly,
  exportSubtitledVideo
};
