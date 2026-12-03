const fs = require('fs');
const path = require('path');
const os = require('os');

const ACTIVE_GROQ_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b'
];

const ACTIVE_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-flash-lite-latest'
];

const DEFAULT_CONFIG = {
  // 3 Modes: 'offline' (100% Free, Zero Key) | 'groq' (Groq API Free) | 'gemini' (Google Gemini API)
  provider: 'offline',

  // Mode 1: Offline 100%
  offlineWhisperModel: 'small', // 'base' | 'small' | 'medium' | 'large-v3-turbo'
  offlineTranslator: 'auto', // 'auto' (Ollama -> Free fallback) | 'ollama' | 'free'
  ollamaUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5:7b',

  // Mode 2: Groq API Free (no credit card required)
  groqApiKey: '',
  groqModel: 'qwen/qwen3.8-27b',
  groqWhisperModel: 'whisper-large-v3-turbo',

  // Mode 3: Google Gemini API (3.8 / 3.x only)
  geminiApiKey: '',
  geminiModel: 'gemini-3.8-flash',

  // Voice Cloning API Keys (Cross-lingual accent preservation)
  fishApiKey: '',
  fishModel: 's2.1-pro-free', // 's2.1-pro-free' | 's2.1-pro' | 's2-pro'
  elevenlabsApiKey: '',
  elevenlabsModel: 'eleven_multilingual_v2',

  // Interface UI language: 'en' (English — default) | 'vi' (Tiếng Việt)
  uiLang: 'en',

  // Target output language for subtitles & dubbing: 'vi' (Tiếng Việt) | 'en' (English)
  targetLang: 'vi',

  defaultTone: 'natural',
  customContext: '',
  removalMode: 'fast', // 'fast' | 'ai'
  fastMethod: 'delogo', // 'delogo' | 'blur' | 'band'
  aiMethod: 'lama', // 'lama' | 'opencv'
  aiMaskMode: 'text', // 'text' | 'box'
  watermark: {
    removeEnabled: false,
    removeMethod: 'delogo', // 'delogo' | 'blur'
    removeAllDetected: true,
    replaceEnabled: false,
    text: 'ZuuSub',
    style: 'pill', // 'pill' | 'clean' | 'minimal'
    position: 'auto', // 'auto' (over removed watermark) | 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
    scale: 1.0,
    opacity: 0.88
  },
  dubbing: {
    enabled: false,
    voiceMode: 'preset', // 'preset' | 'clone_local' | 'clone_api'
    cloneApiProvider: 'fish', // 'fish' | 'elevenlabs'
    cloneDiffusionSteps: 20, // 12 (fast) | 20 (balanced) | 30 (studio)
    cloneRefStart: '', // optional custom reference start sec (blank = auto-detect)
    cloneRefEnd: '', // optional custom reference end sec
    gender: 'male', // 'male' | 'female'
    preset: 'male_mc',
    enPreset: 'en_male_mc',
    rateOffset: 0,
    pitchOffset: 0,
    autoSync: true,
    originalVolume: 0, // 0 = mute foreign voice completely; user can raise to 10-20% to keep BGM
    burnSubtitles: true
  },
  subtitleStyle: {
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
  }
};

function getConfigDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const ghDir = path.join(appData, 'GHSubStudio');
  const legacyDir = path.join(appData, 'SubVietStudio');
  // Preserve existing cached models (~2GB) & settings if migrating from SubVietStudio
  if (!fs.existsSync(ghDir) && fs.existsSync(legacyDir)) {
    return legacyDir;
  }
  return ghDir;
}

function getConfigPath() {
  return path.join(getConfigDir(), 'config.json');
}

function getModelsDir() {
  return path.join(getConfigDir(), 'models');
}

function deepMerge(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeConfig(cfg) {
  let dirty = false;
  if (!['offline', 'groq', 'gemini'].includes(cfg.provider)) {
    cfg.provider = 'offline';
    dirty = true;
  }
  // Auto-migrate deprecated Groq models (e.g., llama-3.3-70b-versatile, qwen3-32b) to live active model
  const deprecatedGroq = [
    'llama-3.3-70b-versatile',
    'qwen/qwen3-32b',
    'meta-llama/llama-4-scout-17b-16e-instruct'
  ];
  if (deprecatedGroq.includes(cfg.groqModel) || !cfg.groqModel) {
    cfg.groqModel = DEFAULT_CONFIG.groqModel;
    dirty = true;
  }
  // Auto-migrate retired Gemini 1.x / 2.x models (and avoid Gemini 4.x per user preference) -> gemini-3.8-flash
  const deprecatedGemini = [
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-2.0-flash',
    'gemini-1.5-flash',
    'gemini-1.5-pro'
  ];
  if (!cfg.geminiModel || deprecatedGemini.includes(cfg.geminiModel) || /^gemini-4/i.test(cfg.geminiModel)) {
    cfg.geminiModel = DEFAULT_CONFIG.geminiModel;
    dirty = true;
  }
  if (!['en', 'vi'].includes(cfg.uiLang)) {
    cfg.uiLang = 'en';
    dirty = true;
  }
  if (!['vi', 'en'].includes(cfg.targetLang)) {
    cfg.targetLang = 'vi';
    dirty = true;
  }
  if (!cfg.dubbing || typeof cfg.dubbing !== 'object') {
    cfg.dubbing = structuredClone(DEFAULT_CONFIG.dubbing);
    dirty = true;
  } else {
    if (!['preset', 'clone_local', 'clone_api'].includes(cfg.dubbing.voiceMode)) {
      cfg.dubbing.voiceMode = 'preset';
      dirty = true;
    }
    if (!['fish', 'elevenlabs'].includes(cfg.dubbing.cloneApiProvider)) {
      cfg.dubbing.cloneApiProvider = 'fish';
      dirty = true;
    }
  }
  return { cfg, dirty };
}

function loadConfig() {
  try {
    const filePath = getConfigPath();
    if (!fs.existsSync(filePath)) {
      return structuredClone(DEFAULT_CONFIG);
    }
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    const merged = deepMerge(DEFAULT_CONFIG, parsed);
    const { cfg, dirty } = sanitizeConfig(merged);
    if (dirty) {
      try {
        fs.writeFileSync(filePath, JSON.stringify(cfg, null, 2), 'utf8');
      } catch {
        // ignore write failure during read
      }
    }
    return cfg;
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig(partial) {
  const merged = deepMerge(loadConfig(), partial);
  const { cfg } = sanitizeConfig(merged);
  const dir = getConfigDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

module.exports = {
  ACTIVE_GROQ_MODELS,
  ACTIVE_GEMINI_MODELS,
  DEFAULT_CONFIG,
  getConfigDir,
  getConfigPath,
  getModelsDir,
  loadConfig,
  saveConfig
};
