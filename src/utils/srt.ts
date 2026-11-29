import type { SrtCue } from '../types/transcription.ts';

interface RawCue {
  startMs: number;
  endMs: number;
  text: string;
}

/**
 * Parses timestamps in formats like:
 * - 12.45 (numeric seconds)
 * - "00:01:23,450" or "00:01:23.450"
 * - "01:23,450" or "01:23.450" or "01:23:450"
 * - "12.45" (seconds string)
 */
export function parseTimestampToMs(raw: string | number): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 1000));
  }

  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  // Plain numeric seconds string e.g. "12.345"
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number.parseFloat(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : null;
  }

  // Handle MM:SS:mmm where 3rd group is 3-digit ms
  const shortColonMatch = trimmed.match(/^(\d{1,2}):(\d{1,2}):(\d{3})$/);
  if (shortColonMatch) {
    const minutes = Number.parseInt(shortColonMatch[1], 10);
    const seconds = Number.parseInt(shortColonMatch[2], 10);
    const ms = Number.parseInt(shortColonMatch[3], 10);
    return Math.max(0, (minutes * 60 + seconds) * 1000 + ms);
  }

  // Normalize comma/dot milliseconds and handle HH:MM:SS,mmm or MM:SS,mmm
  const match = trimmed.match(
    /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,:](\d{1,3}))?$/
  );

  if (match) {
    const hasHours = match[1] !== undefined;
    const hours = hasHours ? Number.parseInt(match[1], 10) : 0;
    const minutes = Number.parseInt(match[2], 10);
    const seconds = Number.parseInt(match[3], 10);
    const msRaw = match[4] ?? '0';
    const ms = Number.parseInt(msRaw.padEnd(3, '0').slice(0, 3), 10);

    if (
      Number.isNaN(hours) ||
      Number.isNaN(minutes) ||
      Number.isNaN(seconds) ||
      Number.isNaN(ms)
    ) {
      return null;
    }

    return Math.max(0, (hours * 3600 + minutes * 60 + seconds) * 1000 + ms);
  }

  return null;
}

/**
 * Formats milliseconds into strict SRT timestamp: HH:MM:SS,mmm
 */
export function formatMsToSrtTimestamp(totalMs: number): string {
  const safeMs = Math.max(0, Math.round(totalMs));
  const hours = Math.floor(safeMs / 3_600_000);
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1_000);
  const ms = safeMs % 1_000;

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const mmm = String(ms).padStart(3, '0');

  return `${hh}:${mm}:${ss},${mmm}`;
}

/**
 * Normalizes cues into strictly valid, sequential, non-overlapping SRT text.
 */
export function buildStrictSrt(
  rawCues: RawCue[],
  mode: 'sentence_srt' | 'word_srt'
): { srt: string; cueCount: number } {
  const cleaned: RawCue[] = [];
  const minWordDuration = 60;

  for (const cue of rawCues) {
    const normalizedText = cue.text.replace(/\s+/g, ' ').trim();
    if (!normalizedText) continue;

    if (mode === 'word_srt') {
      const words = normalizedText.split(' ').filter(Boolean);
      if (words.length <= 1) {
        cleaned.push({
          startMs: cue.startMs,
          endMs: cue.endMs,
          text: words[0] ?? normalizedText,
        });
      } else {
        // Proportionally distribute segment duration across words with zero drift
        const baseSpan = words.length * minWordDuration;
        const totalDuration = Math.max(baseSpan, Math.round(cue.endMs - cue.startMs));
        const extraDuration = totalDuration - baseSpan;
        const weights = words.map((w) => Math.max(1, w.replace(/[^\p{L}\p{N}]/gu, '').length) + 1);
        const totalWeight = weights.reduce((sum, w) => sum + w, 0);

        let cursor = Math.max(0, Math.round(cue.startMs));
        const segmentEnd = cursor + totalDuration;

        for (let i = 0; i < words.length; i++) {
          const word = words[i];
          const end =
            i === words.length - 1
              ? segmentEnd
              : cursor + minWordDuration + Math.round((extraDuration * weights[i]) / totalWeight);

          cleaned.push({
            startMs: cursor,
            endMs: Math.max(cursor + minWordDuration, end),
            text: word,
          });
          cursor = Math.max(cursor + minWordDuration, end);
        }
      }
    } else {
      cleaned.push({
        startMs: cue.startMs,
        endMs: cue.endMs,
        text: normalizedText,
      });
    }
  }

  if (cleaned.length === 0) {
    return { srt: '', cueCount: 0 };
  }

  const minDuration = mode === 'word_srt' ? minWordDuration : 200;
  const blocks: string[] = [];
  let prevEndMs = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const cue = cleaned[i];
    let startMs = Math.max(0, Math.round(cue.startMs));
    if (startMs < prevEndMs) {
      startMs = prevEndMs;
    }

    let endMs = Math.round(cue.endMs);
    if (endMs <= startMs) {
      endMs = startMs + minDuration;
    }

    prevEndMs = endMs;

    blocks.push(
      `${blocks.length + 1}\n${formatMsToSrtTimestamp(startMs)} --> ${formatMsToSrtTimestamp(endMs)}\n${cue.text}`
    );
  }

  return {
    srt: blocks.join('\n\n'),
    cueCount: blocks.length,
  };
}

function tryParseJsonCues(rawText: string): RawCue[] | null {
  const stripped = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!stripped.startsWith('[') && !stripped.startsWith('{')) {
    return null;
  }

  try {
    const parsed = JSON.parse(stripped) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cues?: unknown[] }).cues)
        ? (parsed as { cues: unknown[] }).cues
        : null;

    if (!list) return null;

    const cues: RawCue[] = [];
    for (const item of list) {
      if (Array.isArray(item) && item.length >= 3) {
        const startMs = parseTimestampToMs(item[0] as string | number);
        const endMs = parseTimestampToMs(item[1] as string | number);
        const textVal = String(item[2] ?? '');
        if (startMs !== null && endMs !== null && textVal.trim()) {
          cues.push({ startMs, endMs, text: textVal });
        }
        continue;
      }

      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<SrtCue> & {
        s?: string | number;
        e?: string | number;
        t?: string;
        startTime?: string | number;
        endTime?: string | number;
        word?: string;
      };
      const startVal = rec.s ?? rec.start ?? rec.startTime;
      const endVal = rec.e ?? rec.end ?? rec.endTime;
      const textVal = rec.t ?? rec.text ?? rec.word ?? '';
      if (startVal === undefined || endVal === undefined) continue;

      const startMs = parseTimestampToMs(startVal);
      const endMs = parseTimestampToMs(endVal);
      if (startMs === null || endMs === null) continue;

      cues.push({
        startMs,
        endMs,
        text: String(textVal),
      });
    }

    return cues.length > 0 ? cues : null;
  } catch {
    return null;
  }
}

function tryParseRawSrtBlocks(rawText: string): RawCue[] | null {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  const lines = normalized.split('\n');
  const cues: RawCue[] = [];

  const timeLineRegex =
    /^(\d{1,3}:\d{1,2}(?::\d{1,2})?(?:[.,:]\d{1,3})?)\s*-->\s*(\d{1,3}:\d{1,2}(?::\d{1,2})?(?:[.,:]\d{1,3})?)/;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const match = line.match(timeLineRegex);
    if (match) {
      const startMs = parseTimestampToMs(match[1]);
      const endMs = parseTimestampToMs(match[2]);
      i++;
      const textLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== '') {
        if (
          /^\d+$/.test(lines[i].trim()) &&
          i + 1 < lines.length &&
          timeLineRegex.test(lines[i + 1].trim())
        ) {
          break;
        }
        textLines.push(lines[i].trim());
        i++;
      }

      if (startMs !== null && endMs !== null && textLines.length > 0) {
        cues.push({
          startMs,
          endMs,
          text: textLines.join(' '),
        });
      }
    } else {
      i++;
    }
  }

  return cues.length > 0 ? cues : null;
}

/**
 * Parses JSON cue arrays (compact or verbose) or raw SRT text from Gemini and returns strict SRT.
 */
export function parseModelOutputToStrictSrt(
  rawText: string,
  mode: 'sentence_srt' | 'word_srt'
): { srt: string; cueCount: number } {
  const jsonCues = tryParseJsonCues(rawText);
  if (jsonCues) {
    return buildStrictSrt(jsonCues, mode);
  }

  const srtCues = tryParseRawSrtBlocks(rawText);
  if (srtCues) {
    return buildStrictSrt(srtCues, mode);
  }

  return { srt: '', cueCount: 0 };
}

const STOP_AND_FILLER_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'for', 'of', 'in', 'on', 'at',
  'to', 'from', 'by', 'with', 'about', 'as', 'into', 'like', 'through', 'after', 'over',
  'between', 'out', 'against', 'during', 'without', 'before', 'under', 'around', 'among',
  'i', 'me', 'my', 'mine', 'we', 'us', 'our', 'ours', 'you', 'your', 'yours', 'he', 'him',
  'his', 'she', 'her', 'hers', 'it', 'its', 'they', 'them', 'their', 'theirs',
  'this', 'that', 'these', 'those', 'who', 'whom', 'whose', 'which', 'what', 'when', 'where',
  'why', 'how', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'may', 'might', 'must', 'can',
  'could', 'im', 'ive', 'id', 'youre', 'youve', 'dont', 'doesnt', 'didnt', 'cant', 'wont',
  'isnt', 'arent', 'wasnt', 'werent', 'its', 'thats', 'heres', 'theres', 'lets',
  'um', 'uh', 'ah', 'er', 'oh', 'hm', 'hmm', 'well', 'just', 'really', 'very', 'quite',
  'actually', 'basically', 'literally', 'totally', 'simply', 'maybe', 'perhaps',
  'hey', 'hi', 'hello', 'welcome', 'guys', 'everyone', 'everybody', 'folks', 'today',
  'want', 'going', 'gonna', 'wanna', 'need', 'got', 'get', 'make', 'thing', 'things',
]);

function extractSpokenWordsFromOutput(textOrSrt: string): string[] {
  const lines = textOrSrt.replace(/\r\n/g, '\n').split('\n');
  const spokenLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // Skip SRT cue numbers and SRT timestamp lines
    if (/^\d+$/.test(line)) continue;
    if (/^\d{1,3}:\d{2}(?::\d{2})?[.,:]\d{1,3}\s*-->\s*\d{1,3}:\d{2}(?::\d{2})?[.,:]\d{1,3}/.test(line)) {
      continue;
    }
    spokenLines.push(line);
  }

  const joined = spokenLines.join(' ');
  const cleaned = joined
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];
  return cleaned.split(' ').filter((w) => w.replace(/['-]/g, '').length > 0);
}

function toTitleWord(word: string): string {
  const stripped = word.replace(/^['-]+|['-]+$/g, '');
  if (!stripped) return '';
  return stripped.charAt(0).toUpperCase() + stripped.slice(1).toLowerCase();
}

/**
 * Derives a short 2–4 word underscore-joined title from spoken transcript text with zero extra latency.
 */
export function suggestTitleFromTranscript(textOrSrt: string): string {
  const allWords = extractSpokenWordsFromOutput(textOrSrt);
  if (allWords.length === 0) {
    return 'Voiceover_Transcript';
  }

  const meaningful: string[] = [];
  const seen = new Set<string>();

  for (const rawWord of allWords) {
    const normalized = rawWord.toLowerCase().replace(/['-]/g, '');
    if (!normalized || STOP_AND_FILLER_WORDS.has(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const titled = toTitleWord(rawWord);
    if (titled) {
      meaningful.push(titled);
    }
    if (meaningful.length >= 4) break;
  }

  if (meaningful.length >= 2) {
    return meaningful.join('_');
  }

  const fallbackWords = allWords
    .slice(0, 4)
    .map(toTitleWord)
    .filter(Boolean);

  return fallbackWords.length > 0 ? fallbackWords.join('_') : 'Voiceover_Transcript';
}

export function getFormatFilenameSuffix(format: 'txt' | 'sentence_srt' | 'word_srt'): {
  label: string;
  extension: '.txt' | '.srt';
} {
  switch (format) {
    case 'txt':
      return { label: 'TXT', extension: '.txt' };
    case 'sentence_srt':
      return { label: 'Sentence_SRT', extension: '.srt' };
    case 'word_srt':
      return { label: 'Word_by_Word_SRT', extension: '.srt' };
  }
}

export function buildSuggestedFilename(
  textOrSrt: string,
  format: 'txt' | 'sentence_srt' | 'word_srt'
): { title: string; filename: string } {
  const title = suggestTitleFromTranscript(textOrSrt);
  const { label, extension } = getFormatFilenameSuffix(format);
  return {
    title,
    filename: `${title}_${label}${extension}`,
  };
}

