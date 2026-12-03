(() => {
  const api = window.subviet;
  const i18n = window.GHSubI18n || {
    getLang: () => 'en',
    setLang: (l) => (l === 'vi' ? 'vi' : 'en'),
    t: (k) => k,
    voiceLabel: (id, fb) => fb || id,
    applyDom: () => {}
  };
  const t = (key, vars) => i18n.t(key, vars);

  const VOICE_CATALOG = {
    vi: {
      male: [
        { id: 'male_young', label: 'Nam — Trẻ trung, năng động (Vlog / Đời thường)' },
        { id: 'male_mc', label: 'Nam — MC Truyền hình / Thời sự (Rõ chữ, chuyên nghiệp)' },
        { id: 'male_warm', label: 'Nam — Trầm ấm, kể chuyện / Phim ảnh (Cảm xúc)' },
        { id: 'male_review', label: 'Nam — Review nhanh / TikTok / Douyin (Nhịp nhanh, cuốn)' },
        { id: 'male_deep', label: 'Nam — Trầm sâu, uy lực / Phim tài liệu' }
      ],
      female: [
        { id: 'female_young', label: 'Nữ — Trẻ trung, tươi tắn (Thân thiện, tự nhiên)' },
        { id: 'female_mc', label: 'Nữ — MC Phát thanh viên / Chuẩn mực (Bản tin)' },
        { id: 'female_gentle', label: 'Nữ — Dịu dàng, tâm sự / Kể chuyện (Êm ái)' },
        { id: 'female_review', label: 'Nữ — Review năng động / Vlog / Douyin (Bắt tai)' },
        { id: 'female_anime', label: 'Nữ — Cao trong, dễ thương / Anime (Nhí nhảnh)' }
      ]
    },
    en: {
      male: [
        { id: 'en_male_young', label: 'Male — Young, Energetic (US Andrew)' },
        { id: 'en_male_mc', label: 'Male — News Anchor / Broadcast (US Brian)' },
        { id: 'en_male_warm', label: 'Male — Warm Storyteller / Cinema' },
        { id: 'en_male_review', label: 'Male — Fast Review / YouTube / Shorts' },
        { id: 'en_male_deep', label: 'Male — Deep Documentary / Cinematic' }
      ],
      female: [
        { id: 'en_female_young', label: 'Female — Young, Bright (US Ava)' },
        { id: 'en_female_mc', label: 'Female — Broadcast Anchor (US Emma)' },
        { id: 'en_female_gentle', label: 'Female — Gentle, Intimate / Storytelling' },
        { id: 'en_female_review', label: 'Female — Energetic Vlog / TikTok (US Jenny)' },
        { id: 'en_female_anime', label: 'Female — Expressive, Cute / Anime' }
      ]
    }
  };

  const state = {
    uiLang: 'en', // 'en' (default) | 'vi'
    config: null,
    engine: null,
    videoPath: null,
    meta: null,
    detection: null,
    detectionBadgeState: { kind: 'idle', key: 'detectIdle', vars: null },
    entries: [],
    targetLang: 'vi', // 'vi' | 'en'
    roi: { x: 0.06, y: 0.78, w: 0.88, h: 0.16 },
    removeHardsub: false,
    removalMode: 'fast',
    fastMethod: 'delogo',
    aiMethod: 'lama',
    aiMaskMode: 'text',
    watermark: {
      removeEnabled: false,
      removeMethod: 'delogo',
      removeAllDetected: true,
      hasWatermark: false,
      roi: { x: 0.74, y: 0.03, w: 0.23, h: 0.08 },
      detectedCorner: 'top-right',
      detectedBoxes: [],
      detectReason: '',
      replaceEnabled: false,
      text: 'ZuuSub',
      style: 'pill',
      position: 'auto',
      scale: 1.0,
      opacity: 0.88
    },
    dubbing: {
      enabled: false,
      voiceMode: 'preset', // 'preset' | 'clone_local' | 'clone_api'
      cloneApiProvider: 'fish', // 'fish' | 'elevenlabs'
      cloneDiffusionSteps: 20,
      cloneRefStart: '',
      cloneRefEnd: '',
      gender: 'male',
      preset: 'male_mc',
      enPreset: 'en_male_mc',
      rateOffset: 0,
      pitchOffset: 0,
      autoSync: true,
      originalVolume: 0,
      burnSubtitles: true
    },
    dubTrackWavPath: null,
    dubTrackUrl: null,
    dubTrackSignature: null,
    style: {
      fontName: 'Segoe UI',
      fontSize: 28,
      primaryColor: '#FFFFFF',
      outlineColor: '#0B0E14',
      outlineSize: 2.6,
      shadowDepth: 1.4,
      marginBottom: 34,
      boxEnabled: false,
      boxColor: '#0B0E14',
      boxOpacity: 0.62,
      bold: true
    },
    busy: false,
    lastOutputPath: null,
    activeLineId: null
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const el = {
    welcomeView: $('welcome-view'),
    studioView: $('studio-view'),
    dropzoneCard: $('dropzone-card'),
    globalDropOverlay: $('global-drop-overlay'),

    badgeProvider: $('badge-provider'),
    badgeProviderText: $('badge-provider-text'),
    badgeGpu: $('badge-gpu'),
    badgeGpuText: $('badge-gpu-text'),
    settingsAlertDot: $('settings-alert-dot'),

    uiLangSwitch: $('ui-lang-switch'),
    uiLangPill: $('ui-lang-pill'),
    btnUiLangEn: $('btn-ui-lang-en'),
    btnUiLangVi: $('btn-ui-lang-vi'),
    btnToggleTheme: $('btn-toggle-theme'),
    iconThemeSun: $('icon-theme-sun'),
    iconThemeMoon: $('icon-theme-moon'),
    btnOpenVideo: $('btn-open-video'),
    btnWelcomePick: $('btn-welcome-pick'),
    btnOpenSettings: $('btn-open-settings'),

    fileName: $('file-name'),
    fileSpecs: $('file-specs'),
    detectionBadge: $('detection-badge'),

    videoStage: $('video-stage'),
    videoPlayer: $('video-player'),
    videoOverlay: $('video-overlay'),
    roiBox: $('roi-box'),
    wmRoiBox: $('wm-roi-box'),
    liveWmPreview: $('live-wm-preview'),
    liveWmText: $('live-wm-text'),
    liveSubWrap: $('live-sub-wrap'),
    liveSubText: $('live-sub-text'),

    selectQuickProvider: $('select-quick-provider'),
    selectForceMode: $('select-force-mode'),
    selectTone: $('select-tone'),
    inputContext: $('input-context'),
    targetLangSwitch: $('target-lang-switch'),
    targetLangPill: $('target-lang-pill'),
    btnLangVi: $('btn-lang-vi'),
    btnLangEn: $('btn-lang-en'),
    btnAnalyze: $('btn-analyze'),
    btnCancelAnalyze: $('btn-cancel-analyze'),
    btnRetranslate: $('btn-retranslate'),
    analyzeProgress: $('analyze-progress'),
    analyzeProgressText: $('analyze-progress-text'),
    analyzeProgressPct: $('analyze-progress-pct'),
    analyzeProgressFill: $('analyze-progress-fill'),
    analyzeErrorBox: $('analyze-error-box'),
    analyzeErrorText: $('analyze-error-text'),
    btnDismissAnalyzeErr: $('btn-dismiss-analyze-err'),
    contextSummaryBox: $('context-summary-box'),

    chkRemoveHardsub: $('chk-remove-hardsub'),
    removalOptionsWrap: $('removal-options-wrap'),
    cardModeFast: $('card-mode-fast'),
    cardModeAi: $('card-mode-ai'),
    fastSuboptions: $('fast-suboptions'),
    aiSuboptions: $('ai-suboptions'),
    selectFastMethod: $('select-fast-method'),
    selectAiMethod: $('select-ai-method'),
    selectAiMask: $('select-ai-mask'),
    btnResetRoi: $('btn-reset-roi'),

    wmActiveDot: $('wm-active-dot'),
    chkRemoveWatermark: $('chk-remove-watermark'),
    wmDetectStatus: $('wm-detect-status'),
    btnScanWatermark: $('btn-scan-watermark'),
    wmRemoveOptions: $('wm-remove-options'),
    selectWmMethod: $('select-wm-method'),
    btnResetWmRoi: $('btn-reset-wm-roi'),
    chkWmRemoveAll: $('chk-wm-remove-all'),
    chkReplaceWatermark: $('chk-replace-watermark'),
    wmReplaceOptions: $('wm-replace-options'),
    inputWmText: $('input-wm-text'),
    selectWmPosition: $('select-wm-position'),
    selectWmStyle: $('select-wm-style'),
    wmScale: $('wm-scale'),
    wmScaleVal: $('wm-scale-val'),
    wmOpacity: $('wm-opacity'),
    wmOpacityVal: $('wm-opacity-val'),

    tabDubbingLabel: $('tab-dubbing-label'),
    dubSwitchTitle: $('dub-switch-title'),
    dubActiveDot: $('dub-active-dot'),
    studioTabsHeader: $('studio-tabs-header'),
    tabsSelectedPill: $('tabs-selected-pill'),
    tabsGhostPill: $('tabs-ghost-pill'),
    voiceModeSwitch: $('voice-mode-switch'),
    voiceModePill: $('voice-mode-pill'),
    dubPresetPanel: $('dub-preset-panel'),
    dubCloneLocalPanel: $('dub-clone-local-panel'),
    dubCloneApiPanel: $('dub-clone-api-panel'),
    dubCloneRefRow: $('dub-clone-ref-row'),
    cloneLocalGpuBadge: $('clone-local-gpu-badge'),
    btnPreviewCloneLocal: $('btn-preview-clone-local'),
    btnPreviewCloneApi: $('btn-preview-clone-api'),
    selectCloneSteps: $('select-clone-steps'),
    selectCloneBaseGender: $('select-clone-base-gender'),
    selectCloneApiProvider: $('select-clone-api-provider'),
    btnOpenCloneKeys: $('btn-open-clone-keys'),
    dubRefStart: $('dub-ref-start'),
    dubRefEnd: $('dub-ref-end'),
    labelVoicePreset: $('label-voice-preset'),
    labelBurnSubs: $('label-burn-subs'),
    genderSwitch: $('gender-switch'),
    genderSelectedPill: $('gender-selected-pill'),
    chkEnableDub: $('chk-enable-dub'),
    dubOptionsWrap: $('dub-options-wrap'),
    btnGenderMale: $('btn-gender-male'),
    btnGenderFemale: $('btn-gender-female'),
    btnPreviewVoice: $('btn-preview-voice'),
    selectVoicePreset: $('select-voice-preset'),
    dubRate: $('dub-rate'),
    dubRateVal: $('dub-rate-val'),
    dubPitch: $('dub-pitch'),
    dubPitchVal: $('dub-pitch-val'),
    dubOrigVol: $('dub-orig-vol'),
    dubOrigVolVal: $('dub-orig-vol-val'),
    dubAutoSync: $('dub-auto-sync'),
    dubBurnSubs: $('dub-burn-subs'),
    dubTrackStatus: $('dub-track-status'),
    btnBuildDub: $('btn-build-dub'),
    voicePreviewAudio: $('voice-preview-audio'),
    dubSyncAudio: $('dub-sync-audio'),

    styleFont: $('style-font'),
    styleSize: $('style-size'),
    styleSizeVal: $('style-size-val'),
    styleMargin: $('style-margin'),
    styleMarginVal: $('style-margin-val'),
    styleColor: $('style-color'),
    styleOutline: $('style-outline'),
    styleBold: $('style-bold'),
    styleBox: $('style-box'),

    editorHeading: $('editor-heading'),
    subCount: $('sub-count'),
    btnAddLine: $('btn-add-line'),
    btnExportSrt: $('btn-export-srt'),
    subtitleList: $('subtitle-list'),

    chkSaveSrt: $('chk-save-srt'),
    labelSaveSrt: $('label-save-srt'),
    btnExportVideo: $('btn-export-video'),
    exportProgress: $('export-progress'),
    exportProgressText: $('export-progress-text'),
    exportProgressPct: $('export-progress-pct'),
    btnCancelExport: $('btn-cancel-export'),
    exportProgressFill: $('export-progress-fill'),
    exportDoneBanner: $('export-done-banner'),
    exportDoneText: $('export-done-text'),
    btnOpenOutputFolder: $('btn-open-output-folder'),

    // Settings Modal
    settingsModal: $('settings-modal'),
    btnCloseSettings: $('btn-close-settings'),
    btnCancelSettings: $('btn-cancel-settings'),
    btnSaveSettings: $('btn-save-settings'),
    offlineFields: $('offline-fields'),
    groqFields: $('groq-fields'),
    geminiFields: $('gemini-fields'),
    cfgWhisperModel: $('cfg-whisper-model'),
    cfgOfflineTranslator: $('cfg-offline-translator'),
    cfgOllamaUrl: $('cfg-ollama-url'),
    cfgOllamaModel: $('cfg-ollama-model'),
    ollamaStatusLine: $('ollama-status-line'),
    btnCheckOllama: $('btn-check-ollama'),
    btnOpenOllama: $('btn-open-ollama'),
    cfgGroqKey: $('cfg-groq-key'),
    cfgGroqModel: $('cfg-groq-model'),
    cfgGroqWhisper: $('cfg-groq-whisper'),
    linkGroq: $('link-groq'),
    cfgGeminiKey: $('cfg-gemini-key'),
    cfgGeminiModel: $('cfg-gemini-model'),
    linkAistudio: $('link-aistudio'),
    engineGpuLine: $('engine-gpu-line'),
    engineModelLine: $('engine-model-line'),
    btnDownloadLama: $('btn-download-lama'),
    downloadProgress: $('download-progress'),
    downloadProgressText: $('download-progress-text'),
    downloadProgressPct: $('download-progress-pct'),
    downloadProgressFill: $('download-progress-fill'),

    // Voice Cloning Settings
    engineVcGpuLine: $('engine-vc-gpu-line'),
    engineVcModelLine: $('engine-vc-model-line'),
    btnDownloadSeedvc: $('btn-download-seedvc'),
    vcDownloadProgress: $('vc-download-progress'),
    vcDownloadProgressText: $('vc-download-progress-text'),
    vcDownloadProgressPct: $('vc-download-progress-pct'),
    vcDownloadProgressFill: $('vc-download-progress-fill'),
    cfgFishKey: $('cfg-fish-key'),
    cfgFishModel: $('cfg-fish-model'),
    linkFish: $('link-fish'),
    cfgElevenlabsKey: $('cfg-elevenlabs-key'),
    cfgElevenlabsModel: $('cfg-elevenlabs-model'),
    linkElevenlabs: $('link-elevenlabs'),

    toastContainer: $('toast-container')
  };

  function cleanErrorMessage(err) {
    const raw = String(err?.message || err || t('errUnknown'));
    return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim();
  }

  function showAnalyzeError(message) {
    el.analyzeErrorText.textContent = t('errPrefix', { msg: message });
    el.analyzeErrorBox.classList.remove('hidden');
    el.analyzeErrorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function hideAnalyzeError() {
    el.analyzeErrorBox.classList.add('hidden');
  }

  function showToast(message, type = 'info', durationMs = 5000) {
    const node = document.createElement('div');
    node.className = `toast toast-${type}`;
    const span = document.createElement('span');
    span.textContent = message;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.innerHTML = '&times;';
    closeBtn.setAttribute('aria-label', t('ariaCloseToast'));

    const dismiss = () => {
      if (node._dismissed) return;
      node._dismissed = true;
      node.style.opacity = '0';
      node.style.transition = 'opacity 0.2s ease';
      setTimeout(() => node.remove(), 220);
    };
    closeBtn.addEventListener('click', dismiss);
    node.append(span, closeBtn);
    el.toastContainer.appendChild(node);
    setTimeout(dismiss, durationMs);
  }

  function formatClock(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
  }

  function parseClock(str) {
    const clean = String(str || '').trim().replace(',', '.');
    if (/^\d+(\.\d+)?$/.test(clean)) return Math.max(0, parseFloat(clean));
    const parts = clean.split(':').map((n) => parseFloat(n));
    if (parts.some((n) => Number.isNaN(n))) return null;
    if (parts.length === 2) return Math.max(0, parts[0] * 60 + parts[1]);
    if (parts.length === 3) return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    return null;
  }

  function formatDurationShort(sec) {
    const total = Math.round(Number(sec) || 0);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function hasValidApiKey() {
    if (!state.config) return false;
    const p = state.config.provider || 'offline';
    if (p === 'offline') return true;
    if (p === 'groq') return Boolean(state.config.groqApiKey?.trim());
    return Boolean(state.config.geminiApiKey?.trim());
  }

  function refreshTopBadges() {
    if (!state.config) return;
    const p = state.config.provider || 'offline';
    const keyOk = hasValidApiKey();

    if (el.selectQuickProvider) {
      el.selectQuickProvider.value = p;
    }

    if (p === 'offline') {
      const ollamaOk = state.engine?.ollama?.running && state.engine.ollama.models?.length > 0;
      el.badgeProviderText.textContent = ollamaOk
        ? t('badgeOfflineOllama')
        : t('badgeOfflineFree');
    } else if (p === 'groq') {
      const m = (state.config.groqModel || 'qwen/qwen3.8-27b').split('/').pop();
      el.badgeProviderText.textContent = keyOk ? `Groq Free • ${m}` : t('badgeGroqMissing');
    } else {
      const m = state.config.geminiModel || 'gemini-3.8-flash';
      el.badgeProviderText.textContent = keyOk ? `Gemini • ${m}` : t('badgeGeminiMissing');
    }

    const pDot = el.badgeProvider.querySelector('.dot');
    pDot.className = `dot ${keyOk ? 'dot-ok' : 'dot-warn'}`;
    el.settingsAlertDot.classList.toggle('hidden', keyOk);
  }

  function refreshEngineUI() {
    const gDot = el.badgeGpu.querySelector('.dot');
    if (!state.engine || !state.engine.ok) {
      el.badgeGpuText.textContent = t('badgeEngineNotReady');
      gDot.className = 'dot dot-warn';
      el.engineGpuLine.textContent = t('engineNoConnect');
      return;
    }

    const ort = state.engine.onnxruntime || {};
    const gpuLabel = ort.hasGpu ? ort.gpuBackend : 'CPU';
    el.badgeGpuText.textContent = state.engine.lamaModelReady
      ? t('badgeInpaintReady', { gpu: gpuLabel })
      : t('badgeLamaMissing', { gpu: gpuLabel });
    gDot.className = `dot ${ort.hasGpu ? 'dot-ok' : 'dot-warn'}`;

    el.engineGpuLine.textContent = t('engineHwLine', {
      py: state.engine.python,
      cv: state.engine.opencv,
      gpu: gpuLabel
    });
    if (state.engine.lamaModelReady) {
      el.engineModelLine.textContent = t('engineLamaReady', { size: state.engine.lamaModelSizeMB });
      el.btnDownloadLama.textContent = t('btnDownloaded');
      el.btnDownloadLama.disabled = true;
    } else {
      el.engineModelLine.textContent = t('engineLamaNotReady');
      el.btnDownloadLama.textContent = t('btnDownloadLamaSize');
      el.btnDownloadLama.disabled = false;
    }

    // Ollama local status
    const ol = state.engine.ollama;
    if (el.ollamaStatusLine) {
      if (ol?.running && ol.models?.length > 0) {
        el.ollamaStatusLine.innerHTML = t('ollamaRunningHtml', {
          models: escapeHtml(ol.models.slice(0, 4).join(', '))
        });
      } else if (ol?.running) {
        el.ollamaStatusLine.textContent = t('ollamaNoModels');
      } else {
        el.ollamaStatusLine.textContent = t('ollamaNotRunning');
      }
    }
    // Voice Cloning (Seed-VC GPU) status
    const vc = state.engine.voiceClone || {};
    if (el.engineVcGpuLine && el.engineVcModelLine && el.btnDownloadSeedvc) {
      if (vc.cudaAvailable) {
        el.engineVcGpuLine.innerHTML = t('vcCudaReadyHtml', {
          gpu: escapeHtml(vc.gpuName || 'NVIDIA GPU')
        });
        if (el.cloneLocalGpuBadge) {
          el.cloneLocalGpuBadge.textContent = t('cloneLocalBadgeGpu', {
            gpu: vc.gpuName || 'CUDA GPU'
          });
        }
      } else if (vc.seedVcInstalled) {
        el.engineVcGpuLine.textContent = t('vcCpuOnly');
      } else {
        el.engineVcGpuLine.textContent = t('vcNotInstalled');
      }

      if (vc.seedVcModelsReady) {
        el.engineVcModelLine.textContent = t('vcModelsReady');
        el.btnDownloadSeedvc.textContent = t('btnDownloaded');
        el.btnDownloadSeedvc.disabled = true;
      } else {
        el.engineVcModelLine.textContent = t('vcModelsNotReady');
        el.btnDownloadSeedvc.textContent = t('btnDownloadSeedvc');
        el.btnDownloadSeedvc.disabled = !vc.seedVcInstalled;
      }
    }

    refreshTopBadges();
  }

  // ==================================
  // VIDEO OVERLAY & INTERACTIVE ROI
  // ==================================

  function syncOverlayBounds() {
    const stageRect = el.videoStage.getBoundingClientRect();
    const vw = el.videoPlayer.videoWidth || state.meta?.width || 16;
    const vh = el.videoPlayer.videoHeight || state.meta?.height || 9;
    if (!stageRect.width || !stageRect.height || !vw || !vh) return;

    const stageRatio = stageRect.width / stageRect.height;
    const videoRatio = vw / vh;

    let renderW, renderH, offsetX, offsetY;
    if (videoRatio > stageRatio) {
      renderW = stageRect.width;
      renderH = stageRect.width / videoRatio;
      offsetX = 0;
      offsetY = (stageRect.height - renderH) / 2;
    } else {
      renderH = stageRect.height;
      renderW = stageRect.height * videoRatio;
      offsetX = (stageRect.width - renderW) / 2;
      offsetY = 0;
    }

    el.videoOverlay.style.left = `${offsetX}px`;
    el.videoOverlay.style.top = `${offsetY}px`;
    el.videoOverlay.style.width = `${renderW}px`;
    el.videoOverlay.style.height = `${renderH}px`;

    renderRoiBox();
    renderWmRoiBox();
    applyLiveSubtitleStyle();
    applyLiveWatermarkPreview();
  }

  function renderRoiBox() {
    if (!state.removeHardsub) {
      el.roiBox.classList.add('hidden');
      return;
    }
    el.roiBox.classList.remove('hidden');
    el.roiBox.style.left = `${(state.roi.x * 100).toFixed(3)}%`;
    el.roiBox.style.top = `${(state.roi.y * 100).toFixed(3)}%`;
    el.roiBox.style.width = `${(state.roi.w * 100).toFixed(3)}%`;
    el.roiBox.style.height = `${(state.roi.h * 100).toFixed(3)}%`;
  }

  function renderWmRoiBox() {
    if (!el.wmRoiBox) return;
    const wm = state.watermark;
    if (!wm.removeEnabled) {
      el.wmRoiBox.classList.add('hidden');
      return;
    }
    el.wmRoiBox.classList.remove('hidden');
    el.wmRoiBox.style.left = `${(wm.roi.x * 100).toFixed(3)}%`;
    el.wmRoiBox.style.top = `${(wm.roi.y * 100).toFixed(3)}%`;
    el.wmRoiBox.style.width = `${(wm.roi.w * 100).toFixed(3)}%`;
    el.wmRoiBox.style.height = `${(wm.roi.h * 100).toFixed(3)}%`;
    el.wmRoiBox.classList.toggle('label-bottom', wm.roi.y < 0.14);
    el.wmRoiBox.classList.toggle('label-right', wm.roi.x > 0.55);
  }

  function initWmRoiInteractions() {
    if (!el.wmRoiBox) return;
    let dragState = null;

    el.wmRoiBox.addEventListener('mousedown', (e) => {
      if (!state.watermark.removeEnabled) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.videoOverlay.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const handle = e.target.dataset.wmHandle || 'move';
      dragState = {
        handle,
        startX: e.clientX,
        startY: e.clientY,
        rect,
        orig: { ...state.watermark.roi }
      };
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragState) return;
      const dx = (e.clientX - dragState.startX) / dragState.rect.width;
      const dy = (e.clientY - dragState.startY) / dragState.rect.height;
      const o = dragState.orig;
      let { x, y, w, h } = o;

      if (dragState.handle === 'move') {
        x = Math.max(0.008, Math.min(0.992 - w, o.x + dx));
        y = Math.max(0.008, Math.min(0.992 - h, o.y + dy));
      } else {
        if (dragState.handle.includes('w')) {
          const nextX = Math.max(0.008, Math.min(o.x + o.w - 0.05, o.x + dx));
          w = o.w + (o.x - nextX);
          x = nextX;
        }
        if (dragState.handle.includes('e')) {
          w = Math.max(0.05, Math.min(0.992 - x, o.w + dx));
        }
        if (dragState.handle.includes('n')) {
          const nextY = Math.max(0.008, Math.min(o.y + o.h - 0.035, o.y + dy));
          h = o.h + (o.y - nextY);
          y = nextY;
        }
        if (dragState.handle.includes('s')) {
          h = Math.max(0.035, Math.min(0.992 - y, o.h + dy));
        }
      }

      state.watermark.roi = {
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4))
      };
      renderWmRoiBox();
      applyLiveWatermarkPreview();
    });

    window.addEventListener('mouseup', () => {
      dragState = null;
    });
  }

  function applyLiveWatermarkPreview() {
    if (!el.liveWmPreview || !el.liveWmText) return;
    const wm = state.watermark;
    if (!wm.replaceEnabled) {
      el.liveWmPreview.classList.add('hidden');
      return;
    }

    const rect = el.videoOverlay.getBoundingClientRect();
    const overlayW = rect.width || 480;
    const overlayH = rect.height || 270;

    const label = (wm.text || 'ZuuSub').trim() || 'ZuuSub';
    const style = wm.style || 'pill';
    const scale = Math.max(0.6, Math.min(2.0, Number(wm.scale) || 1.0));
    const opacity = Math.max(0.15, Math.min(1.0, Number(wm.opacity) || 0.88));

    el.liveWmText.textContent = label;
    el.liveWmPreview.className = `live-wm-preview wm-style-${style}`;
    el.liveWmPreview.style.opacity = String(opacity);

    // Match cmd_render_watermark baseline (26px at 720p) scaled proportionally to video preview overlay
    const pxFont = Math.max(8, Math.round((overlayH / 720) * 26 * scale));
    el.liveWmPreview.style.fontSize = `${pxFont}px`;

    const badgeW = el.liveWmPreview.offsetWidth || pxFont * label.length * 0.72;
    const badgeH = el.liveWmPreview.offsetHeight || pxFont * 1.65;
    const padX = Math.max(5, overlayW * 0.022);
    const padY = Math.max(5, overlayH * 0.025);

    let leftPx;
    let topPx;
    if (wm.position === 'auto' && wm.removeEnabled && wm.roi) {
      const rx = wm.roi.x * overlayW;
      const ry = wm.roi.y * overlayH;
      const rw = wm.roi.w * overlayW;
      const rh = wm.roi.h * overlayH;
      leftPx = rx + (rw - badgeW) / 2;
      topPx = ry + (rh - badgeH) / 2;
    } else {
      const effectiveCorner = wm.position === 'auto' ? (wm.detectedCorner || 'top-right') : wm.position;
      leftPx = overlayW - badgeW - padX;
      topPx = padY;
      if (effectiveCorner === 'top-left') {
        leftPx = padX;
        topPx = padY;
      } else if (effectiveCorner === 'bottom-left') {
        leftPx = padX;
        topPx = overlayH - badgeH - padY;
      } else if (effectiveCorner === 'bottom-right') {
        leftPx = overlayW - badgeW - padX;
        topPx = overlayH - badgeH - padY;
      }
    }

    const clampedLeft = Math.max(3, Math.min(overlayW - badgeW - 3, leftPx));
    const clampedTop = Math.max(3, Math.min(overlayH - badgeH - 3, topPx));
    el.liveWmPreview.style.left = `${clampedLeft}px`;
    el.liveWmPreview.style.top = `${clampedTop}px`;
  }

  function initRoiInteractions() {
    let dragState = null;

    el.roiBox.addEventListener('mousedown', (e) => {
      if (!state.removeHardsub) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = el.videoOverlay.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const handle = e.target.dataset.handle || 'move';
      dragState = {
        handle,
        startX: e.clientX,
        startY: e.clientY,
        rect,
        orig: { ...state.roi }
      };
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragState) return;
      const dx = (e.clientX - dragState.startX) / dragState.rect.width;
      const dy = (e.clientY - dragState.startY) / dragState.rect.height;
      const o = dragState.orig;
      let { x, y, w, h } = o;

      if (dragState.handle === 'move') {
        x = Math.max(0.01, Math.min(0.99 - w, o.x + dx));
        y = Math.max(0.01, Math.min(0.99 - h, o.y + dy));
      } else {
        if (dragState.handle.includes('w')) {
          const nextX = Math.max(0.01, Math.min(o.x + o.w - 0.1, o.x + dx));
          w = o.w + (o.x - nextX);
          x = nextX;
        }
        if (dragState.handle.includes('e')) {
          w = Math.max(0.1, Math.min(0.99 - x, o.w + dx));
        }
        if (dragState.handle.includes('n')) {
          const nextY = Math.max(0.01, Math.min(o.y + o.h - 0.05, o.y + dy));
          h = o.h + (o.y - nextY);
          y = nextY;
        }
        if (dragState.handle.includes('s')) {
          h = Math.max(0.05, Math.min(0.99 - y, o.h + dy));
        }
      }

      state.roi = {
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4))
      };
      renderRoiBox();
    });

    window.addEventListener('mouseup', () => {
      dragState = null;
    });
  }

  function applyLiveSubtitleStyle() {
    const overlayH = el.videoOverlay.getBoundingClientRect().height || 300;
    const scale = overlayH / 720;
    const s = state.style;

    const aspect = (state.meta?.width || 16) / (state.meta?.height || 9);
    const fontScale = aspect < 0.85 ? 0.82 : 1;
    const pxFont = Math.max(10, Math.round(s.fontSize * fontScale * scale));
    const pxMargin = Math.max(8, Math.round(s.marginBottom * scale));

    el.liveSubWrap.style.bottom = `${pxMargin}px`;
    el.liveSubText.style.fontFamily = `"${s.fontName}", "Segoe UI", sans-serif`;
    el.liveSubText.style.fontSize = `${pxFont}px`;
    el.liveSubText.style.fontWeight = s.bold ? '700' : '400';
    el.liveSubText.style.color = s.primaryColor;

    if (s.boxEnabled) {
      el.liveSubText.style.background = `rgba(11, 14, 20, ${s.boxOpacity ?? 0.65})`;
      el.liveSubText.style.textShadow = 'none';
    } else {
      el.liveSubText.style.background = 'transparent';
      const oc = s.outlineColor || '#0B0E14';
      el.liveSubText.style.textShadow =
        `-1.5px -1.5px 0 ${oc}, 1.5px -1.5px 0 ${oc}, -1.5px 1.5px 0 ${oc}, 1.5px 1.5px 0 ${oc}, 0 2px 5px rgba(0,0,0,0.85)`;
    }
  }

  function updateLiveSubtitleForTime(currentTime) {
    const active = state.entries.find(
      (e) => currentTime >= e.start && currentTime <= e.end
    );

    const hideSubPreview = state.dubbing.enabled && !state.dubbing.burnSubtitles;
    if (!hideSubPreview && active && (active.vietnamese || active.original)) {
      el.liveSubText.textContent = active.vietnamese || active.original;
      el.liveSubText.classList.remove('hidden');
    } else {
      el.liveSubText.classList.add('hidden');
    }

    const nextId = active ? active.id : null;
    if (nextId !== state.activeLineId) {
      state.activeLineId = nextId;
      const rows = el.subtitleList.querySelectorAll('.sub-row');
      rows.forEach((r) => {
        const match = Number(r.dataset.id) === nextId;
        r.classList.toggle('active', match);
        if (match) {
          r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      });
    }
  }

  // ==================================
  // SUBTITLE LIST RENDERING & EDITING
  // ==================================

  function canExportVideo() {
    return Boolean(
      state.videoPath &&
      (state.entries.length > 0 || state.watermark.removeEnabled || state.watermark.replaceEnabled)
    );
  }

  function renderSubtitleList() {
    el.subCount.textContent =
      state.entries.length === 1
        ? t('subCountSingle')
        : t('subCountPlural', { n: state.entries.length });
    const hasSubs = state.entries.length > 0;
    el.btnExportVideo.disabled = !canExportVideo() || state.busy;
    el.btnExportSrt.disabled = !hasSubs || state.busy;
    el.btnRetranslate.classList.toggle('hidden', !hasSubs);
    updateExportButtonLabel();

    if (!hasSubs) {
      const langLbl = getTargetLangLabel();
      el.subtitleList.innerHTML = `
        <div class="empty-sub-state">
          <div class="empty-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 6h16M4 12h10M4 18h13" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>
          </div>
          <p>${escapeHtml(t('emptyTitle'))}</p>
          <span>${t('emptyDescHtml', { lang: escapeHtml(langLbl) })}</span>
        </div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of state.entries) {
      const row = document.createElement('div');
      row.className = 'sub-row';
      row.dataset.id = String(entry.id);
      if (entry.id === state.activeLineId) row.classList.add('active');

      const head = document.createElement('div');
      head.className = 'sub-row-head';

      const meta = document.createElement('div');
      meta.className = 'sub-row-meta';

      const idxEl = document.createElement('span');
      idxEl.className = 'sub-idx';
      idxEl.textContent = `#${entry.id}`;

      const startInput = document.createElement('input');
      startInput.type = 'text';
      startInput.className = 'time-input';
      startInput.value = formatClock(entry.start);
      startInput.title = t('timeStartTitle');
      startInput.addEventListener('change', () => {
        const parsed = parseClock(startInput.value);
        if (parsed !== null) {
          entry.start = parsed;
          if (entry.end <= entry.start + 0.2) entry.end = entry.start + 1.2;
          startInput.value = formatClock(entry.start);
          endInput.value = formatClock(entry.end);
          updateLiveSubtitleForTime(el.videoPlayer.currentTime);
        } else {
          startInput.value = formatClock(entry.start);
        }
      });

      const arrow = document.createElement('span');
      arrow.textContent = '→';
      arrow.style.color = 'var(--text-3)';

      const endInput = document.createElement('input');
      endInput.type = 'text';
      endInput.className = 'time-input';
      endInput.value = formatClock(entry.end);
      endInput.title = t('timeEndTitle');
      endInput.addEventListener('change', () => {
        const parsed = parseClock(endInput.value);
        if (parsed !== null && parsed > entry.start + 0.15) {
          entry.end = parsed;
          endInput.value = formatClock(entry.end);
          updateLiveSubtitleForTime(el.videoPlayer.currentTime);
        } else {
          endInput.value = formatClock(entry.end);
        }
      });

      meta.append(idxEl, startInput, arrow, endInput);

      if (entry.speaker) {
        const sp = document.createElement('span');
        sp.className = 'sub-speaker';
        sp.textContent = entry.speaker;
        meta.appendChild(sp);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'btn-del-line';
      delBtn.title = t('btnDelLineTitle');
      delBtn.innerHTML = '&times;';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.entries = state.entries.filter((x) => x.id !== entry.id);
        state.entries.forEach((x, idx) => (x.id = idx + 1));
        renderSubtitleList();
        updateLiveSubtitleForTime(el.videoPlayer.currentTime);
      });

      head.append(meta, delBtn);
      row.appendChild(head);

      if (entry.original) {
        const origEl = document.createElement('div');
        origEl.className = 'sub-original';
        origEl.textContent = entry.original;
        row.appendChild(origEl);
      }

      const viArea = document.createElement('textarea');
      viArea.className = 'sub-vi-input';
      viArea.rows = 2;
      viArea.value = entry.vietnamese || '';
      viArea.placeholder = state.targetLang === 'en' ? t('phSubLineEn') : t('phSubLineVi');
      viArea.addEventListener('input', () => {
        entry.vietnamese = viArea.value;
        updateLiveSubtitleForTime(el.videoPlayer.currentTime);
        refreshDubTrackStatusUI();
      });
      viArea.addEventListener('focus', () => {
        if (el.videoPlayer.readyState >= 1) {
          el.videoPlayer.currentTime = Math.min(entry.start + 0.08, state.meta?.duration || entry.start);
        }
      });

      row.appendChild(viArea);

      row.addEventListener('click', (e) => {
        if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') {
          return;
        }
        if (el.videoPlayer.readyState >= 1) {
          el.videoPlayer.currentTime = Math.min(entry.start + 0.05, state.meta?.duration || entry.start);
        }
      });

      frag.appendChild(row);
    }

    el.subtitleList.innerHTML = '';
    el.subtitleList.appendChild(frag);
  }

  // ==================================
  // VIDEO LOADING & WORKFLOW ACTIONS
  // ==================================

  async function loadVideoFile(videoPath) {
    if (!videoPath || state.busy) return;
    try {
      const meta = await api.probeVideo(videoPath);
      state.videoPath = videoPath;
      state.meta = meta;
      state.detection = null;
      state.entries = [];
      state.lastOutputPath = null;
      clearDubTrackCache();
      state.removeHardsub = false;
      state.roi = { x: 0.06, y: 0.78, w: 0.88, h: 0.16 };
      state.watermark.hasWatermark = false;
      state.watermark.detectedCorner = 'top-right';
      state.watermark.detectedBoxes = [];
      state.watermark.detectReason = '';
      state.watermark.roi = { x: 0.74, y: 0.03, w: 0.23, h: 0.08 };
      if (el.wmDetectStatus) {
        el.wmDetectStatus.classList.remove('wm-found');
        el.wmDetectStatus.textContent = t('wmStatusDefault');
      }

      el.welcomeView.classList.add('hidden');
      el.studioView.classList.remove('hidden');
      el.studioView.classList.remove('animate-enter');
      void el.studioView.offsetWidth;
      el.studioView.classList.add('animate-enter');
      requestAnimationFrame(() => {
        positionStudioTabPill();
        positionGenderPill();
        positionSegPill(el.targetLangSwitch, el.targetLangPill);
        positionSegPill(el.voiceModeSwitch, el.voiceModePill);
        positionSegPill(el.uiLangSwitch, el.uiLangPill);
      });

      el.fileName.textContent = meta.fileName;
      const sizeMB = (meta.sizeBytes / (1024 * 1024)).toFixed(1);
      el.fileSpecs.textContent = `${meta.width}×${meta.height} • ${formatDurationShort(meta.duration)} • ${meta.fps} fps • ${sizeMB} MB`;

      if (meta.hasTextSoftsub) {
        setDetectionBadgeKey('softsub', 'detectSoftsubReady');
      } else {
        setDetectionBadgeKey('idle', 'detectReady');
      }

      hideAnalyzeError();
      el.contextSummaryBox.classList.add('hidden');
      el.exportDoneBanner.classList.add('hidden');
      el.chkRemoveHardsub.checked = false;
      syncRemovalControls();
      syncWatermarkControls();

      el.videoPlayer.src = meta.fileUrl;
      el.videoPlayer.load();

      renderSubtitleList();
      showToast(t('toastVideoOpened', { name: meta.fileName }), 'info', 2800);
    } catch (err) {
      showToast(err.message || t('toastVideoOpenFail'), 'err', 5500);
    }
  }

  function setDetectionBadge(kind, text) {
    el.detectionBadge.className = `detect-pill detect-${kind}`;
    el.detectionBadge.textContent = text;
  }

  function setDetectionBadgeKey(kind, key, vars = null) {
    state.detectionBadgeState = { kind, key, vars };
    setDetectionBadge(kind, t(key, vars));
  }

  function refreshDetectionBadge() {
    if (!state.detectionBadgeState) return;
    const { kind, key, vars } = state.detectionBadgeState;
    const resolvedVars = vars ? { ...vars } : null;
    if (resolvedVars && resolvedVars._targetShort) {
      resolvedVars.target = getTargetLangShort();
    }
    setDetectionBadge(kind, t(key, resolvedVars));
  }

  function getTargetLangLabel() {
    return state.targetLang === 'en' ? t('targetLangEn') : t('targetLangVi');
  }

  function getTargetLangShort() {
    return state.targetLang === 'en' ? t('targetShortEn') : t('targetShortVi');
  }

  function getActiveVoicePresetId() {
    return state.targetLang === 'en'
      ? (state.dubbing.enPreset || 'en_male_mc')
      : (state.dubbing.preset || 'male_mc');
  }

  function getDubSignature() {
    const lines = state.entries.map((e) => `${e.start}|${e.end}|${e.vietnamese || ''}`).join(';;');
    return [
      state.targetLang,
      state.dubbing.voiceMode,
      state.dubbing.cloneApiProvider,
      state.dubbing.cloneDiffusionSteps,
      state.dubbing.cloneRefStart,
      state.dubbing.cloneRefEnd,
      state.dubbing.gender,
      getActiveVoicePresetId(),
      state.dubbing.rateOffset,
      state.dubbing.pitchOffset,
      state.dubbing.autoSync ? '1' : '0',
      lines
    ].join('::');
  }

  function clearDubTrackCache() {
    state.dubTrackWavPath = null;
    state.dubTrackUrl = null;
    state.dubTrackSignature = null;
    if (el.dubSyncAudio) {
      el.dubSyncAudio.pause();
      el.dubSyncAudio.removeAttribute('src');
      el.dubSyncAudio.load();
    }
    if (el.voicePreviewAudio && !el.voicePreviewAudio.paused) {
      el.voicePreviewAudio.pause();
      el.voicePreviewAudio.currentTime = 0;
      resetPreviewVoiceButtons();
    }
    el.videoPlayer.volume = 1.0;
    refreshDubTrackStatusUI();
  }

  let dubSaveTimer = null;
  function persistDubbingConfig() {
    clearTimeout(dubSaveTimer);
    dubSaveTimer = setTimeout(() => {
      api.saveConfig({ dubbing: { ...state.dubbing } }).catch(() => {});
    }, 350);
  }

  function refreshDubTrackStatusUI() {
    if (!el.dubTrackStatus || !el.btnBuildDub) return;
    const langLbl = getTargetLangLabel();
    const modeTag =
      state.dubbing.voiceMode === 'clone_local'
        ? t('modeTagLocal')
        : state.dubbing.voiceMode === 'clone_api'
          ? `Clone API (${state.dubbing.cloneApiProvider === 'elevenlabs' ? 'ElevenLabs' : 'Fish Audio'})`
          : t('modeTagPreset');
    const hasEntries = state.entries.length > 0;
    el.btnBuildDub.classList.toggle('hidden', !hasEntries || !state.dubbing.enabled);

    if (!state.dubbing.enabled) {
      el.dubTrackStatus.textContent = t('dubStatusDisabled', { lang: langLbl });
      return;
    }

    if (!hasEntries) {
      el.dubTrackStatus.textContent = t('dubStatusNoEntries', { mode: modeTag, lang: langLbl });
      return;
    }

    const isFresh = state.dubTrackWavPath && state.dubTrackSignature === getDubSignature();
    if (isFresh) {
      el.dubTrackStatus.innerHTML = t('dubStatusFreshHtml', {
        lang: escapeHtml(langLbl),
        mode: escapeHtml(modeTag)
      });
      el.btnBuildDub.textContent = t('btnRebuildVoiceLang', { lang: langLbl });
    } else if (state.dubTrackWavPath) {
      el.dubTrackStatus.textContent = t('dubStatusStale', { mode: modeTag });
      el.btnBuildDub.textContent = t('btnRebuildVoiceLang', { lang: langLbl });
    } else {
      el.dubTrackStatus.textContent = t('dubStatusScriptReady', { lang: langLbl, mode: modeTag });
      el.btnBuildDub.textContent = t('btnBuildVoice');
    }
  }

  function syncPreviewAudioVolume() {
    const dubReady = Boolean(state.dubbing.enabled && state.dubTrackUrl);
    if (dubReady) {
      el.videoPlayer.volume = Math.max(0, Math.min(1, Number(state.dubbing.originalVolume) || 0));
      el.dubSyncAudio.volume = 1.0;
    } else {
      el.videoPlayer.volume = 1.0;
      if (!el.dubSyncAudio.paused) el.dubSyncAudio.pause();
    }
  }

  async function buildAndLoadDubTrack() {
    if (!state.entries.length) return;
    const sig = getDubSignature();
    const res = await api.buildDubTrack({
      entries: state.entries,
      duration: state.meta?.duration || 0,
      dubbing: { ...state.dubbing },
      targetLang: state.targetLang,
      videoPath: state.videoPath || ''
    });
    state.dubTrackWavPath = res.wavPath;
    state.dubTrackUrl = res.audioUrl;
    state.dubTrackSignature = sig;
    el.dubSyncAudio.src = res.audioUrl;
    el.dubSyncAudio.load();
    syncPreviewAudioVolume();
    refreshDubTrackStatusUI();
  }

  async function runBuildDubManual() {
    if (!state.entries.length || state.busy) return;
    hideAnalyzeError();
    setBusy(true);
    const langLbl = getTargetLangLabel();
    el.analyzeProgress.classList.remove('hidden');
    el.analyzeProgressFill.style.width = '8%';
    el.analyzeProgressPct.textContent = '8%';
    el.analyzeProgressText.textContent = t('buildDubProgress', { lang: langLbl });
    try {
      await buildAndLoadDubTrack();
      showToast(t('toastBuildDubDone', { lang: langLbl }), 'ok', 5000);
    } catch (err) {
      const msg = cleanErrorMessage(err);
      showAnalyzeError(msg);
      showToast(msg, 'err', 7000);
    } finally {
      setBusy(false);
      setTimeout(() => el.analyzeProgress.classList.add('hidden'), 1200);
    }
  }

  function populateVoicePresets(gender, preferredId = null) {
    const lang = state.targetLang === 'en' ? 'en' : 'vi';
    const langCatalog = VOICE_CATALOG[lang] || VOICE_CATALOG.vi;
    const list = langCatalog[gender] || langCatalog.male;
    el.selectVoicePreset.innerHTML = '';
    for (const item of list) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = i18n.voiceLabel(item.id, item.label);
      el.selectVoicePreset.appendChild(opt);
    }
    const chosen = list.some((i) => i.id === preferredId) ? preferredId : list[0].id;
    el.selectVoicePreset.value = chosen;
    state.dubbing.gender = gender;
    if (lang === 'en') {
      state.dubbing.enPreset = chosen;
    } else {
      state.dubbing.preset = chosen;
    }
    if (el.selectCloneBaseGender) {
      el.selectCloneBaseGender.value = gender;
    }
    el.btnGenderMale.classList.toggle('active', gender === 'male');
    el.btnGenderFemale.classList.toggle('active', gender === 'female');
    if (el.labelVoicePreset) {
      el.labelVoicePreset.textContent = lang === 'en' ? t('lblVoicePresetEn') : t('lblVoicePresetVi');
    }
    requestAnimationFrame(() => positionGenderPill());
    refreshDubTrackStatusUI();
  }

  function syncVoiceModeUI() {
    const vm = state.dubbing.voiceMode || 'preset';
    el.voiceModeSwitch?.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.vmode === vm);
    });
    el.dubPresetPanel?.classList.toggle('hidden', vm !== 'preset');
    el.dubCloneLocalPanel?.classList.toggle('hidden', vm !== 'clone_local');
    el.dubCloneApiPanel?.classList.toggle('hidden', vm !== 'clone_api');
    el.dubCloneRefRow?.classList.toggle('hidden', vm === 'preset');

    requestAnimationFrame(() => {
      positionSegPill(el.voiceModeSwitch, el.voiceModePill);
      if (vm === 'preset') positionGenderPill();
    });
    refreshDubTrackStatusUI();
  }

  function syncTargetLangUI() {
    const isEn = state.targetLang === 'en';
    const langLbl = getTargetLangLabel();
    el.btnLangVi?.classList.toggle('active', !isEn);
    el.btnLangEn?.classList.toggle('active', isEn);
    requestAnimationFrame(() => positionSegPill(el.targetLangSwitch, el.targetLangPill));

    if (el.editorHeading) {
      el.editorHeading.innerHTML = isEn ? t('editorHeadingEn') : t('editorHeadingVi');
    }
    if (el.labelSaveSrt) {
      el.labelSaveSrt.textContent = isEn ? t('saveSrtEn') : t('saveSrtVi');
    }
    if (el.labelBurnSubs) {
      el.labelBurnSubs.textContent = isEn ? t('burnSubsEn') : t('burnSubsVi');
    }
    if (el.dubSwitchTitle) {
      el.dubSwitchTitle.textContent = t('dubSwitchTitle', { lang: langLbl });
    }
    populateVoicePresets(state.dubbing.gender || 'male', getActiveVoicePresetId());
    if (!state.busy) {
      el.btnAnalyze.innerHTML = getAnalyzeButtonHtml();
    }
    updateExportButtonLabel();
    refreshDubTrackStatusUI();
  }

  function getAnalyzeButtonHtml() {
    const langLbl = escapeHtml(getTargetLangLabel());
    const icon =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    if (state.dubbing.enabled && !state.dubbing.burnSubtitles) {
      return `${icon} ${t('btnAnalyzeDubOnly', { lang: langLbl })}`;
    }
    if (state.dubbing.enabled) {
      return `${icon} ${t('btnAnalyzeSubsDub', { lang: langLbl })}`;
    }
    return `${icon} ${t('btnAnalyzeSubs', { lang: langLbl })}`;
  }

  function syncDubbingControls() {
    state.dubbing.enabled = el.chkEnableDub.checked;
    el.dubOptionsWrap.classList.toggle('disabled', !state.dubbing.enabled);
    el.dubActiveDot.classList.toggle('hidden', !state.dubbing.enabled);
    syncVoiceModeUI();
    if (!state.busy) {
      el.btnAnalyze.innerHTML = getAnalyzeButtonHtml();
    }
    updateExportButtonLabel();
    syncPreviewAudioVolume();
    refreshDubTrackStatusUI();
    updateLiveSubtitleForTime(el.videoPlayer.currentTime);
  }

  function updateExportButtonLabel() {
    const langShort = escapeHtml(getTargetLangShort());
    const icon =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M5 19h14M12 4v11m0 0-4-4m4 4 4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (state.entries.length === 0 && (state.watermark.removeEnabled || state.watermark.replaceEnabled)) {
      const wmText = escapeHtml((state.watermark.text || 'ZuuSub').trim() || 'ZuuSub');
      if (state.watermark.removeEnabled && state.watermark.replaceEnabled) {
        el.btnExportVideo.innerHTML = `${icon} ${t('btnExportWmReplace', { wm: wmText })}`;
      } else if (state.watermark.replaceEnabled) {
        el.btnExportVideo.innerHTML = `${icon} ${t('btnExportWmAdd', { wm: wmText })}`;
      } else {
        el.btnExportVideo.innerHTML = `${icon} ${t('btnExportWmRemove')}`;
      }
      return;
    }
    if (state.dubbing.enabled && state.dubbing.burnSubtitles) {
      el.btnExportVideo.innerHTML = `${icon} ${t('btnExportSubDub', { lang: langShort })}`;
    } else if (state.dubbing.enabled && !state.dubbing.burnSubtitles) {
      el.btnExportVideo.innerHTML = `${icon} ${t('btnExportDubOnly', { lang: langShort })}`;
    } else {
      el.btnExportVideo.innerHTML = `${icon} ${t('btnExportSubOnly', { lang: langShort })}`;
    }
  }

  function resetPreviewVoiceButtons() {
    const playSvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><polygon points="6,4 20,12 6,20" fill="currentColor"/></svg>';
    if (el.btnPreviewVoice) {
      el.btnPreviewVoice.innerHTML = `${playSvg} <span>${escapeHtml(t('btnPreviewVoice'))}</span>`;
      el.btnPreviewVoice.disabled = false;
    }
    if (el.btnPreviewCloneLocal) {
      el.btnPreviewCloneLocal.innerHTML = `${playSvg} <span>${escapeHtml(t('btnPreviewClone'))}</span>`;
      el.btnPreviewCloneLocal.disabled = false;
    }
    if (el.btnPreviewCloneApi) {
      el.btnPreviewCloneApi.innerHTML = `${playSvg} <span>${escapeHtml(t('btnPreviewApi'))}</span>`;
      el.btnPreviewCloneApi.disabled = false;
    }
  }

  async function runPreviewVoice(triggerBtn = null) {
    if (state.busy) {
      showToast(t('toastWaitBusy'), 'info', 3500);
      return;
    }
    const audio = el.voicePreviewAudio;
    const btn = triggerBtn || el.btnPreviewVoice;
    if (!audio.paused) {
      audio.pause();
      audio.currentTime = 0;
      resetPreviewVoiceButtons();
      return;
    }

    // Pause video + dubbed sync audio so preview never overlaps with main video playback
    if (!el.videoPlayer.paused) el.videoPlayer.pause();
    if (el.dubSyncAudio && !el.dubSyncAudio.paused) el.dubSyncAudio.pause();

    const vm = state.dubbing.voiceMode || 'preset';
    if (vm !== 'preset' && !state.videoPath) {
      showToast(t('toastOpenVideoForClone'), 'info', 4500);
      return;
    }

    if (el.btnPreviewVoice) el.btnPreviewVoice.disabled = true;
    if (el.btnPreviewCloneLocal) el.btnPreviewCloneLocal.disabled = true;
    if (el.btnPreviewCloneApi) el.btnPreviewCloneApi.disabled = true;
    if (btn) btn.textContent = vm === 'clone_local' ? t('btnCloningPreview') : t('btnGeneratingPreview');

    try {
      const sampleLine = state.entries.find((e) => e.vietnamese && e.vietnamese.length >= 12)?.vietnamese || '';
      const res = await api.previewVoice({
        preset: getActiveVoicePresetId(),
        rateOffset: state.dubbing.rateOffset,
        pitchOffset: state.dubbing.pitchOffset,
        text: sampleLine,
        targetLang: state.targetLang,
        voiceMode: vm,
        cloneApiProvider: state.dubbing.cloneApiProvider,
        cloneDiffusionSteps: state.dubbing.cloneDiffusionSteps,
        cloneRefStart: state.dubbing.cloneRefStart,
        cloneRefEnd: state.dubbing.cloneRefEnd,
        videoPath: state.videoPath || '',
        entries: state.entries.slice(0, 30)
      });
      audio.src = res.audioDataUrl;
      await audio.play();
      if (btn) {
        btn.disabled = false;
        btn.textContent = t('btnPlayingPreview');
      }
      if (vm === 'clone_local') {
        state.engine = await api.getEngineStatus();
        refreshEngineUI();
      }
    } catch (err) {
      showToast(cleanErrorMessage(err), 'err', 7000);
      resetPreviewVoiceButtons();
    }
  }

  function syncRemovalControls() {
    state.removeHardsub = el.chkRemoveHardsub.checked;
    el.removalOptionsWrap.classList.toggle('disabled', !state.removeHardsub);
    el.cardModeFast.classList.toggle('selected', state.removalMode === 'fast');
    el.cardModeAi.classList.toggle('selected', state.removalMode === 'ai');
    el.fastSuboptions.classList.toggle('hidden', state.removalMode !== 'fast');
    el.aiSuboptions.classList.toggle('hidden', state.removalMode !== 'ai');
    renderRoiBox();
  }

  let wmSaveTimer = null;
  function persistWatermarkConfig() {
    clearTimeout(wmSaveTimer);
    wmSaveTimer = setTimeout(() => {
      api.saveConfig({
        watermark: {
          removeEnabled: Boolean(state.watermark.removeEnabled),
          removeMethod: state.watermark.removeMethod || 'delogo',
          removeAllDetected: state.watermark.removeAllDetected !== false,
          replaceEnabled: Boolean(state.watermark.replaceEnabled),
          text: (state.watermark.text || 'ZuuSub').trim() || 'ZuuSub',
          style: state.watermark.style || 'pill',
          position: state.watermark.position || 'auto',
          scale: Number(state.watermark.scale) || 1.0,
          opacity: Number(state.watermark.opacity) || 0.88
        }
      }).catch(() => {});
    }, 350);
  }

  function syncWatermarkControls() {
    if (!el.chkRemoveWatermark || !el.chkReplaceWatermark) return;
    state.watermark.removeEnabled = el.chkRemoveWatermark.checked;
    state.watermark.replaceEnabled = el.chkReplaceWatermark.checked;
    el.wmRemoveOptions?.classList.toggle('disabled', !state.watermark.removeEnabled);
    el.wmReplaceOptions?.classList.toggle('disabled', !state.watermark.replaceEnabled);
    el.wmActiveDot?.classList.toggle('hidden', !(state.watermark.removeEnabled || state.watermark.replaceEnabled));
    renderWmRoiBox();
    applyLiveWatermarkPreview();
    updateExportButtonLabel();
    el.btnExportVideo.disabled = state.busy || !canExportVideo();
  }

  function refreshWatermarkStatusUI() {
    if (!el.wmDetectStatus) return;
    if (state.watermark.hasWatermark) {
      el.wmDetectStatus.classList.add('wm-found');
      el.wmDetectStatus.innerHTML = `<strong>${escapeHtml(t('wmFoundPrefix'))}</strong> — ${escapeHtml(state.watermark.detectReason || t('wmFoundFallback'))}`;
    } else if (state.watermark.detectReason) {
      el.wmDetectStatus.classList.remove('wm-found');
      el.wmDetectStatus.textContent = state.watermark.detectReason;
    } else {
      el.wmDetectStatus.classList.remove('wm-found');
      el.wmDetectStatus.textContent = t('wmStatusDefault');
    }
  }

  function applyWatermarkDetection(wmRes, { autoEnable = false } = {}) {
    if (!wmRes) return;
    state.watermark.hasWatermark = Boolean(wmRes.hasWatermark);
    state.watermark.detectedCorner = wmRes.corner || 'top-right';
    state.watermark.detectedBoxes = Array.isArray(wmRes.boxes) ? wmRes.boxes : [];
    state.watermark.detectReason = wmRes.reason || '';

    if (wmRes.hasWatermark && wmRes.box) {
      state.watermark.roi = { ...wmRes.box };
      if (autoEnable && el.chkRemoveWatermark) {
        el.chkRemoveWatermark.checked = true;
      }
    } else if (!state.watermark.detectReason) {
      state.watermark.detectReason = t('wmNotFoundFallback');
    }
    refreshWatermarkStatusUI();
    syncWatermarkControls();
  }

  async function runScanWatermark() {
    if (!state.videoPath || state.busy) {
      if (!state.videoPath) showToast(t('toastOpenVideoForWm'), 'info');
      return;
    }
    const scanIcon =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2"/></svg>';
    el.btnScanWatermark.disabled = true;
    el.btnScanWatermark.textContent = t('btnScanningWm');
    if (el.wmDetectStatus) {
      el.wmDetectStatus.classList.remove('wm-found');
      el.wmDetectStatus.textContent = t('wmScanningStatus');
    }
    try {
      const wmRes = await api.detectWatermark(state.videoPath);
      applyWatermarkDetection(wmRes, { autoEnable: true });
      if (wmRes?.hasWatermark) {
        persistWatermarkConfig();
        showToast(t('toastWmDetected', { reason: wmRes.reason || '' }), 'ok', 4800);
      } else {
        showToast(t('toastWmNone'), 'info', 4500);
      }
    } catch (err) {
      const msg = cleanErrorMessage(err);
      if (el.wmDetectStatus) el.wmDetectStatus.textContent = t('wmScanErr', { msg });
      showToast(msg, 'err', 6000);
    } finally {
      el.btnScanWatermark.innerHTML = `${scanIcon} <span data-i18n="btnScanWm">${escapeHtml(t('btnScanWm'))}</span>`;
      el.btnScanWatermark.disabled = state.busy;
    }
  }

  function setBusy(flag, kind = 'analyze') {
    state.busy = flag;
    el.btnAnalyze.disabled = flag;
    el.btnRetranslate.disabled = flag;
    if (el.btnScanWatermark) el.btnScanWatermark.disabled = flag;
    if (el.btnBuildDub) el.btnBuildDub.disabled = flag;
    if (el.btnPreviewVoice) el.btnPreviewVoice.disabled = flag;
    if (el.btnPreviewCloneLocal) el.btnPreviewCloneLocal.disabled = flag;
    if (el.btnPreviewCloneApi) el.btnPreviewCloneApi.disabled = flag;
    if (el.selectQuickProvider) el.selectQuickProvider.disabled = flag;
    if (el.btnLangVi) el.btnLangVi.disabled = flag;
    if (el.btnLangEn) el.btnLangEn.disabled = flag;
    if (el.btnCancelAnalyze) {
      el.btnCancelAnalyze.classList.toggle('hidden', !(flag && kind === 'analyze'));
      el.btnCancelAnalyze.disabled = false;
    }
    if (el.btnCancelExport) {
      el.btnCancelExport.classList.toggle('hidden', !(flag && kind === 'export'));
      el.btnCancelExport.disabled = false;
    }
    el.btnOpenVideo.disabled = flag;
    el.btnExportVideo.disabled = flag || !canExportVideo();
    el.btnExportSrt.disabled = flag || state.entries.length === 0;
  }

  async function runAnalyze() {
    if (!state.videoPath) {
      showToast(t('toastPickVideoFirst'), 'info');
      return;
    }
    if (state.busy) return;
    if (!hasValidApiKey()) {
      const p = state.config?.provider;
      const msg = p === 'groq' ? t('toastNeedGroqKey') : t('toastNeedGeminiKey');
      showToast(msg, 'info', 4800);
      openSettingsModal();
      return;
    }

    hideAnalyzeError();
    setBusy(true);
    el.btnAnalyze.textContent = t('btnAnalyzing');
    el.analyzeProgress.classList.remove('hidden');
    el.analyzeProgressFill.style.width = '5%';
    el.analyzeProgressPct.textContent = '5%';
    el.analyzeProgressText.textContent = t('rightProgressAnalyzing');
    el.analyzeProgress.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    el.exportDoneBanner.classList.add('hidden');

    if (state.entries.length === 0) {
      el.subtitleList.innerHTML = `
        <div class="empty-sub-state">
          <p id="right-progress-title">${escapeHtml(t('rightProgressAnalyzing'))}</p>
          <span id="right-progress-sub">${escapeHtml(t('rightProgressSub', { lang: getTargetLangLabel() }))}</span>
        </div>`;
    }

    try {
      const result = await api.analyzeVideo({
        videoPath: state.videoPath,
        forceMode: el.selectForceMode.value,
        tone: el.selectTone.value,
        customContext: el.inputContext.value.trim(),
        dubbingMode: Boolean(state.dubbing.enabled),
        targetLang: state.targetLang
      });

      state.detection = result.detection;
      state.entries = result.entries || [];

      if (result.detection.mode === 'softsub') {
        setDetectionBadgeKey('softsub', 'detectSoftsub', {
          lang: result.detection.language,
          target: getTargetLangShort(),
          _targetShort: true
        });
        el.chkRemoveHardsub.checked = false;
      } else if (result.detection.mode === 'hardsub') {
        setDetectionBadgeKey('hardsub', 'detectHardsub', { lang: result.detection.language });
        state.roi = result.detection.box || { x: 0.06, y: 0.78, w: 0.88, h: 0.16 };
        el.chkRemoveHardsub.checked = true;
      } else {
        setDetectionBadgeKey('audio', 'detectAudio', { lang: result.detection.language });
        el.chkRemoveHardsub.checked = false;
      }

      syncRemovalControls();
      if (result.watermarkDetection) {
        applyWatermarkDetection(result.watermarkDetection, { autoEnable: false });
      }
      renderSubtitleList();
      updateLiveSubtitleForTime(el.videoPlayer.currentTime);

      if (result.contextSummary || result.detection.reason || result.watermarkDetection?.hasWatermark) {
        const parts = [];
        if (result.detection.reason) parts.push(`<strong>${escapeHtml(t('ctxDetection'))}</strong> ${escapeHtml(result.detection.reason)}`);
        if (result.watermarkDetection?.hasWatermark) {
          parts.push(`<strong>${escapeHtml(t('ctxWatermark'))}</strong> ${escapeHtml(result.watermarkDetection.reason)} ${t('ctxWatermarkHint')}`);
        }
        if (result.contextSummary) parts.push(`<strong>${escapeHtml(t('ctxTranslation'))}</strong> ${escapeHtml(result.contextSummary)}`);
        el.contextSummaryBox.innerHTML = parts.join('<br/>');
        el.contextSummaryBox.classList.remove('hidden');
      }

      const langLbl = getTargetLangLabel();
      if (state.dubbing.enabled && state.entries.length > 0) {
        el.btnAnalyze.textContent = t('btnGeneratingDub', { lang: langLbl });
        el.analyzeProgressText.textContent = t('analyzeDubbingMsg', { lang: langLbl });
        await buildAndLoadDubTrack();
        showToast(t('toastAnalyzeDoneDub', { n: state.entries.length, lang: langLbl }), 'ok', 6500);
      } else {
        refreshDubTrackStatusUI();
        showToast(t('toastAnalyzeDoneSubs', { n: state.entries.length, lang: langLbl }), 'ok', 5500);
      }
    } catch (err) {
      const msg = cleanErrorMessage(err);
      if (/Đã hủy|canceled|cancelled/i.test(msg)) {
        showToast(msg, 'info', 3500);
      } else {
        showAnalyzeError(msg);
        showToast(msg, 'err', 8000);
      }
      if (state.entries.length === 0) renderSubtitleList();
    } finally {
      el.btnAnalyze.innerHTML = getAnalyzeButtonHtml();
      setBusy(false);
      setTimeout(() => el.analyzeProgress.classList.add('hidden'), 1200);
    }
  }

  async function runRetranslate() {
    if (!state.entries.length || state.busy) return;
    if (!hasValidApiKey()) {
      openSettingsModal();
      return;
    }

    setBusy(true);
    el.analyzeProgress.classList.remove('hidden');
    el.analyzeProgressFill.style.width = '15%';
    el.analyzeProgressPct.textContent = '15%';
    el.analyzeProgressText.textContent = t('retranslateProgress');

    try {
      const result = await api.retranslate({
        entries: state.entries,
        tone: el.selectTone.value,
        customContext: el.inputContext.value.trim(),
        dubbingMode: Boolean(state.dubbing.enabled),
        targetLang: state.targetLang
      });

      state.entries = result.entries || state.entries;
      renderSubtitleList();
      updateLiveSubtitleForTime(el.videoPlayer.currentTime);

      if (result.contextSummary) {
        el.contextSummaryBox.innerHTML = `<strong>${escapeHtml(t('ctxNew'))}</strong> ${escapeHtml(result.contextSummary)}`;
        el.contextSummaryBox.classList.remove('hidden');
      }

      const langLbl = getTargetLangLabel();
      if (state.dubbing.enabled && state.entries.length > 0) {
        el.analyzeProgressText.textContent = t('retranslateDubProgress', { lang: langLbl });
        await buildAndLoadDubTrack();
        showToast(t('toastRetranslateDoneDub', { lang: langLbl }), 'ok', 5000);
      } else {
        refreshDubTrackStatusUI();
        showToast(t('toastRetranslateDone', { lang: langLbl }), 'ok');
      }
    } catch (err) {
      const msg = cleanErrorMessage(err);
      showAnalyzeError(msg);
      showToast(msg, 'err', 7000);
    } finally {
      setBusy(false);
      setTimeout(() => el.analyzeProgress.classList.add('hidden'), 1000);
    }
  }

  async function runExportVideo() {
    if (!canExportVideo() || state.busy) return;

    setBusy(true, 'export');
    el.exportDoneBanner.classList.add('hidden');
    el.exportProgress.classList.remove('hidden');
    el.exportProgressFill.style.width = '2%';
    el.exportProgressPct.textContent = '2%';
    el.exportProgressText.textContent = t('exportPreparing');

    try {
      const canReuseDub =
        state.dubbing.enabled &&
        state.entries.length > 0 &&
        state.dubTrackWavPath &&
        state.dubTrackSignature === getDubSignature();

      const res = await api.exportVideo({
        videoPath: state.videoPath,
        meta: state.meta,
        entries: state.entries,
        style: state.style,
        removeHardsub: state.removeHardsub,
        removalMode: state.removalMode,
        fastMethod: state.fastMethod,
        aiMethod: state.aiMethod,
        aiMaskMode: state.aiMaskMode,
        roi: state.roi,
        watermark: {
          ...state.watermark,
          roi: { ...state.watermark.roi },
          detectedBoxes: Array.isArray(state.watermark.detectedBoxes) ? [...state.watermark.detectedBoxes] : []
        },
        dubbing: { ...state.dubbing },
        targetLang: state.targetLang,
        prebuiltDubWavPath: canReuseDub ? state.dubTrackWavPath : null,
        alsoSaveSrt: el.chkSaveSrt.checked && state.entries.length > 0
      });

      if (res.canceled) {
        el.exportProgress.classList.add('hidden');
        return;
      }

      state.lastOutputPath = res.outputPath;
      el.exportDoneText.textContent = t('exportDoneFile', { file: res.outputPath.split(/[\\/]/).pop() });
      el.exportDoneBanner.classList.remove('hidden');
      const doneMsg =
        state.entries.length === 0
          ? t('toastExportWmDone')
          : t('toastExportLangDone', { lang: getTargetLangLabel() });
      showToast(doneMsg, 'ok', 5000);

      // Refresh engine status in case LaMa was auto-downloaded during export
      state.engine = await api.getEngineStatus();
      refreshEngineUI();
    } catch (err) {
      const msg = cleanErrorMessage(err);
      showToast(msg, /Đã hủy|canceled|cancelled/i.test(msg) ? 'info' : 'err', 7000);
    } finally {
      setBusy(false);
      setTimeout(() => el.exportProgress.classList.add('hidden'), 1200);
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  // ==================================
  // SETTINGS MODAL
  // ==================================

  function syncProviderModalFields(provider) {
    el.offlineFields.classList.toggle('hidden', provider !== 'offline');
    el.groqFields.classList.toggle('hidden', provider !== 'groq');
    el.geminiFields.classList.toggle('hidden', provider !== 'gemini');
  }

  function openSettingsModal() {
    if (!state.config) return;
    const provider = state.config.provider || 'offline';
    document.querySelectorAll('input[name="provider"]').forEach((r) => {
      r.checked = r.value === provider;
    });
    syncProviderModalFields(provider);

    el.cfgWhisperModel.value = state.config.offlineWhisperModel || 'small';
    el.cfgOfflineTranslator.value = state.config.offlineTranslator || 'auto';
    el.cfgOllamaUrl.value = state.config.ollamaUrl || 'http://127.0.0.1:11434';
    el.cfgOllamaModel.value = state.config.ollamaModel || 'qwen2.5:7b';

    el.cfgGroqKey.value = state.config.groqApiKey || '';
    el.cfgGroqModel.value = state.config.groqModel || 'qwen/qwen3.8-27b';
    el.cfgGroqWhisper.value = state.config.groqWhisperModel || 'whisper-large-v3-turbo';

    el.cfgGeminiKey.value = state.config.geminiApiKey || '';
    el.cfgGeminiModel.value = state.config.geminiModel || 'gemini-3.8-flash';

    if (el.cfgFishKey) el.cfgFishKey.value = state.config.fishApiKey || '';
    if (el.cfgFishModel) el.cfgFishModel.value = state.config.fishModel || 's2.1-pro-free';
    if (el.cfgElevenlabsKey) el.cfgElevenlabsKey.value = state.config.elevenlabsApiKey || '';
    if (el.cfgElevenlabsModel) el.cfgElevenlabsModel.value = state.config.elevenlabsModel || 'eleven_multilingual_v2';

    refreshEngineUI();
    el.settingsModal.classList.remove('hidden');
  }

  function closeSettingsModal() {
    el.settingsModal.classList.add('hidden');
  }

  async function saveSettingsModal() {
    const provider =
      document.querySelector('input[name="provider"]:checked')?.value || 'offline';

    state.config = await api.saveConfig({
      provider,
      offlineWhisperModel: el.cfgWhisperModel.value,
      offlineTranslator: el.cfgOfflineTranslator.value,
      ollamaUrl: el.cfgOllamaUrl.value.trim() || 'http://127.0.0.1:11434',
      ollamaModel: el.cfgOllamaModel.value.trim() || 'qwen2.5:7b',
      groqApiKey: el.cfgGroqKey.value.trim(),
      groqModel: el.cfgGroqModel.value,
      groqWhisperModel: el.cfgGroqWhisper.value,
      geminiApiKey: el.cfgGeminiKey.value.trim(),
      geminiModel: el.cfgGeminiModel.value,
      fishApiKey: el.cfgFishKey ? el.cfgFishKey.value.trim() : '',
      fishModel: el.cfgFishModel ? el.cfgFishModel.value : 's2.1-pro-free',
      elevenlabsApiKey: el.cfgElevenlabsKey ? el.cfgElevenlabsKey.value.trim() : '',
      elevenlabsModel: el.cfgElevenlabsModel ? el.cfgElevenlabsModel.value : 'eleven_multilingual_v2'
    });

    state.engine = await api.getEngineStatus();
    refreshEngineUI();
    closeSettingsModal();
    showToast(t('toastSettingsSaved'), 'ok', 2500);
  }

  // ==================================
  // DRAG & DROP HANDLERS
  // ==================================

  function initDragAndDrop() {
    let dragDepth = 0;

    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth++;
      el.dropzoneCard.classList.add('drag-hover');
      if (!el.welcomeView.classList.contains('hidden')) return;
      el.globalDropOverlay.classList.remove('hidden');
    });

    window.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        el.dropzoneCard.classList.remove('drag-hover');
        el.globalDropOverlay.classList.add('hidden');
      }
    });

    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      el.dropzoneCard.classList.remove('drag-hover');
      el.globalDropOverlay.classList.add('hidden');

      const files = e.dataTransfer?.files;
      if (!files || !files.length) return;

      const file = files[0];
      let filePath = '';
      try {
        filePath = api.getPathForFile(file);
      } catch {
        filePath = file.path || '';
      }

      if (!filePath) {
        showToast(t('toastDropPathFail'), 'err');
        return;
      }

      await loadVideoFile(filePath);
    });
  }

  // ==================================
  // EVENT WIRING & BOOTSTRAP
  // ==================================

  function applyUiLang(lang, { persist = false, notify = false } = {}) {
    const next = lang === 'vi' ? 'vi' : 'en';
    state.uiLang = next;
    i18n.applyDom(next);

    el.btnUiLangEn?.classList.toggle('active', next === 'en');
    el.btnUiLangVi?.classList.toggle('active', next === 'vi');

    // Sync Show / Hide labels on secret inputs according to their current masked/unmasked type
    document.querySelectorAll('.toggle-secret').forEach((btn) => {
      const input = $(btn.dataset.target);
      if (input) {
        btn.textContent = input.type === 'text' ? t('btnHide') : t('btnShow');
      }
    });

    // Sync muted label on original audio slider
    if (el.dubOrigVol && el.dubOrigVolVal) {
      const pct = Number(el.dubOrigVol.value) || 0;
      el.dubOrigVolVal.textContent = pct === 0 ? t('origVolMuted') : `${pct}%`;
    }

    refreshDetectionBadge();
    refreshWatermarkStatusUI();
    if (state.config) refreshTopBadges();
    if (state.engine) refreshEngineUI();
    syncTargetLangUI();
    renderSubtitleList();
    if (el.voicePreviewAudio && el.voicePreviewAudio.paused) {
      resetPreviewVoiceButtons();
    }

    requestAnimationFrame(() => {
      positionSegPill(el.uiLangSwitch, el.uiLangPill);
      positionStudioTabPill();
      positionGenderPill();
      positionSegPill(el.targetLangSwitch, el.targetLangPill);
      positionSegPill(el.voiceModeSwitch, el.voiceModePill);
    });

    try {
      localStorage.setItem('ghsub-ui-lang', next);
    } catch {
      // ignore storage errors
    }

    if (persist) {
      api.saveConfig({ uiLang: next }).catch(() => {});
    }
    if (notify) {
      showToast(t(next === 'vi' ? 'toastUiVi' : 'toastUiEn'), 'ok', 2200);
    }
  }

  function applyTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    if (el.iconThemeSun && el.iconThemeMoon) {
      el.iconThemeSun.classList.toggle('hidden', next === 'light');
      el.iconThemeMoon.classList.toggle('hidden', next === 'dark');
    }
    try {
      localStorage.setItem('subviet-theme', next);
    } catch {
      // ignore storage errors
    }
  }

  function positionStudioTabPill(targetBtn = null) {
    if (!el.studioTabsHeader || !el.tabsSelectedPill) return;
    const activeBtn = targetBtn || el.studioTabsHeader.querySelector('.tab-btn.active');
    if (!activeBtn || activeBtn.offsetWidth === 0) return;
    el.tabsSelectedPill.style.width = `${activeBtn.offsetWidth}px`;
    el.tabsSelectedPill.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
    el.tabsSelectedPill.style.opacity = '1';
  }

  function positionStudioGhostPill(targetBtn) {
    if (!el.studioTabsHeader || !el.tabsGhostPill) return;
    if (!targetBtn || targetBtn.classList.contains('active') || targetBtn.offsetWidth === 0) {
      el.tabsGhostPill.style.opacity = '0';
      return;
    }
    el.tabsGhostPill.style.width = `${targetBtn.offsetWidth}px`;
    el.tabsGhostPill.style.transform = `translateX(${targetBtn.offsetLeft}px)`;
    el.tabsGhostPill.style.opacity = '1';
  }

  function positionGenderPill(targetBtn = null) {
    if (!el.genderSwitch || !el.genderSelectedPill) return;
    const activeBtn = targetBtn || el.genderSwitch.querySelector('.gender-btn.active');
    if (!activeBtn || activeBtn.offsetWidth === 0) return;
    el.genderSelectedPill.style.width = `${activeBtn.offsetWidth}px`;
    el.genderSelectedPill.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
  }

  function positionSegPill(container, pill, targetBtn = null) {
    if (!container || !pill) return;
    const activeBtn = targetBtn || container.querySelector('.seg-btn.active');
    if (!activeBtn || activeBtn.offsetWidth === 0) return;
    pill.style.width = `${activeBtn.offsetWidth}px`;
    pill.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
  }

  function initInteractiveEffects() {
    // Tactile click ripple on all buttons
    document.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('.btn');
      if (!btn || btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 0.85;
      const ripple = document.createElement('span');
      ripple.className = 'ui-ripple';
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${e.clientX - rect.left}px`;
      ripple.style.top = `${e.clientY - rect.top}px`;
      btn.appendChild(ripple);
      ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    });

    // Hover ghost-pill glide on studio tabs
    if (el.studioTabsHeader) {
      el.studioTabsHeader.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.addEventListener('pointerenter', () => positionStudioGhostPill(btn));
        btn.addEventListener('focus', () => positionStudioGhostPill(btn));
      });
      el.studioTabsHeader.addEventListener('pointerleave', () => positionStudioGhostPill(null));
      el.studioTabsHeader.addEventListener('focusout', () => positionStudioGhostPill(null));
      new ResizeObserver(() => {
        positionStudioTabPill();
        positionGenderPill();
        positionSegPill(el.targetLangSwitch, el.targetLangPill);
        positionSegPill(el.voiceModeSwitch, el.voiceModePill);
        positionSegPill(el.uiLangSwitch, el.uiLangPill);
      }).observe(el.studioTabsHeader);
    }
  }

  function bindEvents() {
    el.btnUiLangEn?.addEventListener('click', () => {
      if (state.uiLang !== 'en') applyUiLang('en', { persist: true, notify: true });
    });
    el.btnUiLangVi?.addEventListener('click', () => {
      if (state.uiLang !== 'vi') applyUiLang('vi', { persist: true, notify: true });
    });

    if (el.btnToggleTheme) {
      el.btnToggleTheme.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme') || 'dark';
        applyTheme(cur === 'dark' ? 'light' : 'dark');
        el.btnToggleTheme.classList.remove('theme-spin');
        void el.btnToggleTheme.offsetWidth;
        el.btnToggleTheme.classList.add('theme-spin');
      });
    }

    const pickAndLoad = async () => {
      const picked = await api.pickVideo();
      if (picked) await loadVideoFile(picked);
    };

    el.btnOpenVideo.addEventListener('click', pickAndLoad);
    el.btnWelcomePick.addEventListener('click', pickAndLoad);

    el.btnOpenSettings.addEventListener('click', openSettingsModal);
    el.badgeProvider.addEventListener('click', openSettingsModal);
    el.btnCloseSettings.addEventListener('click', closeSettingsModal);
    el.btnCancelSettings.addEventListener('click', closeSettingsModal);
    el.btnSaveSettings.addEventListener('click', saveSettingsModal);
    el.settingsModal.addEventListener('click', (e) => {
      if (e.target === el.settingsModal) closeSettingsModal();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !el.settingsModal.classList.contains('hidden')) {
        closeSettingsModal();
      }
    });
    window.addEventListener('resize', () => {
      positionStudioTabPill();
      positionGenderPill();
      positionSegPill(el.targetLangSwitch, el.targetLangPill);
      positionSegPill(el.voiceModeSwitch, el.voiceModePill);
      positionSegPill(el.uiLangSwitch, el.uiLangPill);
    });

    const handleCancelJob = async () => {
      if (!state.busy) return;
      if (el.btnCancelAnalyze) el.btnCancelAnalyze.disabled = true;
      if (el.btnCancelExport) el.btnCancelExport.disabled = true;
      await api.cancelJob();
      showToast(t('toastStopping'), 'info', 2200);
    };
    el.btnCancelAnalyze?.addEventListener('click', handleCancelJob);
    el.btnCancelExport?.addEventListener('click', handleCancelJob);

    el.selectQuickProvider.addEventListener('change', async () => {
      const nextProvider = el.selectQuickProvider.value;
      state.config = await api.saveConfig({ provider: nextProvider });
      refreshTopBadges();
      if (!hasValidApiKey()) {
        showToast(
          nextProvider === 'groq' ? t('toastNeedGroqSwitch') : t('toastNeedGeminiSwitch'),
          'info',
          4200
        );
        openSettingsModal();
      } else {
        const names = {
          offline: t('providerNameOffline'),
          groq: t('providerNameGroq'),
          gemini: t('providerNameGemini')
        };
        showToast(t('toastSwitchedProvider', { name: names[nextProvider] }), 'ok', 2400);
      }
    });

    document.querySelectorAll('input[name="provider"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        syncProviderModalFields(radio.value);
      });
    });

    document.querySelectorAll('.toggle-secret').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.target);
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.textContent = showing ? t('btnShow') : t('btnHide');
      });
    });

    el.linkAistudio.addEventListener('click', (e) => {
      e.preventDefault();
      api.openExternal('https://aistudio.google.com/apikey');
    });

    el.linkGroq.addEventListener('click', (e) => {
      e.preventDefault();
      api.openExternal('https://console.groq.com/keys');
    });

    el.linkFish?.addEventListener('click', (e) => {
      e.preventDefault();
      api.openExternal('https://fish.audio/app/api-keys');
    });

    el.linkElevenlabs?.addEventListener('click', (e) => {
      e.preventDefault();
      api.openExternal('https://elevenlabs.io/app/settings/api-keys');
    });

    el.btnDownloadSeedvc?.addEventListener('click', async () => {
      el.btnDownloadSeedvc.disabled = true;
      el.vcDownloadProgress.classList.remove('hidden');
      try {
        await api.downloadSeedVcModels();
        state.engine = await api.getEngineStatus();
        refreshEngineUI();
        showToast(t('toastSeedvcDone'), 'ok', 4500);
      } catch (err) {
        showToast(cleanErrorMessage(err) || t('toastSeedvcFail'), 'err', 7000);
        el.btnDownloadSeedvc.disabled = false;
      } finally {
        setTimeout(() => el.vcDownloadProgress.classList.add('hidden'), 1200);
      }
    });

    // Target language toggle (Vietnamese / English)
    const setTargetLang = async (lang) => {
      const next = lang === 'en' ? 'en' : 'vi';
      if (state.targetLang === next) return;
      state.targetLang = next;
      syncTargetLangUI();
      renderSubtitleList();
      await api.saveConfig({ targetLang: next });
      showToast(next === 'en' ? t('toastTargetEn') : t('toastTargetVi'), 'ok', 2600);
    };
    el.btnLangVi?.addEventListener('click', () => setTargetLang('vi'));
    el.btnLangEn?.addEventListener('click', () => setTargetLang('en'));

    el.btnOpenOllama.addEventListener('click', () => {
      api.openExternal('https://ollama.com/download');
    });

    el.btnCheckOllama.addEventListener('click', async () => {
      el.btnCheckOllama.disabled = true;
      try {
        await api.saveConfig({ ollamaUrl: el.cfgOllamaUrl.value.trim() || 'http://127.0.0.1:11434' });
        state.engine = await api.getEngineStatus();
        refreshEngineUI();
        showToast(
          state.engine?.ollama?.running ? t('toastOllamaOk') : t('toastOllamaNone'),
          state.engine?.ollama?.running ? 'ok' : 'info'
        );
      } finally {
        el.btnCheckOllama.disabled = false;
      }
    });

    el.btnDownloadLama.addEventListener('click', async () => {
      el.btnDownloadLama.disabled = true;
      el.downloadProgress.classList.remove('hidden');
      try {
        await api.downloadLamaModel();
        state.engine = await api.getEngineStatus();
        refreshEngineUI();
        showToast(t('toastLamaDone'), 'ok');
      } catch (err) {
        showToast(err.message || t('toastLamaFail'), 'err', 6000);
        el.btnDownloadLama.disabled = false;
      } finally {
        setTimeout(() => el.downloadProgress.classList.add('hidden'), 1200);
      }
    });

    // Tabs (with sliding selected-pill & smooth content rise)
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-body').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        positionStudioTabPill(btn);
        positionStudioGhostPill(null);
        const targetPanel = $(btn.dataset.tab);
        targetPanel.classList.add('active');
        if (btn.dataset.tab === 'tab-dubbing') {
          requestAnimationFrame(() => {
            positionSegPill(el.voiceModeSwitch, el.voiceModePill);
            positionGenderPill();
          });
        }
        btn.closest('.tabs-panel')?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
    });

    // Hardsub Removal controls
    let prefSaveTimer = null;
    const persistStudioPrefs = () => {
      clearTimeout(prefSaveTimer);
      prefSaveTimer = setTimeout(() => {
        api.saveConfig({
          defaultTone: el.selectTone.value,
          removalMode: state.removalMode,
          fastMethod: state.fastMethod,
          aiMethod: state.aiMethod,
          aiMaskMode: state.aiMaskMode,
          subtitleStyle: { ...state.style }
        }).catch(() => {});
      }, 400);
    };

    el.selectTone.addEventListener('change', persistStudioPrefs);
    el.chkRemoveHardsub.addEventListener('change', syncRemovalControls);
    document.querySelectorAll('input[name="removalMode"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        state.removalMode = radio.value;
        syncRemovalControls();
        persistStudioPrefs();
      });
    });
    el.selectFastMethod.addEventListener('change', () => {
      state.fastMethod = el.selectFastMethod.value;
      persistStudioPrefs();
    });
    el.selectAiMethod.addEventListener('change', () => {
      state.aiMethod = el.selectAiMethod.value;
      persistStudioPrefs();
    });
    el.selectAiMask.addEventListener('change', () => {
      state.aiMaskMode = el.selectAiMask.value;
      persistStudioPrefs();
    });
    el.btnResetRoi.addEventListener('click', () => {
      state.roi = state.detection?.box
        ? { ...state.detection.box }
        : { x: 0.06, y: 0.78, w: 0.88, h: 0.16 };
      renderRoiBox();
    });

    // Watermark Auto-Detect Removal & ZuuSub Brand Replacement controls
    el.chkRemoveWatermark?.addEventListener('change', () => {
      syncWatermarkControls();
      persistWatermarkConfig();
    });
    el.btnScanWatermark?.addEventListener('click', runScanWatermark);
    el.selectWmMethod?.addEventListener('change', () => {
      state.watermark.removeMethod = el.selectWmMethod.value || 'delogo';
      persistWatermarkConfig();
    });
    el.chkWmRemoveAll?.addEventListener('change', () => {
      state.watermark.removeAllDetected = el.chkWmRemoveAll.checked;
      persistWatermarkConfig();
    });
    el.btnResetWmRoi?.addEventListener('click', () => {
      const detected = state.watermark.detectedBoxes?.[0];
      state.watermark.roi = detected
        ? { x: detected.x, y: detected.y, w: detected.w, h: detected.h }
        : { x: 0.74, y: 0.03, w: 0.23, h: 0.08 };
      renderWmRoiBox();
      applyLiveWatermarkPreview();
    });
    el.chkReplaceWatermark?.addEventListener('change', () => {
      syncWatermarkControls();
      persistWatermarkConfig();
    });
    el.inputWmText?.addEventListener('input', () => {
      state.watermark.text = el.inputWmText.value;
      applyLiveWatermarkPreview();
      updateExportButtonLabel();
      persistWatermarkConfig();
    });
    el.selectWmPosition?.addEventListener('change', () => {
      state.watermark.position = el.selectWmPosition.value || 'auto';
      applyLiveWatermarkPreview();
      persistWatermarkConfig();
    });
    el.selectWmStyle?.addEventListener('change', () => {
      state.watermark.style = el.selectWmStyle.value || 'pill';
      applyLiveWatermarkPreview();
      persistWatermarkConfig();
    });
    el.wmScale?.addEventListener('input', () => {
      const v = Number(el.wmScale.value) || 1.0;
      state.watermark.scale = v;
      if (el.wmScaleVal) el.wmScaleVal.textContent = `${v.toFixed(1)}x`;
      applyLiveWatermarkPreview();
      persistWatermarkConfig();
    });
    el.wmOpacity?.addEventListener('input', () => {
      const pct = Number(el.wmOpacity.value) || 88;
      state.watermark.opacity = Number((pct / 100).toFixed(2));
      if (el.wmOpacityVal) el.wmOpacityVal.textContent = `${pct}%`;
      applyLiveWatermarkPreview();
      persistWatermarkConfig();
    });

    // Multilingual AI Voice Dubbing & Voice Cloning controls
    el.chkEnableDub.addEventListener('change', () => {
      syncDubbingControls();
      persistDubbingConfig();
    });
    el.voiceModeSwitch?.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.dubbing.voiceMode = btn.dataset.vmode || 'preset';
        syncVoiceModeUI();
        persistDubbingConfig();
      });
    });
    el.btnGenderMale.addEventListener('click', () => {
      populateVoicePresets('male');
      persistDubbingConfig();
    });
    el.btnGenderFemale.addEventListener('click', () => {
      populateVoicePresets('female');
      persistDubbingConfig();
    });
    el.selectVoicePreset.addEventListener('change', () => {
      if (state.targetLang === 'en') {
        state.dubbing.enPreset = el.selectVoicePreset.value;
      } else {
        state.dubbing.preset = el.selectVoicePreset.value;
      }
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });
    el.selectCloneSteps?.addEventListener('change', () => {
      state.dubbing.cloneDiffusionSteps = Number(el.selectCloneSteps.value) || 20;
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });
    el.selectCloneBaseGender?.addEventListener('change', () => {
      populateVoicePresets(el.selectCloneBaseGender.value || 'male', getActiveVoicePresetId());
      persistDubbingConfig();
    });
    el.selectCloneApiProvider?.addEventListener('change', () => {
      state.dubbing.cloneApiProvider = el.selectCloneApiProvider.value || 'fish';
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });
    el.btnOpenCloneKeys?.addEventListener('click', openSettingsModal);
    el.dubRefStart?.addEventListener('input', () => {
      state.dubbing.cloneRefStart = el.dubRefStart.value.trim();
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });
    el.dubRefEnd?.addEventListener('input', () => {
      state.dubbing.cloneRefEnd = el.dubRefEnd.value.trim();
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });

    el.btnPreviewVoice.addEventListener('click', () => runPreviewVoice(el.btnPreviewVoice));
    el.btnPreviewCloneLocal?.addEventListener('click', () => runPreviewVoice(el.btnPreviewCloneLocal));
    el.btnPreviewCloneApi?.addEventListener('click', () => runPreviewVoice(el.btnPreviewCloneApi));
    el.btnBuildDub.addEventListener('click', runBuildDubManual);
    el.voicePreviewAudio.addEventListener('ended', resetPreviewVoiceButtons);

    el.dubRate.addEventListener('input', () => {
      const v = Number(el.dubRate.value);
      state.dubbing.rateOffset = v;
      el.dubRateVal.textContent = v >= 0 ? `+${v}%` : `${v}%`;
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });
    el.dubPitch.addEventListener('input', () => {
      const v = Number(el.dubPitch.value);
      state.dubbing.pitchOffset = v;
      el.dubPitchVal.textContent = v >= 0 ? `+${v}Hz` : `${v}Hz`;
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });
    el.dubOrigVol.addEventListener('input', () => {
      const pct = Number(el.dubOrigVol.value);
      state.dubbing.originalVolume = Number((pct / 100).toFixed(2));
      el.dubOrigVolVal.textContent = pct === 0 ? t('origVolMuted') : `${pct}%`;
      syncPreviewAudioVolume();
      persistDubbingConfig();
    });
    el.dubAutoSync.addEventListener('change', () => {
      state.dubbing.autoSync = el.dubAutoSync.checked;
      refreshDubTrackStatusUI();
      persistDubbingConfig();
    });
    el.dubBurnSubs.addEventListener('change', () => {
      state.dubbing.burnSubtitles = el.dubBurnSubs.checked;
      if (!state.busy) el.btnAnalyze.innerHTML = getAnalyzeButtonHtml();
      updateExportButtonLabel();
      updateLiveSubtitleForTime(el.videoPlayer.currentTime);
      persistDubbingConfig();
    });

    // Subtitle Style controls (instant live preview!)
    const updateStyle = () => {
      state.style.fontName = el.styleFont.value;
      state.style.fontSize = Number(el.styleSize.value);
      state.style.marginBottom = Number(el.styleMargin.value);
      state.style.primaryColor = el.styleColor.value;
      state.style.outlineColor = el.styleOutline.value;
      state.style.bold = el.styleBold.checked;
      state.style.boxEnabled = el.styleBox.checked;

      el.styleSizeVal.textContent = String(state.style.fontSize);
      el.styleMarginVal.textContent = String(state.style.marginBottom);
      applyLiveSubtitleStyle();
      persistStudioPrefs();
    };

    [el.styleFont, el.styleSize, el.styleMargin, el.styleColor, el.styleOutline, el.styleBold, el.styleBox].forEach(
      (ctrl) => ctrl.addEventListener('input', updateStyle)
    );

    // Analyze & Export actions
    el.btnAnalyze.addEventListener('click', runAnalyze);
    el.btnRetranslate.addEventListener('click', runRetranslate);
    el.btnExportVideo.addEventListener('click', runExportVideo);
    el.btnDismissAnalyzeErr.addEventListener('click', hideAnalyzeError);

    el.btnExportSrt.addEventListener('click', async () => {
      if (!state.entries.length) return;
      const res = await api.exportSrt({
        videoPath: state.videoPath,
        entries: state.entries,
        targetLang: state.targetLang
      });
      if (!res.canceled) {
        showToast(t('toastSrtSaved'), 'ok');
      }
    });

    el.btnOpenOutputFolder.addEventListener('click', () => {
      if (state.lastOutputPath) api.showInFolder(state.lastOutputPath);
    });

    el.btnAddLine.addEventListener('click', () => {
      const now = Number((el.videoPlayer.currentTime || 0).toFixed(2));
      const newEntry = {
        id: state.entries.length + 1,
        start: now,
        end: Number(Math.min(state.meta?.duration || now + 2.5, now + 2.5).toFixed(2)),
        original: '',
        vietnamese: t('newSubLinePlaceholder'),
        speaker: ''
      };
      state.entries.push(newEntry);
      state.entries.sort((a, b) => a.start - b.start);
      state.entries.forEach((x, idx) => (x.id = idx + 1));
      renderSubtitleList();
      updateLiveSubtitleForTime(now);
    });

    // Video player sync (live subtitle preview + live Vietnamese dubbed audio sync!)
    el.videoPlayer.addEventListener('loadedmetadata', syncOverlayBounds);
    el.videoPlayer.addEventListener('play', () => {
      if (el.voicePreviewAudio && !el.voicePreviewAudio.paused) {
        el.voicePreviewAudio.pause();
        el.voicePreviewAudio.currentTime = 0;
        resetPreviewVoiceButtons();
      }
      if (state.dubbing.enabled && state.dubTrackUrl) {
        syncPreviewAudioVolume();
        el.dubSyncAudio.currentTime = el.videoPlayer.currentTime;
        el.dubSyncAudio.playbackRate = el.videoPlayer.playbackRate;
        el.dubSyncAudio.play().catch(() => {});
      }
    });
    el.videoPlayer.addEventListener('pause', () => {
      if (!el.dubSyncAudio.paused) el.dubSyncAudio.pause();
    });
    el.videoPlayer.addEventListener('ended', () => {
      if (!el.dubSyncAudio.paused) el.dubSyncAudio.pause();
    });
    el.videoPlayer.addEventListener('ratechange', () => {
      el.dubSyncAudio.playbackRate = el.videoPlayer.playbackRate;
    });
    el.videoPlayer.addEventListener('timeupdate', () => {
      updateLiveSubtitleForTime(el.videoPlayer.currentTime);
      if (state.dubbing.enabled && state.dubTrackUrl && !el.videoPlayer.paused) {
        const drift = Math.abs(el.dubSyncAudio.currentTime - el.videoPlayer.currentTime);
        if (drift > 0.35) {
          el.dubSyncAudio.currentTime = el.videoPlayer.currentTime;
        }
      }
    });
    el.videoPlayer.addEventListener('seeked', () => {
      updateLiveSubtitleForTime(el.videoPlayer.currentTime);
      if (state.dubbing.enabled && state.dubTrackUrl) {
        el.dubSyncAudio.currentTime = el.videoPlayer.currentTime;
        if (!el.videoPlayer.paused) {
          el.dubSyncAudio.play().catch(() => {});
        }
      }
    });

    new ResizeObserver(syncOverlayBounds).observe(el.videoStage);

    // Real-time progress listener from main process
    api.onProgress((ev) => {
      const pct = Math.max(0, Math.min(100, Number(ev.percent) || 0));
      if (ev.channel === 'analyze') {
        el.analyzeProgress.classList.remove('hidden');
        el.analyzeProgressFill.style.width = `${pct}%`;
        el.analyzeProgressPct.textContent = `${pct}%`;
        if (ev.message) el.analyzeProgressText.textContent = ev.message;
        const rSub = $('right-progress-sub');
        const rTitle = $('right-progress-title');
        if (rTitle) rTitle.textContent = t('rightProgressPct', { pct });
        if (rSub && ev.message) rSub.textContent = ev.message;
      } else if (ev.channel === 'export') {
        el.exportProgress.classList.remove('hidden');
        el.exportProgressFill.style.width = `${pct}%`;
        el.exportProgressPct.textContent = `${pct}%`;
        if (ev.message) el.exportProgressText.textContent = ev.message;
      } else if (ev.channel === 'download') {
        el.downloadProgress.classList.remove('hidden');
        el.downloadProgressFill.style.width = `${pct}%`;
        el.downloadProgressPct.textContent = `${pct}%`;
        if (ev.message) el.downloadProgressText.textContent = ev.message;
      } else if (ev.channel === 'download-vc') {
        el.vcDownloadProgress?.classList.remove('hidden');
        if (el.vcDownloadProgressFill) el.vcDownloadProgressFill.style.width = `${pct}%`;
        if (el.vcDownloadProgressPct) el.vcDownloadProgressPct.textContent = `${pct}%`;
        if (ev.message && el.vcDownloadProgressText) el.vcDownloadProgressText.textContent = ev.message;
      } else if (ev.channel === 'preview') {
        if (ev.message) {
          const vm = state.dubbing.voiceMode;
          const btn = vm === 'clone_local' ? el.btnPreviewCloneLocal : vm === 'clone_api' ? el.btnPreviewCloneApi : el.btnPreviewVoice;
          if (btn && btn.disabled) btn.textContent = `${pct}%...`;
        }
      }
    });
  }

  async function init() {
    let savedTheme = 'dark';
    try {
      savedTheme = localStorage.getItem('subviet-theme') || 'dark';
    } catch {
      savedTheme = 'dark';
    }
    applyTheme(savedTheme);

    bindEvents();
    initInteractiveEffects();
    initDragAndDrop();
    initRoiInteractions();
    initWmRoiInteractions();

    state.config = await api.getConfig();
    if (state.config.subtitleStyle) {
      state.style = { ...state.style, ...state.config.subtitleStyle };
    }
    state.removalMode = state.config.removalMode || 'fast';
    state.fastMethod = state.config.fastMethod || 'delogo';
    state.aiMethod = state.config.aiMethod || 'lama';
    state.aiMaskMode = state.config.aiMaskMode || 'text';
    document.querySelectorAll('input[name="removalMode"]').forEach((r) => {
      r.checked = r.value === state.removalMode;
    });
    el.selectFastMethod.value = state.fastMethod;
    el.selectAiMethod.value = state.aiMethod;
    el.selectAiMask.value = state.aiMaskMode;
    el.selectTone.value = state.config.defaultTone || 'natural';
    el.styleFont.value = state.style.fontName;
    el.styleSize.value = state.style.fontSize;
    el.styleSizeVal.textContent = String(state.style.fontSize);
    el.styleMargin.value = state.style.marginBottom;
    el.styleMarginVal.textContent = String(state.style.marginBottom);
    el.styleColor.value = state.style.primaryColor;
    el.styleOutline.value = state.style.outlineColor;
    el.styleBold.checked = state.style.bold !== false;
    el.styleBox.checked = Boolean(state.style.boxEnabled);

    state.targetLang = state.config.targetLang === 'en' ? 'en' : 'vi';
    if (state.config.dubbing) {
      state.dubbing = { ...state.dubbing, ...state.config.dubbing };
    }
    el.chkEnableDub.checked = Boolean(state.dubbing.enabled);
    if (el.selectCloneSteps) el.selectCloneSteps.value = String(state.dubbing.cloneDiffusionSteps || 20);
    if (el.selectCloneBaseGender) el.selectCloneBaseGender.value = state.dubbing.gender || 'male';
    if (el.selectCloneApiProvider) el.selectCloneApiProvider.value = state.dubbing.cloneApiProvider || 'fish';
    if (el.dubRefStart) el.dubRefStart.value = state.dubbing.cloneRefStart || '';
    if (el.dubRefEnd) el.dubRefEnd.value = state.dubbing.cloneRefEnd || '';

    el.dubRate.value = state.dubbing.rateOffset || 0;
    el.dubRateVal.textContent = `${state.dubbing.rateOffset >= 0 ? '+' : ''}${state.dubbing.rateOffset || 0}%`;
    el.dubPitch.value = state.dubbing.pitchOffset || 0;
    el.dubPitchVal.textContent = `${state.dubbing.pitchOffset >= 0 ? '+' : ''}${state.dubbing.pitchOffset || 0}Hz`;
    const volPct = Math.round((state.dubbing.originalVolume ?? 0) * 100);
    el.dubOrigVol.value = volPct;
    el.dubOrigVolVal.textContent = volPct === 0 ? t('origVolMuted') : `${volPct}%`;
    el.dubAutoSync.checked = state.dubbing.autoSync !== false;
    el.dubBurnSubs.checked = state.dubbing.burnSubtitles !== false;

    // Apply UI language from config (strictly defaults to English 'en')
    const initialUiLang = state.config.uiLang === 'vi' ? 'vi' : 'en';
    applyUiLang(initialUiLang, { persist: false, notify: false });
    syncDubbingControls();

    if (state.config.watermark) {
      state.watermark = {
        ...state.watermark,
        ...state.config.watermark,
        roi: state.watermark.roi,
        detectedBoxes: [],
        hasWatermark: false
      };
    }
    if (el.chkRemoveWatermark) el.chkRemoveWatermark.checked = Boolean(state.watermark.removeEnabled);
    if (el.selectWmMethod) el.selectWmMethod.value = state.watermark.removeMethod || 'delogo';
    if (el.chkWmRemoveAll) el.chkWmRemoveAll.checked = state.watermark.removeAllDetected !== false;
    if (el.chkReplaceWatermark) el.chkReplaceWatermark.checked = Boolean(state.watermark.replaceEnabled);
    if (el.inputWmText) el.inputWmText.value = state.watermark.text || 'ZuuSub';
    if (el.selectWmPosition) el.selectWmPosition.value = state.watermark.position || 'auto';
    if (el.selectWmStyle) el.selectWmStyle.value = state.watermark.style || 'pill';
    if (el.wmScale) {
      const sc = Number(state.watermark.scale) || 1.0;
      el.wmScale.value = String(sc);
      if (el.wmScaleVal) el.wmScaleVal.textContent = `${sc.toFixed(1)}x`;
    }
    if (el.wmOpacity) {
      const opPct = Math.round((Number(state.watermark.opacity) || 0.88) * 100);
      el.wmOpacity.value = String(opPct);
      if (el.wmOpacityVal) el.wmOpacityVal.textContent = `${opPct}%`;
    }
    syncWatermarkControls();

    refreshTopBadges();

    state.engine = await api.getEngineStatus();
    refreshEngineUI();
  }

  window.addEventListener('error', (ev) => {
    const msg = cleanErrorMessage(ev.error || ev.message);
    showToast(t('toastUiErr', { msg }), 'err', 8000);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const msg = cleanErrorMessage(ev.reason);
    showToast(t('toastRuntimeErr', { msg }), 'err', 8000);
  });

  init();
})();
