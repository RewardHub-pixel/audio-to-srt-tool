import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import type { OutputFormat } from './src/types/transcription.ts';
import { buildSuggestedFilename, parseModelOutputToStrictSrt } from './src/utils/srt.ts';

const PORT = Number(process.env.PORT) || 3000;
const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
const INLINE_THRESHOLD_BYTES = 15 * 1024 * 1024; // 15 MB
const OVERALL_TIMEOUT_MS = 120_000; // 120 seconds total budget including retries & fallback
const ATTEMPT_TIMEOUT_MS = 45_000; // 45 seconds per individual model call
const RETRY_DELAYS_MS = [1500, 3000, 5000]; // up to 3 retries per model

const MODEL_CASCADE = [
  'gemini-2.5-flash',
  'gemini-4-hydrogen',
  'gemini-3.5-transcribe',
] as const;

const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), 'audio-to-srt-uploads');
fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });

const ALLOWED_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.ogg']);
const ALLOWED_MIME_TYPES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'application/ogg',
]);

function resolveAudioMimeType(originalName: string, clientMimeType: string): string {
  const ext = path.extname(originalName).toLowerCase();
  switch (ext) {
    case '.wav':
      return 'audio/wav';
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
      return 'audio/mp4';
    case '.ogg':
      return 'audio/ogg';
    default:
      return clientMimeType || 'audio/mpeg';
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: ATTEMPT_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, TEMP_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.audio';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (ALLOWED_EXTENSIONS.has(ext) || ALLOWED_MIME_TYPES.has(mime)) {
      cb(null, true);
    } else {
      cb(new Error('UNSUPPORTED_FILE_TYPE'));
    }
  },
});

function buildPromptForFormat(format: OutputFormat): string {
  if (format === 'txt') {
    return 'Transcribe the spoken audio into clean plain text with punctuation. Output only the transcript text.';
  }

  if (format === 'sentence_srt') {
    return 'Transcribe this audio into natural sentence/phrase subtitle segments (3-12 words each) for video scenes. Return a JSON array of {s, e, t} where s=start seconds, e=end seconds, t=spoken text.';
  }

  // Word by Word SRT: request compact 2-4 word speech chunks with tight second offsets;
  // server expands into exact single-word SRT blocks in TypeScript.
  return 'Transcribe this audio into tight short spoken chunks (2-4 words each) for word-level captioning. Return a JSON array of {s, e, t} where s=start seconds, e=end seconds, t=exact words spoken in that chunk.';
}

function buildPlainTextFallbackPrompt(format: 'sentence_srt' | 'word_srt'): string {
  if (format === 'sentence_srt') {
    return 'Transcribe this audio into strict SRT format broken by natural sentences/phrases. Format: index from 1, "HH:MM:SS,mmm --> HH:MM:SS,mmm", text, blank line. Output only SRT.';
  }

  return 'Transcribe this audio into strict SRT format broken into tight 2-4 word chunks with accurate start/end timestamps. Format: index from 1, "HH:MM:SS,mmm --> HH:MM:SS,mmm", text, blank line. Output only SRT.';
}

function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = (err as { status?: unknown; code?: unknown }).status;
  return typeof candidate === 'number' ? candidate : undefined;
}

function isAuthError(err: unknown): boolean {
  const status = getHttpStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  return status === 403 || status === 401 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(message);
}

function isModelNotFoundError(err: unknown): boolean {
  const status = getHttpStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  return status === 404 || /NOT_FOUND|model.*not found/i.test(message);
}

function isJsonSchemaUnsupportedError(err: unknown): boolean {
  const status = getHttpStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  return (
    status === 400 &&
    /response_mime_type|responseMimeType|response_schema|responseSchema|json/i.test(message)
  );
}

function isTransientError(err: unknown): boolean {
  if (isAuthError(err)) return false;
  const status = getHttpStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  if (status === 503 || status === 429 || status === 500 || status === 502 || status === 504) {
    return true;
  }
  return /503|429|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED|ATTEMPT_TIMEOUT|timed out|timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|network/i.test(
    message
  );
}

function isTimeoutOrAbortError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'AbortError' ||
    err.message === 'OVERALL_TIMEOUT' ||
    err.message === 'ATTEMPT_TIMEOUT' ||
    /timed out|timeout|aborted/i.test(err.message)
  );
}

async function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw new Error('OVERALL_TIMEOUT');
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('OVERALL_TIMEOUT'));
    };

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function withTimeoutAndSignal<T>(
  run: (attemptSignal: AbortSignal) => Promise<T>,
  overallSignal: AbortSignal,
  timeoutMs: number
): Promise<T> {
  if (overallSignal.aborted) {
    return Promise.reject(
      overallSignal.reason instanceof Error ? overallSignal.reason : new Error('OVERALL_TIMEOUT')
    );
  }

  const attemptController = new AbortController();

  const onOverallAbort = () => {
    attemptController.abort(
      overallSignal.reason instanceof Error ? overallSignal.reason : new Error('OVERALL_TIMEOUT')
    );
  };
  overallSignal.addEventListener('abort', onOverallAbort, { once: true });

  const attemptTimer = setTimeout(() => {
    attemptController.abort(new Error('ATTEMPT_TIMEOUT'));
  }, timeoutMs);

  return new Promise<T>((resolve, reject) => {
    const onAttemptAbort = () => {
      reject(
        attemptController.signal.reason instanceof Error
          ? attemptController.signal.reason
          : new Error('ATTEMPT_TIMEOUT')
      );
    };
    attemptController.signal.addEventListener('abort', onAttemptAbort, { once: true });

    run(attemptController.signal).then(
      (value) => {
        clearTimeout(attemptTimer);
        overallSignal.removeEventListener('abort', onOverallAbort);
        attemptController.signal.removeEventListener('abort', onAttemptAbort);
        resolve(value);
      },
      (err) => {
        clearTimeout(attemptTimer);
        overallSignal.removeEventListener('abort', onOverallAbort);
        attemptController.signal.removeEventListener('abort', onAttemptAbort);
        reject(err);
      }
    );
  });
}

async function waitForFileActive(
  ai: GoogleGenAI,
  fileName: string,
  signal: AbortSignal
) {
  let current = await withTimeoutAndSignal(
    () => ai.files.get({ name: fileName }),
    signal,
    ATTEMPT_TIMEOUT_MS
  );

  while (current.state === 'PROCESSING') {
    await abortableSleep(1000, signal);
    current = await withTimeoutAndSignal(
      () => ai.files.get({ name: fileName }),
      signal,
      ATTEMPT_TIMEOUT_MS
    );
  }

  if (current.state === 'FAILED') {
    throw new Error('Audio file processing failed on Gemini Files API.');
  }

  return current;
}

function buildModelConfig(
  modelName: string,
  format: OutputFormat,
  useSchema: boolean,
  attemptSignal: AbortSignal
) {
  const baseConfig: Record<string, unknown> = {
    abortSignal: attemptSignal,
  };

  if (modelName === 'gemini-2.5-flash') {
    baseConfig.thinkingConfig = { thinkingBudget: 0 };
  } else if (modelName.startsWith('gemini-4-')) {
    baseConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }

  if (format !== 'txt' && useSchema) {
    baseConfig.responseMimeType = 'application/json';
    baseConfig.responseSchema = {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          s: {
            type: Type.NUMBER,
            description: 'Start time in seconds (e.g. 0.45)',
          },
          e: {
            type: Type.NUMBER,
            description: 'End time in seconds (e.g. 2.80)',
          },
          t: {
            type: Type.STRING,
            description: 'Spoken text for this segment',
          },
        },
        required: ['s', 'e', 't'],
      },
    };
  }

  return baseConfig;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/transcribe', upload.single('audio'), async (req: Request, res: Response) => {
    const file = req.file;
    const rawFormat = req.body?.format;
    const tempFilePath = file?.path ?? null;

    const cleanupLocalFile = async () => {
      if (tempFilePath) {
        await fs.promises.unlink(tempFilePath).catch(() => {});
      }
    };

    if (!file || !tempFilePath) {
      res.status(400).json({ error: 'Please select an audio file (WAV, MP3, M4A, or OGG).' });
      return;
    }

    if (rawFormat !== 'txt' && rawFormat !== 'sentence_srt' && rawFormat !== 'word_srt') {
      await cleanupLocalFile();
      res.status(400).json({ error: 'Invalid output format selected.' });
      return;
    }

    const format: OutputFormat = rawFormat;
    const mimeType = resolveAudioMimeType(file.originalname, file.mimetype);

    let ai: GoogleGenAI;
    try {
      ai = getGeminiClient();
    } catch {
      await cleanupLocalFile();
      res.status(500).json({
        error:
          'Gemini API key is not configured on the server. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    // Begin NDJSON streaming for live retry/progress updates
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    const overallController = new AbortController();
    const overallTimer = setTimeout(() => {
      overallController.abort(new Error('OVERALL_TIMEOUT'));
    }, OVERALL_TIMEOUT_MS);

    res.on('close', () => {
      if (!res.writableEnded) {
        overallController.abort(new Error('CLIENT_DISCONNECTED'));
      }
    });

    let uploadedFileName: string | null = null;

    try {
      let mediaPart:
        | { inlineData: { mimeType: string; data: string } }
        | { fileData: { fileUri: string; mimeType: string } };

      if (file.size <= INLINE_THRESHOLD_BYTES) {
        const audioBuffer = await fs.promises.readFile(tempFilePath);
        mediaPart = {
          inlineData: {
            mimeType,
            data: audioBuffer.toString('base64'),
          },
        };
      } else {
        sendEvent({ type: 'status', message: 'Uploading audio via Files API...' });

        let uploaded: Awaited<ReturnType<typeof ai.files.upload>> | null = null;
        let lastUploadErr: unknown;

        for (let attempt = 0; attempt <= 2; attempt++) {
          try {
            uploaded = await withTimeoutAndSignal(
              (attemptSignal) =>
                ai.files.upload({
                  file: tempFilePath,
                  config: {
                    mimeType,
                    abortSignal: attemptSignal,
                  },
                }),
              overallController.signal,
              60_000
            );
            break;
          } catch (err) {
            lastUploadErr = err;
            if (attempt < 2 && isTransientError(err) && !overallController.signal.aborted) {
              sendEvent({
                type: 'status',
                message: `Upload busy — retrying (${attempt + 1}/2)...`,
              });
              await abortableSleep(RETRY_DELAYS_MS[attempt], overallController.signal);
              continue;
            }
            throw err;
          }
        }

        if (!uploaded?.uri || !uploaded.name) {
          throw lastUploadErr ?? new Error('Failed to upload audio file to Gemini Files API.');
        }

        uploadedFileName = uploaded.name;

        const readyFile =
          uploaded.state === 'PROCESSING'
            ? await waitForFileActive(ai, uploaded.name, overallController.signal)
            : uploaded;

        if (!readyFile.uri) {
          throw new Error('Uploaded audio file is missing a valid URI.');
        }

        mediaPart = {
          fileData: {
            fileUri: readyFile.uri,
            mimeType: readyFile.mimeType || mimeType,
          },
        };
      }

      sendEvent({ type: 'status', message: 'Transcribing audio...' });

      const invokeModel = async (modelName: string, useSchema: boolean) => {
        const prompt =
          format === 'txt' || useSchema
            ? buildPromptForFormat(format)
            : buildPlainTextFallbackPrompt(format);

        return withTimeoutAndSignal(
          (attemptSignal) =>
            ai.models.generateContent({
              model: modelName,
              contents: {
                parts: [mediaPart, { text: prompt }],
              },
              config: buildModelConfig(modelName, format, useSchema, attemptSignal),
            }),
          overallController.signal,
          ATTEMPT_TIMEOUT_MS
        );
      };

      let rawText = '';
      let lastError: unknown = null;
      let succeeded = false;

      modelLoop: for (let mIdx = 0; mIdx < MODEL_CASCADE.length; mIdx++) {
        const modelName = MODEL_CASCADE[mIdx];
        // gemini-3.5-transcribe works most reliably with plain text / plain SRT prompt
        let useSchema = format !== 'txt' && modelName !== 'gemini-3.5-transcribe';

        if (mIdx > 0) {
          sendEvent({
            type: 'status',
            message: 'Primary model busy — switching to fallback model...',
          });
        }

        for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
          if (overallController.signal.aborted) {
            throw overallController.signal.reason instanceof Error
              ? overallController.signal.reason
              : new Error('OVERALL_TIMEOUT');
          }

          try {
            const response = await invokeModel(modelName, useSchema);
            rawText = (response.text ?? '').trim();
            succeeded = true;
            break modelLoop;
          } catch (err) {
            lastError = err;

            if (isAuthError(err)) {
              throw err;
            }

            if (isJsonSchemaUnsupportedError(err) && useSchema) {
              useSchema = false;
              continue;
            }

            if (isModelNotFoundError(err)) {
              // Skip retries on missing model and advance to next fallback model
              break;
            }

            const canRetrySameModel =
              attempt < RETRY_DELAYS_MS.length &&
              isTransientError(err) &&
              !overallController.signal.aborted;

            if (canRetrySameModel) {
              const delayMs = RETRY_DELAYS_MS[attempt];
              sendEvent({
                type: 'status',
                message: `High demand detected — retrying (${attempt + 1}/${RETRY_DELAYS_MS.length})...`,
              });
              await abortableSleep(delayMs, overallController.signal);
              continue;
            }

            // Exhausted retries on this model; try next fallback model if transient
            if (isTransientError(err) && mIdx < MODEL_CASCADE.length - 1) {
              break;
            }

            throw err;
          }
        }
      }

      if (!succeeded) {
        throw lastError ?? new Error('All transcription models were unavailable.');
      }

      if (format === 'txt') {
        if (!rawText) {
          sendEvent({
            type: 'error',
            statusCode: 422,
            error: 'No speech could be transcribed from this audio file.',
          });
          res.end();
          return;
        }

        const wordCount = rawText.split(/\s+/).filter(Boolean).length;
        const { title: suggestedTitle, filename: suggestedFilename } = buildSuggestedFilename(
          rawText,
          format
        );
        sendEvent({
          type: 'result',
          format,
          output: rawText,
          wordCount,
          suggestedTitle,
          suggestedFilename,
        });
        res.end();
        return;
      }

      let normalized = parseModelOutputToStrictSrt(rawText, format);

      // If model returned non-JSON prose, run one fast fallback plain-SRT pass
      if (!normalized.srt && rawText && !overallController.signal.aborted) {
        sendEvent({ type: 'status', message: 'Formatting SRT timestamps...' });
        for (const fallbackModel of MODEL_CASCADE.slice(0, 2)) {
          try {
            const plainResp = await invokeModel(fallbackModel, false);
            normalized = parseModelOutputToStrictSrt((plainResp.text ?? '').trim(), format);
            if (normalized.srt) break;
          } catch {
            // Try next model
          }
        }
      }

      if (!normalized.srt) {
        sendEvent({
          type: 'error',
          statusCode: 422,
          error:
            'Could not generate valid SRT timestamps from this audio file. Please try another clip or format.',
        });
        res.end();
        return;
      }

      const { title: suggestedTitle, filename: suggestedFilename } = buildSuggestedFilename(
        normalized.srt,
        format
      );

      sendEvent({
        type: 'result',
        format,
        output: normalized.srt,
        cueCount: normalized.cueCount,
        suggestedTitle,
        suggestedFilename,
      });
      res.end();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Transcription failed.';
      const status = getHttpStatus(err);

      if (message === 'CLIENT_DISCONNECTED') {
        return;
      }

      if (isAuthError(err)) {
        sendEvent({
          type: 'error',
          statusCode: 403,
          error:
            'Gemini API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.',
        });
        res.end();
        return;
      }

      if (status === 503 || /503|UNAVAILABLE|high demand|overloaded/i.test(message)) {
        sendEvent({
          type: 'error',
          statusCode: 503,
          error:
            'Gemini transcription models are currently experiencing high demand. Please wait a few seconds and try again.',
        });
        res.end();
        return;
      }

      if (status === 429 || /RESOURCE_EXHAUSTED/i.test(message)) {
        sendEvent({
          type: 'error',
          statusCode: 429,
          error: 'Transcription quota or rate limit reached. Please wait a moment and try again.',
        });
        res.end();
        return;
      }

      if (isTimeoutOrAbortError(err)) {
        sendEvent({
          type: 'error',
          statusCode: 504,
          error:
            'Transcription timed out after retrying. Please try a shorter audio file or TXT format.',
        });
        res.end();
        return;
      }

      sendEvent({
        type: 'error',
        statusCode: 500,
        error: `Transcription failed: ${message}`,
      });
      res.end();
    } finally {
      clearTimeout(overallTimer);

      if (uploadedFileName) {
        try {
          await ai.files.delete({ name: uploadedFileName });
        } catch {
          // Best-effort Files API cleanup
        }
      }

      await cleanupLocalFile();
    }
  });

  // Multer & Express error middleware
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (req.file?.path) {
      fs.promises.unlink(req.file.path).catch(() => {});
    }

    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Audio file exceeds the 500 MB size limit.' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }

    if (err instanceof Error && err.message === 'UNSUPPORTED_FILE_TYPE') {
      res.status(400).json({
        error: 'Unsupported audio format. Please upload a WAV, MP3, M4A, or OGG file.',
      });
      return;
    }

    res.status(500).json({ error: 'Unexpected server error.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Audio to SRT Tool server listening on http://0.0.0.0:${PORT}`);
  });
  server.requestTimeout = 180_000;
}

startServer();
