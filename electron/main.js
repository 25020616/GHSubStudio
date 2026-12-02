const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');

const { loadConfig, saveConfig } = require('../services/config');
const { probeVideo, killAllActiveChildren } = require('../services/ffmpeg');
const { generateSrt } = require('../services/subtitle');
const {
  getEngineStatus,
  cancelActiveJob,
  downloadLamaModel,
  downloadSeedVcModels,
  scanVideoWatermark,
  previewVoice,
  buildDubbingPreviewTrack,
  analyzeAndTranslateVideo,
  retranslateOnly,
  exportSubtitledVideo
} = require('../services/pipeline');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1120,
    minHeight: 700,
    title: 'GHSub Studio — Dịch, Xóa Sub, Watermark & Lồng Tiếng AI',
    backgroundColor: '#0a0e18',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function sendProgress(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('subviet:progress', { channel, ...payload });
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  try {
    cancelActiveJob();
    killAllActiveChildren();
  } catch {
    // ignore
  }
  try {
    const dubCacheDir = path.join(os.tmpdir(), 'subviet-dub-cache');
    if (fs.existsSync(dubCacheDir)) {
      fs.rmSync(dubCacheDir, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup errors
  }
});

// ========================
// IPC HANDLERS
// ========================

ipcMain.handle('subviet:get-config', () => loadConfig());

ipcMain.handle('subviet:save-config', (_event, partial) => saveConfig(partial));

ipcMain.handle('subviet:engine-status', async () => getEngineStatus(loadConfig()));

ipcMain.handle('subviet:cancel-job', () => cancelActiveJob());

ipcMain.handle('subviet:download-lama', async () => {
  return downloadLamaModel((ev) => sendProgress('download', ev));
});

ipcMain.handle('subviet:download-seedvc', async () => {
  return downloadSeedVcModels((ev) => sendProgress('download-vc', ev));
});

ipcMain.handle('subviet:pick-video', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Chọn video cần làm phụ đề Tiếng Việt',
    properties: ['openFile'],
    filters: [
      {
        name: 'Video Files',
        extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'flv', 'wmv', 'm4v', 'ts']
      },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('subviet:probe-video', async (_event, videoPath) => {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error('Không tìm thấy file video này trên ổ đĩa.');
  }
  const meta = await probeVideo(videoPath);
  return {
    ...meta,
    fileUrl: pathToFileURL(videoPath).href
  };
});

ipcMain.handle('subviet:detect-watermark', async (_event, videoPath) => {
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error('Hãy mở một file video trước khi quét Watermark.');
  }
  return scanVideoWatermark(videoPath);
});

ipcMain.handle('subviet:analyze-video', async (_event, payload) => {
  const config = loadConfig();
  return analyzeAndTranslateVideo({
    videoPath: payload.videoPath,
    tone: payload.tone || config.defaultTone,
    customContext: payload.customContext || '',
    forceMode: payload.forceMode || 'auto',
    dubbingMode: Boolean(payload.dubbingMode),
    targetLang: payload.targetLang || config.targetLang || 'vi',
    config,
    onProgress: (ev) => sendProgress('analyze', ev)
  });
});

ipcMain.handle('subviet:retranslate', async (_event, payload) => {
  const config = loadConfig();
  return retranslateOnly({
    entries: payload.entries || [],
    tone: payload.tone || config.defaultTone,
    customContext: payload.customContext || '',
    dubbingMode: Boolean(payload.dubbingMode),
    targetLang: payload.targetLang || config.targetLang || 'vi',
    config,
    onProgress: (ev) => sendProgress('analyze', ev)
  });
});

ipcMain.handle('subviet:preview-voice', async (_event, payload) => {
  const config = loadConfig();
  return previewVoice({
    ...(payload || {}),
    config,
    onProgress: (ev) => sendProgress('preview', ev)
  });
});

ipcMain.handle('subviet:build-dub-track', async (_event, payload) => {
  const config = loadConfig();
  const res = await buildDubbingPreviewTrack({
    entries: payload.entries || [],
    duration: payload.duration || 0,
    dubbing: payload.dubbing || {},
    targetLang: payload.targetLang || config.targetLang || 'vi',
    videoPath: payload.videoPath || '',
    config,
    onProgress: (ev) => sendProgress('analyze', ev)
  });
  return {
    ok: true,
    wavPath: res.wavPath,
    audioUrl: pathToFileURL(res.wavPath).href
  };
});

ipcMain.handle('subviet:export-video', async (_event, payload) => {
  const config = loadConfig();
  const targetLang = payload.targetLang || config.targetLang || 'vi';
  const langTag = targetLang === 'en' ? 'en' : 'vi';
  const parsed = path.parse(payload.videoPath);
  const hasEntries = Array.isArray(payload.entries) && payload.entries.length > 0;
  const suffix = !hasEntries
    ? '_zuusub'
    : payload.dubbing?.enabled
      ? (payload.dubbing.burnSubtitles === false ? `_dub_${langTag}` : `_sub_dub_${langTag}`)
      : (langTag === 'en' ? '_engsub' : '_vietsub');
  const defaultOut = path.join(parsed.dir, `${parsed.name}${suffix}.mp4`);

  const saveRes = await dialog.showSaveDialog(mainWindow, {
    title: targetLang === 'en' ? 'Chọn nơi lưu video Tiếng Anh' : 'Chọn nơi lưu video Tiếng Việt',
    defaultPath: defaultOut,
    filters: [{ name: 'MP4 Video', extensions: ['mp4'] }]
  });

  if (saveRes.canceled || !saveRes.filePath) {
    return { canceled: true };
  }

  const outputPath = saveRes.filePath;
  await exportSubtitledVideo({
    videoPath: payload.videoPath,
    outputPath,
    meta: payload.meta,
    entries: payload.entries,
    style: payload.style,
    removeHardsub: Boolean(payload.removeHardsub),
    removalMode: payload.removalMode || 'fast',
    fastMethod: payload.fastMethod || 'delogo',
    aiMethod: payload.aiMethod || 'lama',
    aiMaskMode: payload.aiMaskMode || 'text',
    roi: payload.roi,
    watermark: payload.watermark || null,
    dubbing: payload.dubbing || null,
    targetLang,
    config,
    prebuiltDubWavPath: payload.prebuiltDubWavPath || null,
    alsoSaveSrt: payload.alsoSaveSrt !== false,
    onProgress: (ev) => sendProgress('export', ev)
  });

  return { canceled: false, outputPath };
});

ipcMain.handle('subviet:export-srt', async (_event, payload) => {
  const langTag = payload.targetLang === 'en' ? 'en' : 'vi';
  const parsed = path.parse(payload.videoPath || 'subtitle.mp4');
  const defaultOut = path.join(parsed.dir, `${parsed.name}.${langTag}.srt`);

  const saveRes = await dialog.showSaveDialog(mainWindow, {
    title: 'Lưu file phụ đề SRT',
    defaultPath: defaultOut,
    filters: [{ name: 'SubRip Subtitle (*.srt)', extensions: ['srt'] }]
  });

  if (saveRes.canceled || !saveRes.filePath) {
    return { canceled: true };
  }

  const srt = '\uFEFF' + generateSrt(payload.entries || [], 'vietnamese');
  fs.writeFileSync(saveRes.filePath, srt, 'utf8');
  return { canceled: false, outputPath: saveRes.filePath };
});

ipcMain.handle('subviet:show-in-folder', (_event, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
  }
});

ipcMain.handle('subviet:open-external', (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    shell.openExternal(url);
  }
});
