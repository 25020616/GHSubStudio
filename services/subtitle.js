function parseTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, value);
  }
  if (!value) return 0;
  const str = String(value).trim().replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(str)) {
    return Math.max(0, parseFloat(str));
  }
  const parts = str.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  if (parts.length === 2) {
    return Math.max(0, parts[0] * 60 + parts[1]);
  }
  return Math.max(0, parts[0] || 0);
}

function formatSrtTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const totalMs = Math.round(s * 1000);
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return (
    String(hrs).padStart(2, '0') +
    ':' +
    String(mins).padStart(2, '0') +
    ':' +
    String(secs).padStart(2, '0') +
    ',' +
    String(ms).padStart(3, '0')
  );
}

function formatAssTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const totalCs = Math.round(s * 100);
  const hrs = Math.floor(totalCs / 360000);
  const mins = Math.floor((totalCs % 360000) / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return (
    String(hrs) +
    ':' +
    String(mins).padStart(2, '0') +
    ':' +
    String(secs).padStart(2, '0') +
    '.' +
    String(cs).padStart(2, '0')
  );
}

function formatDisplayTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
}

function parseSrt(srtText) {
  const normalized = String(srtText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const entries = [];
  let idx = 1;

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    let timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const match = lines[timeLineIdx].match(
      /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/
    );
    if (!match) continue;

    const start = parseTimestamp(match[1]);
    const end = parseTimestamp(match[2]);
    const text = lines
      .slice(timeLineIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\{[^}]+\}/g, '')
      .trim();

    if (!text) continue;
    entries.push({
      id: idx++,
      start,
      end: Math.max(end, start + 0.4),
      original: text,
      vietnamese: '',
      speaker: ''
    });
  }

  return normalizeEntries(entries);
}

function normalizeEntries(rawEntries, maxDuration = null) {
  const cleaned = (rawEntries || [])
    .map((item, i) => {
      const start = parseTimestamp(item.start);
      let end = parseTimestamp(item.end);
      if (end <= start + 0.2) end = start + 1.5;
      if (maxDuration && Number.isFinite(maxDuration)) {
        end = Math.min(end, maxDuration);
      }
      return {
        id: i + 1,
        start: Number(start.toFixed(3)),
        end: Number(Math.max(end, start + 0.25).toFixed(3)),
        original: String(item.original || '').trim(),
        vietnamese: String(item.vietnamese || '').trim(),
        speaker: String(item.speaker || '').trim()
      };
    })
    .filter((e) => e.original || e.vietnamese)
    .sort((a, b) => a.start - b.start);

  // Prevent overlapping timestamps for cleaner subtitle display
  for (let i = 0; i < cleaned.length; i++) {
    cleaned[i].id = i + 1;
    if (i < cleaned.length - 1 && cleaned[i].end > cleaned[i + 1].start - 0.04) {
      cleaned[i].end = Number(
        Math.max(cleaned[i].start + 0.25, cleaned[i + 1].start - 0.04).toFixed(3)
      );
    }
  }
  return cleaned;
}

function mergeShortSegments(entries) {
  const list = normalizeEntries(entries);
  if (list.length <= 1) return list;

  const merged = [];
  let cur = { ...list[0] };

  for (let i = 1; i < list.length; i++) {
    const nxt = list[i];
    const gap = nxt.start - cur.end;
    const curDur = cur.end - cur.start;
    const combinedDur = nxt.end - cur.start;
    const curText = String(cur.original || '').trim();
    const nxtText = String(nxt.original || '').trim();
    const endsSentence = /[.!?。！？…]["”’」』)]?$/.test(curText);

    // Join CJK without space, Latin with space
    const isCjk = /[\u3040-\u9fff\uac00-\ud7af]/.test(curText.slice(-1)) && /[\u3040-\u9fff\uac00-\ud7af]/.test(nxtText.slice(0, 1));
    const sep = isCjk ? '' : ' ';
    const combinedText = `${curText}${sep}${nxtText}`;

    const shouldMerge =
      gap <= 0.32 &&
      combinedDur <= 5.4 &&
      combinedText.length <= (isCjk ? 42 : 115) &&
      (!endsSentence || curDur < 1.35 || curText.length < (isCjk ? 8 : 20));

    if (shouldMerge) {
      cur.end = nxt.end;
      cur.original = combinedText;
    } else {
      merged.push(cur);
      cur = { ...nxt };
    }
  }
  merged.push(cur);

  return merged.map((e, idx) => ({ ...e, id: idx + 1 }));
}

function generateSrt(entries, field = 'vietnamese') {
  return (entries || [])
    .map((e, idx) => {
      const text = (e[field] || e.vietnamese || e.original || '').trim();
      if (!text) return null;
      return `${idx + 1}\n${formatSrtTime(e.start)} --> ${formatSrtTime(e.end)}\n${text}`;
    })
    .filter(Boolean)
    .join('\n\n') + '\n';
}

function hexToAssColor(hex, opacity = 1) {
  const clean = String(hex || '#FFFFFF').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, 'F').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  // ASS alpha: 00 = fully opaque, FF = fully transparent
  const alphaByte = Math.round((1 - Math.max(0, Math.min(1, opacity))) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${alphaByte}${b}${g}${r}`;
}

function wrapSubtitleText(text, maxCharsPerLine = 42) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxCharsPerLine) return clean;

  const words = clean.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + ' ' + word).length <= maxCharsPerLine) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  // Rebalance 2 lines so the bottom line doesn't end up with 1 lonely word
  if (lines.length === 2) {
    const mid = Math.ceil(words.length / 2);
    const l1 = words.slice(0, mid).join(' ');
    const l2 = words.slice(mid).join(' ');
    if (l1.length <= maxCharsPerLine + 6 && l2.length <= maxCharsPerLine + 6) {
      return `${l1}\\N${l2}`;
    }
  }

  return lines.join('\\N');
}

function escapeAssText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N');
}

function generateAss(entries, videoWidth, videoHeight, style = {}) {
  // Normalize PlayResY to 720 so font sizes & margins behave identically across 480p, 720p, 1080p, 4K, vertical 9:16
  const aspect = (videoWidth || 1280) / (videoHeight || 720);
  const playResY = 720;
  const playResX = Math.round(playResY * aspect);

  const fontName = style.fontName || 'Segoe UI';
  const isVertical = aspect < 0.85;
  const baseFontSize = Number(style.fontSize) || 28;
  const fontSize = isVertical ? Math.round(baseFontSize * 0.82) : baseFontSize;
  const bold = style.bold !== false ? -1 : 0;

  const primaryColor = hexToAssColor(style.primaryColor || '#FFFFFF', 1);
  const secondaryColor = hexToAssColor('#FFD54F', 1);

  const boxEnabled = Boolean(style.boxEnabled);
  const borderStyle = boxEnabled ? 3 : 1;
  const outlineColor = boxEnabled
    ? hexToAssColor(style.boxColor || '#0B0E14', style.boxOpacity ?? 0.65)
    : hexToAssColor(style.outlineColor || '#0B0E14', 1);
  const backColor = hexToAssColor('#000000', boxEnabled ? 0 : 0.6);
  const outlineSize = boxEnabled ? 8 : Number(style.outlineSize ?? 2.6);
  const shadowDepth = boxEnabled ? 0 : Number(style.shadowDepth ?? 1.4);
  const marginV = Number(style.marginBottom ?? 34);
  const marginH = Math.round(playResX * 0.055);
  const maxChars = isVertical ? 24 : 44;

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${playResX}
PlayResY: ${playResY}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${fontName},${fontSize},${primaryColor},${secondaryColor},${outlineColor},${backColor},${bold},0,0,0,100,100,0,0,${borderStyle},${outlineSize},${shadowDepth},2,${marginH},${marginH},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const dialogueLines = (entries || [])
    .map((entry) => {
      const raw = (entry.vietnamese || entry.original || '').trim();
      if (!raw) return null;
      const wrapped = raw.includes('\n')
        ? escapeAssText(raw)
        : wrapSubtitleText(escapeAssText(raw), maxChars);
      return `Dialogue: 0,${formatAssTime(entry.start)},${formatAssTime(entry.end)},Default,,0,0,0,,${wrapped}`;
    })
    .filter(Boolean);

  return header + dialogueLines.join('\n') + '\n';
}

module.exports = {
  parseTimestamp,
  formatSrtTime,
  formatAssTime,
  formatDisplayTime,
  parseSrt,
  normalizeEntries,
  mergeShortSegments,
  generateSrt,
  generateAss
};
