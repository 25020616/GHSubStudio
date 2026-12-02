const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  getFfmpegBin,
  runCommand,
  probeVideo,
  extractSoftsub,
  extractSampleFrames,
  extractAudioForAI,
  createVideoProxyForAI
} = require('../services/ffmpeg');
const { parseSrt, generateAss } = require('../services/subtitle');
const { DEFAULT_CONFIG } = require('../services/config');
const {
  getEngineStatus,
  detectHardsubLocal,
  analyzeAndTranslateVideo,
  exportSubtitledVideo
} = require('../services/pipeline');

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subviet-smoke-'));
  console.log('Temp test dir:', tempDir);

  try {
    // 1. Engine Status (GPU + Ollama)
    const status = await getEngineStatus(DEFAULT_CONFIG);
    console.log('[1/7] Engine status:', JSON.stringify(status));
    if (!status.ok) throw new Error('Python engine status failed');

    // 2. Generate synthetic 3s 720p video with burned-in English hardsub at bottom
    const hardsubVideo = path.join(tempDir, 'sample_hardsub.mp4');
    const origAss = path.join(tempDir, 'orig_hardsub.ass');
    fs.writeFileSync(
      origAss,
      generateAss(
        [{ id: 1, start: 0.2, end: 2.8, vietnamese: 'Good morning everyone, welcome back!' }],
        1280,
        720,
        { fontName: 'Arial', fontSize: 36, marginBottom: 42 }
      ),
      'utf8'
    );

    await runCommand(
      getFfmpegBin(),
      [
        '-y',
        '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=3',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
        '-vf', 'ass=orig_hardsub.ass',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-shortest',
        hardsubVideo
      ],
      { cwd: tempDir }
    );

    const meta = await probeVideo(hardsubVideo);
    console.log('[2/7] Probed hardsub MP4:', { w: meta.width, h: meta.height, dur: meta.duration });

    // 3. Test Local RapidOCR Hardsub Detection (0 API key!)
    const frames = await extractSampleFrames(hardsubVideo, meta.duration, path.join(tempDir, 'frames'), 4);
    const localDet = await detectHardsubLocal(frames);
    console.log('[3/7] Local RapidOCR Hardsub Detection:', localDet);
    if (!localDet.hasHardsub) throw new Error('RapidOCR failed to detect synthetic hardsub!');

    // 4. Test FULL Mode 1 Offline Analyze & Translate (RapidOCR -> Zero-Key Free Vietnamese Translation!)
    const offlineResult = await analyzeAndTranslateVideo({
      videoPath: hardsubVideo,
      tone: 'natural',
      customContext: '',
      forceMode: 'auto',
      config: { ...DEFAULT_CONFIG, provider: 'offline', offlineTranslator: 'auto' },
      onProgress: (ev) => console.log(`   [offline ${ev.percent}%] ${ev.message}`)
    });
    console.log('[4/7] Full Offline Mode result:', {
      mode: offlineResult.detection.mode,
      language: offlineResult.detection.language,
      entries: offlineResult.entries
    });
    if (!offlineResult.entries.length || !offlineResult.entries[0].vietnamese) {
      throw new Error('Offline mode returned empty Vietnamese subtitles!');
    }
    if (offlineResult.entries[0].vietnamese === offlineResult.entries[0].original) {
      throw new Error('Offline translation did not translate into Vietnamese!');
    }

    // 5. Generate MKV with embedded softsub & verify extraction
    const srtFile = path.join(tempDir, 'orig.srt');
    fs.writeFileSync(
      srtFile,
      '1\n00:00:00,200 --> 00:00:02,500\nHow are you doing today?\n',
      'utf8'
    );
    const softsubMkv = path.join(tempDir, 'sample_softsub.mkv');
    await runCommand(getFfmpegBin(), [
      '-y',
      '-i', hardsubVideo,
      '-i', srtFile,
      '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'srt',
      '-metadata:s:s:0', 'language=eng',
      softsubMkv
    ]);

    const mkvMeta = await probeVideo(softsubMkv);
    if (!mkvMeta.hasTextSoftsub) throw new Error('Expected softsub detection to be true');
    const extractedSrt = await extractSoftsub(
      softsubMkv,
      mkvMeta.softsubs[0].streamIndex,
      path.join(tempDir, 'out.srt')
    );
    const parsed = parseSrt(extractedSrt);
    console.log('[5/7] Softsub extracted & parsed:', parsed.length, 'entries');

    // 6. Test proxy + audio extraction + Fast removal
    const proxy = await createVideoProxyForAI(hardsubVideo, meta.duration, true, path.join(tempDir, 'proxy.mp4'));
    const audio = await extractAudioForAI(hardsubVideo, path.join(tempDir, 'audio.mp3'));
    const outFastPath = path.join(tempDir, 'out_fast_delogo.mp4');
    await exportSubtitledVideo({
      videoPath: hardsubVideo,
      outputPath: outFastPath,
      meta,
      entries: offlineResult.entries,
      style: DEFAULT_CONFIG.subtitleStyle,
      removeHardsub: true,
      removalMode: 'fast',
      fastMethod: 'delogo',
      roi: offlineResult.detection.box,
      alsoSaveSrt: true
    });
    console.log('[6/7] Proxy/Audio & Fast Render OK:', {
      proxyKB: Math.round(fs.statSync(proxy).size / 1024),
      audioKB: Math.round(fs.statSync(audio).size / 1024),
      outFastKB: Math.round(fs.statSync(outFastPath).size / 1024)
    });

    // 7. Test Python AI Inpainting pipeline (OpenCV single-pass piped + ASS burn-in)
    const outAiPath = path.join(tempDir, 'out_ai_opencv.mp4');
    await exportSubtitledVideo({
      videoPath: hardsubVideo,
      outputPath: outAiPath,
      meta,
      entries: offlineResult.entries,
      style: DEFAULT_CONFIG.subtitleStyle,
      removeHardsub: true,
      removalMode: 'ai',
      aiMethod: 'opencv',
      aiMaskMode: 'text',
      roi: offlineResult.detection.box,
      alsoSaveSrt: true
    });
    console.log('[7/7] Python AI Inpainting single-pass OK:', {
      outAiKB: Math.round(fs.statSync(outAiPath).size / 1024)
    });

    console.log('\nALL 7/7 SMOKE TESTS (INCLUDING FULL OFFLINE ZERO-KEY PIPELINE) PASSED!');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('SMOKE TEST FAILED:', err);
  process.exit(1);
});
