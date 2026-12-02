const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('subviet', {
  getPathForFile: (file) => webUtils.getPathForFile(file),
  getConfig: () => ipcRenderer.invoke('subviet:get-config'),
  saveConfig: (partial) => ipcRenderer.invoke('subviet:save-config', partial),
  getEngineStatus: () => ipcRenderer.invoke('subviet:engine-status'),
  cancelJob: () => ipcRenderer.invoke('subviet:cancel-job'),
  downloadLamaModel: () => ipcRenderer.invoke('subviet:download-lama'),
  downloadSeedVcModels: () => ipcRenderer.invoke('subviet:download-seedvc'),
  pickVideo: () => ipcRenderer.invoke('subviet:pick-video'),
  probeVideo: (videoPath) => ipcRenderer.invoke('subviet:probe-video', videoPath),
  detectWatermark: (videoPath) => ipcRenderer.invoke('subviet:detect-watermark', videoPath),
  analyzeVideo: (payload) => ipcRenderer.invoke('subviet:analyze-video', payload),
  retranslate: (payload) => ipcRenderer.invoke('subviet:retranslate', payload),
  previewVoice: (payload) => ipcRenderer.invoke('subviet:preview-voice', payload),
  buildDubTrack: (payload) => ipcRenderer.invoke('subviet:build-dub-track', payload),
  exportVideo: (payload) => ipcRenderer.invoke('subviet:export-video', payload),
  exportSrt: (payload) => ipcRenderer.invoke('subviet:export-srt', payload),
  showInFolder: (filePath) => ipcRenderer.invoke('subviet:show-in-folder', filePath),
  openExternal: (url) => ipcRenderer.invoke('subviet:open-external', url),
  onProgress: (handler) => {
    const wrapped = (_event, data) => handler(data);
    ipcRenderer.on('subviet:progress', wrapped);
    return () => ipcRenderer.removeListener('subviet:progress', wrapped);
  }
});
