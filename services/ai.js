const fs = require('fs');
const path = require('path');
const { normalizeEntries } = require('./subtitle');

const TONE_PROMPTS = {
  natural:
    'Khẩu ngữ đời thường tự nhiên như người Việt nói chuyện ngoài đời thật. Chọn đại từ xưng hô chuẩn xác theo tuổi tác, giới tính và quan hệ nhân vật (anh/em, cậu/tớ, tao/mày, ông/tôi, chú/cháu, cô/cháu...) — tuyệt đối không dịch máy móc kiểu "tôi/bạn".',
  cinema:
    'Phong cách biên kịch lồng tiếng phim điện ảnh/drama: câu thoại giàu cảm xúc, nhịp điệu mượt khi đọc thành tiếng, chọn xưng hô sắc nét đúng tính cách nhân vật.',
  historical:
    'Phong cách phim cổ trang/kiếm hiệp/tiên hiệp: văn phong Hán-Việt uyển chuyển, xưng hô đúng bối cảnh (ta/ngươi, huynh/đệ, tỷ/muội, công tử, cô nương, tại hạ, bệ hạ...).',
  vlog:
    'Phong cách Review/Vlog/TikTok/Douyin: trẻ trung, bắt tai, gãy gọn, chuyển hóa thành ngữ/tiếng lóng tự nhiên như creator Việt Nam nói thật.',
  anime:
    'Phong cách Anime/Hoạt hình: giàu biểu cảm, đúng cá tính nhân vật, xưng hô tự nhiên theo tuổi tác và quan hệ (cậu/tớ, tao/mày, anh/em, đàn anh/đàn em...).',
  formal:
    'Phong cách bản tin truyền hình / tài liệu / phỏng vấn chuyên sâu (như VTV): trang trọng nhưng vẫn tự nhiên khi đọc lên, mạch lạc, súc tích, chuẩn xác thuật ngữ chuyên ngành.'
};

function getToneInstruction(tone, customContext) {
  const base = TONE_PROMPTS[tone] || TONE_PROMPTS.natural;
  const extra = customContext && customContext.trim()
    ? `\n- Ghi chú ngữ cảnh từ người dùng (ƯU TIÊN TUÂN THỦ): ${customContext.trim()}`
    : '';
  return `${base}${extra}`;
}

const COMPACT_TONES = {
  natural: 'natural daily spoken Vietnamese; match speaker pronouns (anh/em, cậu/tớ, tao/mày, chú/cháu) — never robotic tôi/bạn',
  cinema: 'cinematic drama dubbing Vietnamese; vivid, rhythmic, character-true pronouns',
  historical: 'historical wuxia Vietnamese (ta/ngươi, huynh/muội, công tử, Hán-Việt where fitting)',
  vlog: 'energetic modern Vietnamese vlog/TikTok style; punchy idioms',
  anime: 'expressive anime Vietnamese; lively natural character pronouns',
  formal: 'broadcast VTV/documentary Vietnamese; crisp, authoritative yet smooth when spoken aloud'
};

const COMPACT_EN_TONES = {
  natural: 'natural everyday spoken English; warm, idiomatic, conversational (never stiff literal translation)',
  cinema: 'cinematic film/drama English dubbing; expressive, emotionally resonant, smooth rhythm',
  historical: 'classic historical drama English; refined yet clear and natural when spoken aloud',
  vlog: 'punchy modern YouTube/TikTok English; energetic, engaging, natural slang/idioms',
  anime: 'expressive English anime dubbing; lively, character-true delivery',
  formal: 'authoritative broadcast news/documentary English (BBC/CNBC style); crisp, clear, precise'
};

function normalizeTargetLang(targetLang) {
  return String(targetLang || 'vi').toLowerCase().startsWith('en') ? 'en' : 'vi';
}

function computeSyllableBudget(entry, targetLang = 'vi') {
  const dur = Math.max(0.6, Number(((Number(entry.end) || 0) - (Number(entry.start) || 0)).toFixed(1)));
  if (normalizeTargetLang(targetLang) === 'en') {
    // Natural spoken English pace: ~2.4 to 3.7 words/second
    const minW = Math.max(2, Math.floor(dur * 2.3));
    const maxW = Math.max(minW + 2, Math.ceil(dur * 3.7));
    return { d: dur, minW, maxW, w: `${minW}-${maxW}` };
  }
  // Natural spoken Vietnamese pace: ~3.0 to 4.8 syllables/second
  const minW = Math.max(2, Math.floor(dur * 3.0));
  const maxW = Math.max(minW + 2, Math.ceil(dur * 4.8));
  return { d: dur, minW, maxW, w: `${minW}-${maxW}` };
}

function estimateLineOutputTokens(entry, targetLang = 'vi') {
  const lang = normalizeTargetLang(targetLang);
  const { maxW } = computeSyllableBudget(entry, lang);
  const srcLen = String(entry.original || entry.vietnamese || '').length;
  const mult = lang === 'en' ? 1.45 : 1.85;
  return Math.max(16, Math.min(72, Math.ceil(Math.max(maxW * mult, srcLen * 0.72)) + 5));
}

function buildDynamicBatches(entries, maxOutTokens = 440, maxLines = 20, targetLang = 'vi') {
  const batches = [];
  let cur = [];
  let curOut = 0;

  for (const e of entries) {
    const est = estimateLineOutputTokens(e, targetLang);
    if (cur.length > 0 && (cur.length >= maxLines || curOut + est > maxOutTokens)) {
      batches.push({ entries: cur, estOutTokens: curOut });
      cur = [];
      curOut = 0;
    }
    cur.push(e);
    curOut += est;
  }
  if (cur.length > 0) {
    batches.push({ entries: cur, estOutTokens: curOut });
  }
  return batches;
}

function buildCompactSystemPrompt({ tone, customContext, dubbingMode = false, includeCtxHeader = false, targetLang = 'vi' }) {
  const lang = normalizeTargetLang(targetLang);
  const ctxLine = customContext && customContext.trim() ? `\nContext: ${customContext.trim()}` : '';

  if (lang === 'en') {
    const styleDesc = COMPACT_EN_TONES[tone] || COMPACT_EN_TONES.natural;
    const nameRule =
      'KEEP all real proper nouns, people & brand names in exact standard English spelling (e.g. 黄仁勋->Jensen Huang, 英伟达->NVIDIA, 台积电->TSMC, 马斯克->Elon Musk, 特朗普->Donald Trump, 华为->Huawei, 抖音->Douyin).';
    const paceRule = dubbingMode
      ? 'Match each line\'s target English word count (min-max): tighten verbose lines to avoid dub speed-up; naturally round out ultra-short lines (without inventing facts) so voice fits the beat.'
      : 'Keep each line concise and near its target English word count (min-max).';
    const outRule = includeCtxHeader
      ? 'Reply ONLY: first line "CTX: <1 short Vietnamese summary of context & kept proper nouns>", then one line per input: id|English'
      : 'Reply ONLY one line per input: id|English (no markdown, no explanations).';

    return `Expert English dubbing localizer. Translate sense-for-sense into natural spoken English — NEVER stiff word-by-word translation; connect split sentences smoothly.
Style: ${styleDesc}${ctxLine}
Names: ${nameRule}
Timing: ${paceRule}
Input lines: id|min-max|source
${outRule}`;
  }

  const styleDesc = COMPACT_TONES[tone] || COMPACT_TONES.natural;
  const nameRule =
    tone === 'historical'
      ? 'Keep historical Chinese names in standard Hán-Việt; keep modern/Western names as-is.'
      : 'KEEP all modern/international proper nouns, people & brands in exact English/Latin spelling — NEVER transliterate to Hán-Việt (e.g. 黄仁勋->Jensen Huang, 英伟达->NVIDIA, 台积电->TSMC, 马斯克->Elon Musk, 特朗普->Donald Trump, 谷歌->Google, 微软->Microsoft).';
  const paceRule = dubbingMode
    ? 'Match each line\'s target Vietnamese syllable count (min-max): tighten dense lines so dubbing avoids speed-up; naturally flesh out ultra-short lines (without inventing facts) so voice fits the beat.'
    : 'Keep each line concise and near its target syllable count (min-max).';
  const outRule = includeCtxHeader
    ? 'Reply ONLY: first line "CTX: <1 short Vietnamese sentence on context, pronouns & kept proper nouns>", then one line per input: id|Vietnamese'
    : 'Reply ONLY one line per input: id|Vietnamese (no markdown, no explanations).';

  return `Expert Vietnamese dubbing localizer. Translate sense-for-sense into natural spoken Vietnamese — NEVER word-by-word (avoid stiff "được...bởi", "một cái", "một cách", connect split sentences smoothly).
Style: ${styleDesc}${ctxLine}
Names: ${nameRule}
Timing: ${paceRule}
Input lines: id|min-max|source
${outRule}`;
}

function formatPipeInput(chunk, targetLang = 'vi') {
  return chunk
    .map((e) => {
      const { w } = computeSyllableBudget(e, targetLang);
      const txt = String(e.original || e.vietnamese || '').replace(/\r?\n/g, ' ').replace(/\|/g, '/').trim();
      return `${e.id}|${w}|${txt}`;
    })
    .join('\n');
}

function parsePipeTranslations(rawText) {
  let clean = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[a-z]*\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  let ctx = '';
  const map = new Map();

  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const ctxMatch = line.match(/^[\s*-]*\*{0,2}CTX\*{0,2}\s*[:|]\s*(.+)$/i);
    if (ctxMatch) {
      ctx = ctxMatch[1].trim();
      continue;
    }
    const m = line.match(/^[\s*-]*\*{0,2}(\d+)\*{0,2}\s*[|：:]\s*(.+)$/);
    if (m) {
      const id = Number(m[1]);
      // Strip accidental echoed "min-max|" (with optional spaces) if model copied middle column
      let tr = m[2].trim().replace(/^\d+\s*-\s*\d+\s*\|\s*/, '').trim();
      if (id && tr) map.set(id, tr);
    }
  }
  return { ctx, map };
}

function buildLocalizationRules({ tone, customContext, dubbingMode = false, targetLang = 'vi' }) {
  if (normalizeTargetLang(targetLang) === 'en') {
    const styleDesc = COMPACT_EN_TONES[tone] || COMPACT_EN_TONES.natural;
    const extra = customContext && customContext.trim() ? `\n  * User context note: ${customContext.trim()}` : '';
    const pace = dubbingMode
      ? 'Match spoken English duration (~2.5-3.5 words/sec) so AI dubbing stays natural without speed-up or awkward silence.'
      : 'Keep subtitles crisp, natural, and well-paced for the time window.';
    return `DEEP ENGLISH DUBBING & SUBTITLE LOCALIZATION RULES:
1. SENSE-FOR-SENSE NATURAL ENGLISH (ZERO WORD-BY-WORD):
  * Rewrite ideas idiomatically in fluent spoken English — connect split clauses smoothly.
  * Style: ${styleDesc}${extra}
2. PROPER NOUNS:
  * Keep all real people, companies, and brands in exact standard English spelling (e.g. 黄仁勋 -> "Jensen Huang", 英伟达 -> "NVIDIA", 台积电 -> "TSMC", 马斯克 -> "Elon Musk", OpenAI, Huawei).
3. PACING & DUBBING ISOCHRONY:
  * ${pace}`;
  }

  const isHistorical = tone === 'historical';
  const properNounRule = isHistorical
    ? 'Tên riêng nhân vật/địa danh cổ trang Trung Quốc dùng Hán-Việt quen thuộc; tên thương hiệu/người phương Tây/hiện đại giữ nguyên tên gốc tiếng Anh chuẩn.'
    : 'BẮT BUỘC GIỮ NGUYÊN TÊN RIÊNG QUỐC TẾ / TIẾNG ANH CHUẨN cho nhân vật hiện đại, doanh nhân, công ty, thương hiệu, sản phẩm công nghệ — TUYỆT ĐỐI KHÔNG phiên âm Hán-Việt hay Việt hóa! Ví dụ: 黄仁勋/Jensen Huang -> "Jensen Huang" (KHÔNG dịch thành "Hoàng Nhân Huân"), 英伟达 -> "NVIDIA", 马斯克 -> "Elon Musk", 特朗普 -> "Donald Trump", 台积电 -> "TSMC", 谷歌 -> "Google", 微软 -> "Microsoft", 苹果(hãng) -> "Apple", 华为 -> "Huawei", 抖音 -> "Douyin", OpenAI, ChatGPT, AMD, Intel... Mọi tên gốc Latinh giữ nguyên chính tả chuẩn.';

  const pacingRule = dubbingMode
    ? `ĐỒNG BỘ NHỊP LỒNG TIẾNG (CỰC KỲ QUAN TRỌNG — mỗi dòng có thời lượng "d" giây và khung số âm tiết Tiếng Việt mục tiêu "w"):
  * Nếu câu dịch quá dài so với khung "w" (rất dễ gặp khi dịch từ tiếng Trung cô đọng): hãy viết lại súc tích hơn, cắt từ đệm rườm rà để NẰM GỌN TRONG KHUNG "w" — tránh việc giọng đọc bị tua nhanh (speed-up) nghe gấp gáp!
  * Nếu câu dịch quá ngắn so với khung "w" (ví dụ khung 3.5s cần 10-16 tiếng mà dịch cụt lủn chỉ 3-4 tiếng): hãy diễn đạt tròn câu đủ chủ-vị hoặc thêm sắc thái/từ nối tự nhiên đúng ngữ cảnh (nhưng KHÔNG bịa sai sự thật) để giọng đọc đầy đặn nhịp nhàng, không bị đọc xong quá sớm!`
    : `CÂN BẰNG ĐỘ DÀI THEO THỜI LƯỢNG ("d" giây, khung âm tiết gợi ý "w"):
  * Viết gọn gàng, súc tích vừa kịp nhịp nói (không dài lê thê vượt xa khung "w", cũng không quá cụt lủn nếu câu gốc kéo dài nhiều giây).`;

  return `NGUYÊN TẮC BIÊN DỊCH & VIỆT HÓA CHUYÊN SÂU:
1. VĂN PHONG "Ý SANG Ý" — TRIỆT TIÊU DỊCH WORD-BY-WORD:
  * Hiểu trọn ý rồi DIỄN ĐẠT LẠI HOÀN TOÀN theo lối nói tự nhiên của người Việt — tuyệt đối KHÔNG bám cấu trúc ngữ pháp của tiếng Trung/Anh/Nhật/Hàn.
  * Tránh lỗi "văn dịch máy": bỏ lối bị động cứng ("được ... bởi ..."), bỏ từ thừa kiểu "một cái...", "một cách...", "sự...", "việc..." không tự nhiên; chuyển thành ngữ/ẩn dụ sang cách nói mượt mà của người Việt.
  * Đọc liền mạch các câu kề nhau: nếu 1 câu gốc bị ngắt thành 2 dòng timestamp liên tiếp, hãy nối ý Tiếng Việt trôi chảy giữa 2 dòng thay vì dịch rời rạc.
  * Phong cách áp dụng: ${getToneInstruction(tone, customContext)}
2. TÊN RIÊNG (PHẢI TUÂN THỦ TUYỆT ĐỐI):
  * ${properNounRule}
3. ${pacingRule}`;
}

function extractJsonFromText(text) {
  if (!text) throw new Error('AI trả về nội dung rỗng.');
  let trimmed = String(text).trim();

  // Strip reasoning <think>...</think> blocks if model emits them (e.g., Qwen3)
  trimmed = trimmed.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    try {
      return JSON.parse(trimmed.slice(firstObj, lastObj + 1));
    } catch {
      // continue
    }
  }

  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    return JSON.parse(trimmed.slice(firstArr, lastArr + 1));
  }

  throw new Error('Không thể đọc định dạng JSON từ phản hồi của AI. Vui lòng thử lại.');
}

function formatApiError(provider, status, bodyText) {
  let detail = bodyText;
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed.error?.message || parsed.message || bodyText;
  } catch {
    // keep raw
  }
  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(detail)) {
    return `API Key của ${provider} không hợp lệ. Hãy kiểm tra lại trong phần Cài đặt.`;
  }
  if (status === 401 || status === 403) {
    return `Xác thực thất bại với ${provider} (${status}). Vui lòng kiểm tra lại API Key.`;
  }
  if (status === 429) {
    return `${provider} đang tạm giới hạn tốc độ / hết hạn mức miễn phí (429): ${detail}`;
  }
  return `Lỗi ${provider} API (${status}): ${detail}`;
}

function encodeImageBase64(filePath) {
  return fs.readFileSync(filePath).toString('base64');
}

function sanitizeDetectedBox(raw) {
  const defaultBox = { x: 0.06, y: 0.78, w: 0.88, h: 0.16 };
  if (!raw || typeof raw !== 'object') return defaultBox;

  let x = Number(raw.x);
  let y = Number(raw.y);
  let w = Number(raw.w);
  let h = Number(raw.h);

  if (Number.isNaN(x) && raw.xmin !== undefined) {
    const scale = Math.max(raw.xmax, raw.ymax) > 1.5 ? 1000 : 1;
    x = Number(raw.xmin) / scale;
    y = Number(raw.ymin) / scale;
    w = (Number(raw.xmax) - Number(raw.xmin)) / scale;
    h = (Number(raw.ymax) - Number(raw.ymin)) / scale;
  }

  if ([x, y, w, h].some((n) => !Number.isFinite(n))) return defaultBox;

  if (x > 1.5 || y > 1.5 || w > 1.5 || h > 1.5) {
    const div = Math.max(x, y, w, h) > 100 ? 1000 : 100;
    x /= div;
    y /= div;
    w /= div;
    h /= div;
  }

  const padX = 0.025;
  const padY = 0.018;
  x = Math.max(0.01, Math.min(0.9, x - padX));
  y = Math.max(0.02, Math.min(0.92, y - padY));
  w = Math.max(0.15, Math.min(0.98 - x, w + padX * 2));
  h = Math.max(0.06, Math.min(0.98 - y, h + padY * 2));

  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    w: Number(w.toFixed(4)),
    h: Number(h.toFixed(4))
  };
}

// ===========================
// 1. OLLAMA LOCAL LLM (OFFLINE)
// ===========================

async function checkOllamaStatus(ollamaUrl = 'http://127.0.0.1:11434') {
  const base = String(ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1600);
  try {
    const res = await fetch(`${base}/api/tags`, { signal: ctrl.signal });
    if (!res.ok) return { running: false, models: [] };
    const data = await res.json();
    const models = (data.models || []).map((m) => m.name).filter(Boolean);
    return { running: true, models };
  } catch {
    return { running: false, models: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function translateEntriesWithOllama({
  entries,
  tone,
  customContext,
  dubbingMode = false,
  targetLang = 'vi',
  config,
  onProgress,
  signal = null
}) {
  const lang = normalizeTargetLang(targetLang);
  const langLabel = lang === 'en' ? 'Tiếng Anh' : 'Tiếng Việt';
  const base = String(config.ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const status = await checkOllamaStatus(base);
  if (!status.running) {
    throw new Error('Không kết nối được Ollama trên máy (http://127.0.0.1:11434).');
  }

  const model =
    (status.models.includes(config.ollamaModel) ? config.ollamaModel : null) ||
    status.models.find((m) => /qwen|gemma|llama|mistral/i.test(m)) ||
    status.models[0];

  if (!model) {
    throw new Error('Ollama đang chạy nhưng chưa cài model nào (hãy chạy: ollama pull qwen2.5:7b).');
  }

  const batches = buildDynamicBatches(entries, 950, 32, lang);
  const translatedMap = new Map();
  let detectedLanguage = 'Ngoại ngữ';
  let contextSummary = '';
  let runningGlossary = '';

  for (let b = 0; b < batches.length; b++) {
    const chunk = batches[b].entries;
    const pct = 55 + Math.round((b / batches.length) * 40);
    if (onProgress) {
      onProgress({
        percent: pct,
        message: `Ollama Offline (${model}) đang dịch sang ${langLabel} đoạn ${b + 1}/${batches.length}...`
      });
    }

    const sysPrompt = buildCompactSystemPrompt({
      tone,
      customContext: [customContext, runningGlossary ? `Keep consistent: ${runningGlossary}` : '']
        .filter(Boolean)
        .join(' | '),
      dubbingMode,
      includeCtxHeader: b === 0,
      targetLang: lang
    });

    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        options: { temperature: 0.35 },
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: formatPipeInput(chunk, lang) }
        ]
      })
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Lỗi Ollama (${res.status}): ${text}`);
    }

    const data = JSON.parse(text);
    const { ctx, map } = parsePipeTranslations(data.message?.content || '');
    if (ctx && !contextSummary) {
      contextSummary = ctx;
      runningGlossary = ctx;
    }
    for (const [id, vi] of map.entries()) {
      translatedMap.set(id, vi);
    }
  }

  const merged = entries.map((e) => ({
    ...e,
    vietnamese: translatedMap.get(e.id) || e.vietnamese || e.original
  }));

  return {
    detectedLanguage,
    contextSummary: contextSummary || `Đã dịch ngữ cảnh hoàn toàn Offline bằng Ollama (${model}).`,
    entries: normalizeEntries(merged)
  };
}

// ===========================
// 2. GROQ API FREE (WHISPER + QWEN3.8 / GPT-OSS)
// ===========================

function checkAborted(signal) {
  if (signal?.aborted) {
    throw new Error('Đã hủy tác vụ theo yêu cầu.');
  }
}

function sleep(ms, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new Error('Đã hủy tác vụ theo yêu cầu.'));
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Đã hủy tác vụ theo yêu cầu.'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function parseResetDurationSeconds(headerVal) {
  if (!headerVal) return 0;
  const str = String(headerVal).trim();
  if (/^\d+(\.\d+)?$/.test(str)) return Math.ceil(parseFloat(str));
  let total = 0;
  const m = str.match(/(\d+(?:\.\d+)?)m/);
  const s = str.match(/(\d+(?:\.\d+)?)s/);
  if (m) total += parseFloat(m[1]) * 60;
  if (s) total += parseFloat(s[1]);
  return Math.ceil(total);
}

async function resolveFallbackGroqModel(apiKey, failedModel) {
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` }
    });
    if (!res.ok) return null;
    const data = await res.json();
    const ids = (data.data || []).map((m) => m.id).filter((id) => id && id !== failedModel);
    const preferred = ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
    for (const p of preferred) {
      if (ids.includes(p)) return p;
    }
    return ids.find((id) => !/whisper|guard|orpheus|tts|embed/i.test(id)) || null;
  } catch {
    return null;
  }
}

async function transcribeSingleChunkGroq(audioPath, apiKey, model = 'whisper-large-v3-turbo', onProgress = null) {
  const buffer = fs.readFileSync(audioPath);

  for (let attempt = 1; attempt <= 4; attempt++) {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: 'audio/mpeg' }), path.basename(audioPath));
    form.append('model', model || 'whisper-large-v3-turbo');
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form
    });

    const text = await res.text();
    if (res.status === 429 && attempt < 4) {
      const waitSec = Math.max(5, Math.min(60, parseResetDurationSeconds(res.headers.get('retry-after')) || 12));
      if (onProgress) {
        onProgress({
          percent: 36,
          message: `Groq Whisper tạm chờ ${waitSec}s để reset giới hạn miễn phí...`
        });
      }
      await sleep(waitSec * 1000);
      continue;
    }

    if (!res.ok) {
      throw new Error(formatApiError('Groq Whisper', res.status, text));
    }

    const data = JSON.parse(text);
    let segments = (data.segments || []).map((seg, i) => ({
      id: i + 1,
      start: Number(seg.start) || 0,
      end: Number(seg.end) || 0,
      original: String(seg.text || '').trim(),
      vietnamese: '',
      speaker: ''
    }));
    // Fallback if Whisper returns full text without segment array (very short clips)
    if (segments.length === 0 && String(data.text || '').trim()) {
      segments = [
        {
          id: 1,
          start: 0,
          end: Number(data.duration) || 3,
          original: String(data.text).trim(),
          vietnamese: '',
          speaker: ''
        }
      ];
    }

    return {
      language: data.language || 'Ngoại ngữ',
      entries: normalizeEntries(segments)
    };
  }
  throw new Error('Groq Whisper vượt quá số lần thử lại do giới hạn tốc độ.');
}

async function transcribeAudioGroq(audioChunks, apiKey, model = 'whisper-large-v3-turbo', onProgress = null) {
  if (!apiKey) {
    throw new Error('Chưa nhập Groq API Key (Miễn phí không cần thẻ tại console.groq.com/keys).');
  }

  // Accept either single string path or array of { path, offsetSec }
  const chunks = Array.isArray(audioChunks)
    ? audioChunks
    : [{ path: audioChunks, offsetSec: 0 }];

  const allEntries = [];
  let language = 'Ngoại ngữ';

  for (let idx = 0; idx < chunks.length; idx++) {
    const ch = chunks[idx];
    if (onProgress && chunks.length > 1) {
      onProgress({
        percent: 30 + Math.round((idx / chunks.length) * 20),
        message: `Groq Whisper đang nghe lời thoại phần ${idx + 1}/${chunks.length}...`
      });
    }
    const part = await transcribeSingleChunkGroq(ch.path, apiKey, model, onProgress);
    if (idx === 0 && part.language) language = part.language;
    for (const e of part.entries) {
      allEntries.push({
        ...e,
        start: Number((e.start + (ch.offsetSec || 0)).toFixed(3)),
        end: Number((e.end + (ch.offsetSec || 0)).toFixed(3))
      });
    }
  }

  return {
    language,
    entries: normalizeEntries(allEntries)
  };
}

async function translateEntriesWithGroq({
  entries,
  tone,
  customContext,
  dubbingMode = false,
  targetLang = 'vi',
  config,
  onProgress,
  signal = null
}) {
  if (!config.groqApiKey) {
    throw new Error('Chưa nhập Groq API Key. Hãy mở Cài đặt AI để dán key miễn phí từ console.groq.com.');
  }

  const lang = normalizeTargetLang(targetLang);
  const langLabel = lang === 'en' ? 'Tiếng Anh' : 'Tiếng Việt';
  const primaryModel = config.groqModel || 'qwen/qwen3.8-27b';
  // Pool of active free-tier Groq models with independent per-model TPM/OTPM buckets!
  const modelPool = [
    primaryModel,
    ...['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'].filter((m) => m !== primaryModel)
  ];
  const disabledModels = new Set();
  const modelCooldownUntil = new Map(); // model -> timestamp ms
  const qwenOutHistory = []; // rolling 60s output token tracker for qwen 1,000 OTPM limit

  // Dynamic OTPM-safe batching
  const queue = buildDynamicBatches(entries, 420, 18, lang);
  const totalLines = Math.max(1, entries.length);
  const translatedMap = new Map();
  let contextSummary = '';
  let runningGlossary = '';
  let processedLines = 0;

  function pickAvailableModel(estOutTokens) {
    const now = Date.now();
    while (qwenOutHistory.length && now - qwenOutHistory[0].ts > 61000) qwenOutHistory.shift();
    const qwenUsed = qwenOutHistory.reduce((s, x) => s + x.tokens, 0);

    for (const m of modelPool) {
      if (disabledModels.has(m)) continue;
      const cd = modelCooldownUntil.get(m) || 0;
      if (cd > now) continue;
      if (/qwen/i.test(m) && qwenOutHistory.length > 0 && qwenUsed + estOutTokens > 900) {
        continue; // Qwen OTPM bucket is full -> borrow another free model bucket instead of stalling 45s!
      }
      return { model: m, waitSec: 0 };
    }

    // All models are temporarily cooling down -> pick the one that recovers earliest
    let bestModel = primaryModel;
    let minWaitMs = 60000;
    for (const m of modelPool) {
      if (disabledModels.has(m)) continue;
      let readyAt = modelCooldownUntil.get(m) || 0;
      if (/qwen/i.test(m) && qwenOutHistory.length > 0 && qwenUsed + estOutTokens > 900) {
        readyAt = Math.max(readyAt, qwenOutHistory[0].ts + 61000);
      }
      const w = Math.max(0, readyAt - now);
      if (w < minWaitMs) {
        minWaitMs = w;
        bestModel = m;
      }
    }
    return { model: bestModel, waitSec: Math.max(3, Math.min(62, Math.ceil(minWaitMs / 1000))) };
  }

  let batchIdx = 0;
  while (batchIdx < queue.length) {
    checkAborted(signal);
    const batch = queue[batchIdx];
    const chunk = batch.entries;
    const pct = 52 + Math.round((processedLines / totalLines) * 44);

    let { model: activeModel, waitSec } = pickAvailableModel(batch.estOutTokens);
    if (waitSec > 0) {
      for (let s = waitSec; s > 0; s--) {
        checkAborted(signal);
        if (onProgress) {
          onProgress({
            percent: pct,
            message: `Groq Free tạm nghỉ ${s}s để hồi hạn mức token (đoạn ${batchIdx + 1}/${queue.length})...`
          });
        }
        await sleep(1000, signal);
      }
      ({ model: activeModel } = pickAvailableModel(batch.estOutTokens));
    }

    const shortName = activeModel.split('/').pop();
    if (onProgress) {
      onProgress({
        percent: pct,
        message: `Groq AI (${shortName}) đang dịch ${langLabel} đoạn ${batchIdx + 1}/${queue.length}...`
      });
    }

    const sysPrompt = buildCompactSystemPrompt({
      tone,
      customContext: [customContext, runningGlossary ? `Glossary: ${runningGlossary}` : '']
        .filter(Boolean)
        .join(' | '),
      dubbingMode,
      includeCtxHeader: batchIdx === 0 && !contextSummary,
      targetLang: lang
    });

    function buildBodyForModel(modelId) {
      const isQwen = /qwen/i.test(modelId);
      const isGptOss = /gpt-oss/i.test(modelId);
      // CRITICAL: gpt-oss spends ~200-450 hidden reasoning tokens before content!
      // Give gpt-oss generous headroom so content is NEVER truncated to empty string,
      // while keeping qwen strictly under its 1,000 OTPM Free Tier ceiling.
      const maxTok = isGptOss
        ? Math.min(2600, Math.max(950, Math.round(batch.estOutTokens * 2.1) + 520))
        : Math.min(820, Math.max(260, Math.round(batch.estOutTokens * 1.35) + (batchIdx === 0 ? 70 : 30)));

      const b = {
        model: modelId,
        temperature: 0.35,
        max_tokens: maxTok,
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: formatPipeInput(chunk, lang) }
        ]
      };
      if (isQwen) {
        b.reasoning_effort = 'none';
      } else if (isGptOss) {
        b.reasoning_effort = 'low';
      }
      return b;
    }

    let bodyObj = buildBodyForModel(activeModel);
    let batchDone = false;
    let splitHappened = false;

    for (let attempt = 1; attempt <= 7; attempt++) {
      checkAborted(signal);
      let res;
      try {
        res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.groqApiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(bodyObj),
          signal
        });
      } catch (fetchErr) {
        if (signal?.aborted) throw new Error('Đã hủy tác vụ theo yêu cầu.');
        if (attempt < 5) {
          await sleep(1500 * attempt, signal);
          continue;
        }
        throw fetchErr;
      }

      const text = await res.text();

      // Auto-fallback if a model was deprecated/removed on Groq
      if (res.status === 404) {
        disabledModels.add(activeModel);
        const fallback = await resolveFallbackGroqModel(config.groqApiKey, activeModel);
        if (fallback && !disabledModels.has(fallback)) {
          if (!modelPool.includes(fallback)) modelPool.push(fallback);
          activeModel = fallback;
          bodyObj = buildBodyForModel(activeModel);
          continue;
        }
      }

      // If Groq complains "Request too large" / OTPM exceeded, split this batch in half!
      if ((res.status === 413 || (res.status === 429 && /Request too large|expected output tokens exceed/i.test(text))) && chunk.length > 4) {
        const mid = Math.ceil(chunk.length / 2);
        const left = chunk.slice(0, mid);
        const right = chunk.slice(mid);
        const estL = left.reduce((s, e) => s + estimateLineOutputTokens(e, lang), 0);
        const estR = right.reduce((s, e) => s + estimateLineOutputTokens(e, lang), 0);
        queue.splice(batchIdx, 1, { entries: left, estOutTokens: estL }, { entries: right, estOutTokens: estR });
        splitHappened = true;
        break;
      }

      // Smart multi-model rotation & cooldown on 429 TPM/OTPM rate limit
      if (res.status === 429 && attempt < 7) {
        let cdSec =
          parseResetDurationSeconds(res.headers.get('retry-after')) ||
          parseResetDurationSeconds(res.headers.get('x-ratelimit-reset-tokens')) ||
          15;
        const msgMatch = text.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
        if (msgMatch) cdSec = Math.ceil(parseFloat(msgMatch[1])) + 2;
        cdSec = Math.max(5, Math.min(65, cdSec));
        modelCooldownUntil.set(activeModel, Date.now() + cdSec * 1000);

        // Immediately try another free-tier Groq model whose bucket is fresh!
        const nextPick = pickAvailableModel(batch.estOutTokens);
        if (nextPick.waitSec === 0 && nextPick.model !== activeModel) {
          activeModel = nextPick.model;
          bodyObj = buildBodyForModel(activeModel);
          if (onProgress) {
            onProgress({
              percent: pct,
              message: `Tự động luân chuyển sang ${activeModel.split('/').pop()} để không phải chờ cooldown (đoạn ${batchIdx + 1}/${queue.length})...`
            });
          }
          continue;
        }

        const waitHere = Math.min(cdSec, nextPick.waitSec || cdSec);
        for (let s = waitHere; s > 0; s--) {
          checkAborted(signal);
          if (onProgress) {
            onProgress({
              percent: pct,
              message: `Groq Free tạm nghỉ ${s}s để reset hạn mức token/phút (đoạn ${batchIdx + 1}/${queue.length})...`
            });
          }
          await sleep(1000, signal);
        }
        activeModel = pickAvailableModel(batch.estOutTokens).model;
        bodyObj = buildBodyForModel(activeModel);
        continue;
      }

      if (!res.ok) {
        throw new Error(formatApiError('Groq', res.status, text));
      }

      const data = JSON.parse(text);
      const compTok = Number(data.usage?.completion_tokens) || batch.estOutTokens;
      if (/qwen/i.test(activeModel)) {
        qwenOutHistory.push({ ts: Date.now(), tokens: compTok });
      }

      const remTok = parseInt(res.headers.get('x-ratelimit-remaining-tokens') || '', 10);
      if (Number.isFinite(remTok) && remTok < 1300) {
        const resetSec = Math.max(4, Math.min(45, parseResetDurationSeconds(res.headers.get('x-ratelimit-reset-tokens')) || 12));
        modelCooldownUntil.set(activeModel, Date.now() + resetSec * 1000);
      }

      const content = data.choices?.[0]?.message?.content || '';
      const { ctx, map } = parsePipeTranslations(content);

      // If model ran out of tokens or produced empty/partial lines, retry with more headroom or split!
      if (map.size === 0 && attempt < 5) {
        bodyObj.max_tokens = Math.min(3000, Math.round((bodyObj.max_tokens || 800) * 1.4));
        await sleep(700, signal);
        continue;
      }

      if (ctx && !contextSummary) {
        contextSummary = ctx;
        runningGlossary = ctx;
      }
      for (const [id, tr] of map.entries()) {
        translatedMap.set(id, tr);
      }

      // Missing-line safety net: if >15% of lines in this batch were skipped, enqueue only missing lines once!
      const missing = chunk.filter((e) => !translatedMap.has(e.id));
      if (missing.length > 0 && !batch._isRetry && (missing.length >= 2 || missing.length / chunk.length > 0.15)) {
        const estMiss = missing.reduce((s, e) => s + estimateLineOutputTokens(e, lang), 0);
        queue.splice(batchIdx + 1, 0, { entries: missing, estOutTokens: estMiss, _isRetry: true });
      }

      batchDone = true;
      break;
    }

    if (splitHappened) {
      continue;
    }

    if (!batchDone) {
      throw new Error('Groq API tạm thời quá giới hạn tốc độ ở đoạn ' + (batchIdx + 1) + '. Hãy thử lại sau 1 phút.');
    }

    if (!batch._isRetry) processedLines += chunk.length;
    batchIdx++;
  }

  const merged = entries.map((e) => ({
    ...e,
    vietnamese: translatedMap.get(e.id) || e.vietnamese || e.original
  }));

  return {
    detectedLanguage: 'Ngoại ngữ',
    contextSummary: contextSummary || `Đã dịch ${langLabel} tối ưu tốc độ & token bằng Groq Free.`,
    entries: normalizeEntries(merged)
  };
}

// ===========================
// 3. GEMINI API IMPLEMENTATION (3.8 / 3.x AUTO-FAILOVER — ZERO 4.x)
// ===========================

const GEMINI_3X_FALLBACK_CHAIN = [
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest'
];

// Remember transiently overloaded/503 models for 90s so subsequent batches jump straight to healthy 3.x models!
const geminiCooldownUntil = new Map();

function createTimedSignal(parentSignal, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('REQUEST_TIMEOUT')), timeoutMs);
  const onParentAbort = () => ctrl.abort(parentSignal?.reason || new Error('USER_ABORT'));
  if (parentSignal) {
    if (parentSignal.aborted) {
      clearTimeout(timer);
      ctrl.abort(parentSignal.reason || new Error('USER_ABORT'));
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    }
  };
}

async function geminiGenerateContent({
  apiKey,
  model,
  contents,
  systemInstruction,
  responseMimeType = 'application/json',
  isVideoPayload = false,
  onProgress = null,
  signal = null
}) {
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Hãy mở Cài đặt AI để dán API Key hoặc chuyển sang chế độ Offline / Groq Free.');
  }

  // Never use Gemini 4.x or retired 1.x/2.x; always start from user's chosen 3.8/3.x model
  let primary = String(model || 'gemini-3.8-flash').trim();
  if (!primary || /^gemini-(1|2|4)/i.test(primary)) {
    primary = 'gemini-3.8-flash';
  }
  const baseOrder = [primary, ...GEMINI_3X_FALLBACK_CHAIN.filter((m) => m !== primary)];

  // Put currently-healthy 3.x models ahead of recently-503'd models (keeping user preference first when healthy)
  const now = Date.now();
  const healthy = baseOrder.filter((m) => (geminiCooldownUntil.get(m) || 0) <= now);
  const cooling = baseOrder.filter((m) => (geminiCooldownUntil.get(m) || 0) > now);
  const pass1Order = [...healthy, ...cooling];
  const pass2Order = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite-preview',
    'gemini-3-flash-preview',
    'gemini-flash-lite-latest',
    'gemini-3.1-flash-lite',
    primary
  ].filter((m, idx, arr) => arr.indexOf(m) === idx);

  const attemptTimeoutMs = isVideoPayload ? 45000 : 12000;
  let lastErr = null;
  let sawTransientError = false;

  const trySequence = async (seq, passLabel) => {
    for (let idx = 0; idx < seq.length; idx++) {
      checkAborted(signal);
      const activeModel = seq[idx];
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      let useThinkingConfig = /gemini-3(\.(5|6|7|8))?-flash(?!-lite)/i.test(activeModel);

      for (let cfgTry = 0; cfgTry < 2; cfgTry++) {
        checkAborted(signal);
        const generationConfig = {
          temperature: 0.35,
          responseMimeType
        };
        if (useThinkingConfig) {
          generationConfig.thinkingConfig = { thinkingLevel: 'low' };
        }

        const body = { contents, generationConfig };
        if (systemInstruction) {
          body.systemInstruction = { parts: [{ text: systemInstruction }] };
        }

        const timed = createTimedSignal(signal, attemptTimeoutMs);
        let res;
        let text = '';
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: timed.signal
          });
          text = await res.text();
        } catch (fetchErr) {
          timed.cleanup();
          checkAborted(signal);
          sawTransientError = true;
          geminiCooldownUntil.set(activeModel, Date.now() + 90_000);
          lastErr = new Error(`Gemini (${activeModel}) phản hồi quá chậm hoặc mất kết nối (${fetchErr.message}).`);
          if (onProgress && idx < seq.length - 1) {
            onProgress({
              percent: 56,
              message: `${activeModel} phản hồi chậm — tự chuyển sang ${seq[idx + 1]} (${passLabel})...`
            });
          }
          break;
        } finally {
          timed.cleanup();
        }

        if (!res.ok) {
          // If a model rejects thinkingConfig with 400, strip it and retry this same model immediately!
          if (res.status === 400 && useThinkingConfig && /thinking/i.test(text)) {
            useThinkingConfig = false;
            continue;
          }

          lastErr = new Error(formatApiError(`Gemini (${activeModel})`, res.status, text));

          // Invalid API key / auth failure -> abort immediately, no point rotating models
          if (res.status === 401 || res.status === 403 || (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(text))) {
            throw lastErr;
          }

          // Model retired/not found (404) or transient overload (503 / 429 / 500 / 504) -> rotate immediately!
          if ([404, 429, 500, 502, 503, 504].includes(res.status)) {
            if (res.status !== 404) {
              sawTransientError = true;
              geminiCooldownUntil.set(activeModel, Date.now() + (res.status === 429 ? 120_000 : 90_000));
            } else {
              geminiCooldownUntil.set(activeModel, Date.now() + 600_000);
            }
            if (onProgress && idx < seq.length - 1) {
              onProgress({
                percent: 58,
                message: `${activeModel} đang bận (${res.status}) — tự động chuyển sang ${seq[idx + 1]}...`
              });
            }
            break;
          }

          throw lastErr;
        }

        const data = JSON.parse(text);
        const candidate = data.candidates?.[0];
        const outputText = (candidate?.content?.parts || [])
          .filter((p) => !p.thought)
          .map((p) => p.text || '')
          .join('\n')
          .trim();

        if (!outputText) {
          const reason = candidate?.finishReason || data.promptFeedback?.blockReason || 'UNKNOWN';
          sawTransientError = true;
          lastErr = new Error(`Gemini (${activeModel}) trả về rỗng (lý do: ${reason}).`);
          break;
        }

        // Mark this model healthy!
        geminiCooldownUntil.delete(activeModel);
        return { text: outputText, usedModel: activeModel };
      }
    }
    return null;
  };

  const r1 = await trySequence(pass1Order, 'vòng 1');
  if (r1) return r1.text;

  // Pass 2 after brief cooldown if transient 503/429 spike hit all models simultaneously
  if (sawTransientError) {
    for (let s = 4; s > 0; s--) {
      checkAborted(signal);
      if (onProgress) {
        onProgress({
          percent: 59,
          message: `Các model Gemini 3.x đang cao tải đồng loạt — thử lại lượt 2 sau ${s}s...`
        });
      }
      await sleep(1000, signal);
    }
    const r2 = await trySequence(pass2Order, 'vòng 2');
    if (r2) return r2.text;
  }

  throw lastErr || new Error('Tất cả model Gemini 3.8 / 3.x đang tạm cao tải (503). Vui lòng thử lại sau giây lát.');
}

async function uploadFileToGemini(filePath, mimeType, apiKey, onProgress) {
  const stats = fs.statSync(filePath);
  const displayName = path.basename(filePath);

  if (onProgress) onProgress({ percent: 15, message: 'Đang tải video lên Gemini AI để phân tích...' });

  const initRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(stats.size),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ file: { display_name: displayName } })
    }
  );

  if (!initRes.ok) {
    throw new Error(formatApiError('Gemini Files', initRes.status, await initRes.text()));
  }

  const uploadUrl = initRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Không nhận được upload URL từ Gemini Files API.');
  }

  const fileBuffer = fs.readFileSync(filePath);
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(stats.size),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize'
    },
    body: fileBuffer
  });

  const uploadText = await uploadRes.text();
  if (!uploadRes.ok) {
    throw new Error(formatApiError('Gemini Files Upload', uploadRes.status, uploadText));
  }

  const uploaded = JSON.parse(uploadText).file;
  if (!uploaded?.name) {
    throw new Error('Phản hồi từ Gemini Files API không chứa thông tin file.');
  }

  let state = uploaded.state;
  let fileInfo = uploaded;
  let attempts = 0;
  while (state === 'PROCESSING' && attempts < 60) {
    if (onProgress) {
      onProgress({
        percent: Math.min(45, 25 + attempts),
        message: 'Gemini đang xử lý hình ảnh & âm thanh của video...'
      });
    }
    await new Promise((r) => setTimeout(r, 2000));
    const pollRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${uploaded.name}?key=${encodeURIComponent(apiKey)}`
    );
    if (!pollRes.ok) {
      throw new Error(formatApiError('Gemini Files Poll', pollRes.status, await pollRes.text()));
    }
    fileInfo = await pollRes.json();
    state = fileInfo.state;
    attempts++;
  }

  if (state !== 'ACTIVE') {
    throw new Error(`Gemini xử lý video thất bại (trạng thái: ${state}).`);
  }

  return fileInfo;
}

async function deleteGeminiFile(fileName, apiKey) {
  if (!fileName || !apiKey) return;
  try {
    await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`,
      { method: 'DELETE' }
    );
  } catch {
    // ignore cleanup failure
  }
}

async function detectHardsubGemini(framePaths, config) {
  const parts = framePaths.map((f) => ({
    inline_data: {
      mime_type: 'image/jpeg',
      data: encodeImageBase64(f.path)
    }
  }));

  parts.push({
    text: `Bạn là chuyên gia thị giác máy tính phân tích phụ đề in cứng (hardsub) trên video.
Hãy xem các khung hình trích từ cùng một video ở trên và xác định:
1. Video có phụ đề in cứng (hardsub) hiển thị ở phần dưới (hoặc gần cuối khung hình) hay không?
   - KHÔNG nhầm logo kênh ở góc, watermark nhỏ hay tiêu đề cố định trên đầu video là phụ đề.
2. Nếu hasHardsub = true, ước lượng vùng bao (bounding box) chứa toàn bộ phụ đề theo tọa độ chuẩn hóa 0.0 -> 1.0: x, y, w, h.
Trả về đúng JSON:
{
  "hasHardsub": true/false,
  "language": "Tên ngôn ngữ gốc bằng tiếng Việt",
  "confidence": 0.0-1.0,
  "box": { "x": 0.08, "y": 0.78, "w": 0.84, "h": 0.14 },
  "hasBackgroundBar": true/false,
  "sampleText": "Một câu chữ mẫu nhìn thấy trên sub",
  "reason": "Giải thích ngắn gọn bằng tiếng Việt"
}`
  });

  const text = await geminiGenerateContent({
    apiKey: config.geminiApiKey,
    model: config.geminiModel || 'gemini-3.8-flash',
    contents: [{ role: 'user', parts }]
  });

  const parsed = extractJsonFromText(text);
  return {
    hasHardsub: Boolean(parsed.hasHardsub),
    language: parsed.language || 'Không rõ',
    confidence: Number(parsed.confidence) || 0,
    box: sanitizeDetectedBox(parsed.box),
    hasBackgroundBar: Boolean(parsed.hasBackgroundBar),
    sampleText: parsed.sampleText || '',
    reason: parsed.reason || ''
  };
}

async function analyzeVideoWithGemini({
  videoProxyPath,
  duration,
  hasHardsub,
  hardsubInfo,
  tone,
  customContext,
  dubbingMode = false,
  targetLang = 'vi',
  config,
  onProgress,
  signal = null
}) {
  const lang = normalizeTargetLang(targetLang);
  const langNameVi = lang === 'en' ? 'Tiếng Anh' : 'Tiếng Việt';
  let uploadedFile = null;
  try {
    uploadedFile = await uploadFileToGemini(
      videoProxyPath,
      'video/mp4',
      config.geminiApiKey,
      onProgress
    );

    if (onProgress) {
      onProgress({
        percent: 58,
        message: hasHardsub
          ? `Gemini đang đọc sub gốc, phân tích ngữ cảnh & dịch sang ${langNameVi}...`
          : `Gemini đang nghe thoại nhân vật, phân tích ngữ cảnh & viết sub ${langNameVi}...`
      });
    }

    const modeInstructions = hasHardsub
      ? `CHẾ ĐỘ: VIDEO CÓ HARDSUB Ở DƯỚI (${hardsubInfo?.language || 'ngoại ngữ'}).
- Hãy đọc CHÍNH XÁC từng câu phụ đề xuất hiện trên màn hình (kết hợp nghe giọng nói để không sót chữ nào và căn mốc thời gian start/end thật khớp với lúc phụ đề xuất hiện và biến mất trên màn hình).
- Nếu có đoạn nhân vật nói mà sub bị thiếu hoặc video chỉ có chữ hardsub trên nền nhạc, vẫn ghi đầy đủ.`
      : `CHẾ ĐỘ: VIDEO KHÔNG CÓ SUB GỐC.
- Hãy lắng nghe thật kỹ toàn bộ lời thoại của các nhân vật trong âm thanh video.
- Ghi lại nguyên văn (original) và dịch sang ${langNameVi} (đặt vào trường "vietnamese") với mốc thời gian start/end khớp chặt từng câu thoại (mỗi dòng sub khoảng 1-5 giây, ngắn gọn dễ đọc).`;

    const prompt = `${modeInstructions}

${buildLocalizationRules({ tone, customContext, dubbingMode, targetLang: lang })}
- Tổng thời lượng video là ${duration.toFixed(1)} giây — không tạo mốc thời gian vượt quá ${duration.toFixed(1)} giây.

Trả về DUY NHẤT JSON hợp lệ:
{
  "detectedLanguage": "Ngôn ngữ gốc của video (bằng tiếng Việt)",
  "contextSummary": "Tóm tắt ngắn 1-2 câu về bối cảnh video và tên riêng giữ nguyên.",
  "subtitles": [
    {
      "start": 0.5,
      "end": 3.2,
      "speaker": "Nhân vật A (tùy chọn)",
      "original": "Nguyên văn câu gốc",
      "vietnamese": "Lời thoại ${langNameVi} tự nhiên đúng ngữ cảnh & khớp nhịp"
    }
  ]
}`;

    const raw = await geminiGenerateContent({
      apiKey: config.geminiApiKey,
      model: config.geminiModel || 'gemini-3.8-flash',
      isVideoPayload: true,
      onProgress,
      signal,
      contents: [
        {
          role: 'user',
          parts: [
            {
              file_data: {
                mime_type: uploadedFile.mimeType || 'video/mp4',
                file_uri: uploadedFile.uri
              }
            },
            { text: prompt }
          ]
        }
      ]
    });

    if (onProgress) onProgress({ percent: 90, message: 'Đang chuẩn hóa mốc thời gian phụ đề...' });

    const parsed = extractJsonFromText(raw);
    const list = Array.isArray(parsed) ? parsed : parsed.subtitles || [];
    return {
      detectedLanguage: parsed.detectedLanguage || hardsubInfo?.language || 'Ngoại ngữ',
      contextSummary: parsed.contextSummary || '',
      entries: normalizeEntries(list, duration)
    };
  } finally {
    if (uploadedFile?.name) {
      await deleteGeminiFile(uploadedFile.name, config.geminiApiKey);
    }
  }
}

async function translateEntriesWithGemini({
  entries,
  framePaths = [],
  tone,
  customContext,
  dubbingMode = false,
  targetLang = 'vi',
  config,
  onProgress,
  signal = null
}) {
  const lang = normalizeTargetLang(targetLang);
  const langLabel = lang === 'en' ? 'Tiếng Anh' : 'Tiếng Việt';
  const batches = buildDynamicBatches(entries, 2400, 85, lang);
  const translatedMap = new Map();
  let detectedLanguage = 'Ngoại ngữ';
  let contextSummary = '';
  let runningGlossary = '';

  const visualParts = (framePaths || []).slice(0, 3).map((f) => ({
    inline_data: {
      mime_type: 'image/jpeg',
      data: encodeImageBase64(f.path)
    }
  }));

  for (let b = 0; b < batches.length; b++) {
    const chunk = batches[b].entries;
    const pct = 50 + Math.round((b / batches.length) * 42);
    if (onProgress) {
      onProgress({
        percent: pct,
        message: `Gemini đang dịch ${langLabel} tối ưu token đoạn ${b + 1}/${batches.length}...`
      });
    }

    const sysPrompt = buildCompactSystemPrompt({
      tone,
      customContext: [customContext, runningGlossary ? `Glossary: ${runningGlossary}` : '']
        .filter(Boolean)
        .join(' | '),
      dubbingMode,
      includeCtxHeader: b === 0,
      targetLang: lang
    });

    const parts =
      b === 0 && visualParts.length > 0
        ? [...visualParts, { text: formatPipeInput(chunk, lang) }]
        : [{ text: formatPipeInput(chunk, lang) }];

    const raw = await geminiGenerateContent({
      apiKey: config.geminiApiKey,
      model: config.geminiModel || 'gemini-3.8-flash',
      systemInstruction: sysPrompt,
      responseMimeType: 'text/plain',
      onProgress,
      signal,
      contents: [{ role: 'user', parts }]
    });

    const { ctx, map } = parsePipeTranslations(raw);
    if (ctx && !contextSummary) {
      contextSummary = ctx;
      runningGlossary = ctx;
    }
    for (const [id, vi] of map.entries()) {
      translatedMap.set(id, vi);
    }
  }

  const merged = entries.map((e) => ({
    ...e,
    vietnamese: translatedMap.get(e.id) || e.vietnamese || e.original
  }));

  return {
    detectedLanguage,
    contextSummary,
    entries: normalizeEntries(merged)
  };
}

module.exports = {
  TONE_PROMPTS,
  checkOllamaStatus,
  translateEntriesWithOllama,
  transcribeAudioGroq,
  translateEntriesWithGroq,
  detectHardsubGemini,
  analyzeVideoWithGemini,
  translateEntriesWithGemini
};
