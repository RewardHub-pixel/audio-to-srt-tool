import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileAudio,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { OutputFormat, TranscriptionResponse } from './types/transcription.ts';
import { buildSuggestedFilename } from './utils/srt.ts';
import { LegalFooter } from './components/LegalFooter.tsx';
import { PricingSection } from './components/PricingSection.tsx';

const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024;
const CLIENT_TIMEOUT_MS = 130_000;
const ALLOWED_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.ogg']);
const ALLOWED_MIME_PREFIXES = [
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
];

interface FormatOption {
  value: OutputFormat;
  label: string;
  description: string;
}

const FORMAT_OPTIONS: FormatOption[] = [
  {
    value: 'txt',
    label: 'TXT',
    description: 'Plain clean transcript',
  },
  {
    value: 'sentence_srt',
    label: 'Sentence SRT',
    description: 'Numbered SRT blocks broken by natural sentences/phrases for video scenes',
  },
  {
    value: 'word_srt',
    label: 'Word by Word SRT',
    description: 'Numbered SRT blocks with one word per block and tight start/end timestamps',
  },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isSupportedAudioFile(file: File): boolean {
  const dotIndex = file.name.lastIndexOf('.');
  const ext = dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : '';
  const mime = (file.type || '').toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext) || ALLOWED_MIME_PREFIXES.includes(mime);
}

function sanitizeExportFilename(rawName: string, format: OutputFormat): string {
  const expectedExt = format === 'txt' ? '.txt' : '.srt';
  const withoutExt = rawName.replace(/\.(srt|txt)$/i, '').trim() || 'Voiceover_Transcript';
  const safeBase = withoutExt.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  return `${safeBase}${expectedExt}`;
}

const PRO_CREDITS_STORAGE_KEY = 'proCredits';

function readStoredProCredits(): number {
  try {
    const raw = window.localStorage.getItem(PRO_CREDITS_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeStoredProCredits(credits: number): void {
  try {
    window.localStorage.setItem(PRO_CREDITS_STORAGE_KEY, String(Math.max(0, credits)));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export default function App() {
  const fileInputId = useId();
  const formatGroupName = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploaderSectionRef = useRef<HTMLElement | null>(null);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [format, setFormat] = useState<OutputFormat>('sentence_srt');
  const [isDragging, setIsDragging] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Transcribing audio...');
  const [output, setOutput] = useState('');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('sentence_srt');
  const [outputStats, setOutputStats] = useState<{ cueCount?: number; wordCount?: number }>({});
  const [downloadFilename, setDownloadFilename] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [proCredits, setProCredits] = useState<number>(() => readStoredProCredits());
  const [showPaymentSuccessBanner, setShowPaymentSuccessBanner] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') === 'success') {
      writeStoredProCredits(100);
      setProCredits(100);
      setShowPaymentSuccessBanner(true);

      params.delete('payment');
      const remainingSearch = params.toString();
      const nextUrl = `${window.location.pathname}${remainingSearch ? `?${remainingSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  const consumeProCreditIfAvailable = () => {
    setProCredits((prev) => {
      if (prev <= 0) return prev;
      const next = prev - 1;
      writeStoredProCredits(next);
      return next;
    });
  };

  const validateAndSetFile = (file: File) => {
    setError(null);
    if (!isSupportedAudioFile(file)) {
      setError('Unsupported file format. Please choose a WAV, MP3, M4A, or OGG file.');
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError('Audio file is larger than 500 MB. Please upload a smaller file.');
      return;
    }
    if (file.size === 0) {
      setError('The selected audio file is empty.');
      return;
    }
    setAudioFile(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) {
      validateAndSetFile(selected);
    }
    // Reset input value so re-selecting the same file works after clearing
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (isTranscribing) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      validateAndSetFile(dropped);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isTranscribing) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleRemoveFile = () => {
    setAudioFile(null);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleTranscribe = async () => {
    if (!audioFile || isTranscribing) return;

    setIsTranscribing(true);
    setStatusMessage('Transcribing audio...');
    setError(null);
    setCopied(false);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, CLIENT_TIMEOUT_MS);

    try {
      const formData = new FormData();
      formData.append('audio', audioFile);
      formData.append('format', format);

      const response = await fetch('/api/transcribe', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });

      const contentType = (response.headers.get('content-type') || '').toLowerCase();

      if (contentType.includes('application/x-ndjson') && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let receivedResult = false;

        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          const event = JSON.parse(trimmed) as
            | { type: 'status'; message: string }
            | ({ type: 'result' } & TranscriptionResponse)
            | { type: 'error'; error: string };

          if (event.type === 'status' && event.message) {
            setStatusMessage(event.message);
          } else if (event.type === 'result') {
            setOutput(event.output);
            setOutputFormat(event.format);
            setOutputStats({
              cueCount: event.cueCount,
              wordCount: event.wordCount,
            });
            const suggested =
              event.suggestedFilename ||
              buildSuggestedFilename(event.output, event.format).filename;
            setDownloadFilename(suggested);
            consumeProCreditIfAvailable();
            receivedResult = true;
          } else if (event.type === 'error') {
            throw new Error(event.error || 'Transcription failed.');
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            processLine(line);
          }
        }

        if (buffer.trim()) {
          processLine(buffer);
        }

        if (!receivedResult) {
          throw new Error('Transcription ended unexpectedly without output.');
        }
        return;
      }

      const data = (await response.json().catch(() => null)) as
        | (TranscriptionResponse & { error?: string })
        | null;

      if (!response.ok || !data) {
        throw new Error(
          data?.error || `Transcription failed with status ${response.status}.`
        );
      }

      if (data.error) {
        throw new Error(data.error);
      }

      setOutput(data.output);
      setOutputFormat(data.format);
      setOutputStats({
        cueCount: data.cueCount,
        wordCount: data.wordCount,
      });
      const suggested =
        data.suggestedFilename ||
        buildSuggestedFilename(data.output, data.format).filename;
      setDownloadFilename(suggested);
      consumeProCreditIfAvailable();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError(
          'Transcription timed out after retrying. Please try a shorter clip or TXT format.'
        );
      } else {
        const message =
          err instanceof Error ? err.message : 'Unable to transcribe audio. Please try again.';
        setError(message);
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsTranscribing(false);
    }
  };

  const handleDownload = () => {
    if (!output) return;
    const fallbackName = buildSuggestedFilename(output, outputFormat).filename;
    const filename = sanitizeExportFilename(downloadFilename || fallbackName, outputFormat);
    const mimeType =
      outputFormat === 'txt' ? 'text/plain;charset=utf-8' : 'application/octet-stream';

    const blob = new Blob([output], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    if (!output) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(output);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = output;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy to clipboard. You can select and copy directly from Preview.');
    }
  };

  const previewMeta = (() => {
    if (!output) return null;
    if (outputFormat === 'txt') {
      const count = outputStats.wordCount ?? output.split(/\s+/).filter(Boolean).length;
      return `TXT · ${count} ${count === 1 ? 'word' : 'words'}`;
    }
    const count =
      outputStats.cueCount ??
      output
        .trim()
        .split(/\n\s*\n/)
        .filter(Boolean).length;
    return `SRT · ${count} ${count === 1 ? 'block' : 'blocks'}`;
  })();

  return (
    <div className="flex min-h-screen flex-col bg-[#121212] text-neutral-100">
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6 sm:py-10">
        {/* 1. Top Header */}
        <header className="mb-6 sm:mb-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl text-balance">
                Audio to SRT Tool
              </h1>
              <p className="mt-1.5 text-sm text-neutral-400 sm:text-base">
                Voiceover to TXT, Sentence SRT &amp; Word SRT
              </p>
            </div>

            {proCredits > 0 && (
              <div
                aria-label={`${proCredits} Pro Credits remaining`}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E65100]/45 bg-[#E65100]/15 px-3 py-1.5 text-xs font-semibold text-[#FF9D66] tabular-nums whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#FF8A47]" aria-hidden="true" />
                <span>Pro Credits: {proCredits}</span>
              </div>
            )}
          </div>

          {showPaymentSuccessBanner && (
            <div
              role="status"
              className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2
                  className="h-5 w-5 shrink-0 text-emerald-400"
                  aria-hidden="true"
                />
                <span>Payment successful! 100 Pro Credits added to your account.</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPaymentSuccessBanner(false)}
                aria-label="Dismiss payment confirmation"
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-emerald-300 transition-colors hover:bg-emerald-500/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </header>

        <div className="flex flex-col gap-5 sm:gap-6">
          {/* 2. Audio Uploader */}
          <section
            ref={uploaderSectionRef}
            aria-label="Audio Uploader"
            className="rounded-2xl border border-white/[0.08] bg-[#1E1E1E] p-4 sm:p-6"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-sm font-semibold tracking-[0.01em] text-neutral-200">
                Audio File
              </span>
              <span className="text-xs text-neutral-400">WAV, MP3, M4A, OGG</span>
            </div>

            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".wav,.mp3,.m4a,.ogg,audio/wav,audio/x-wav,audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/ogg"
              onChange={handleFileChange}
              disabled={isTranscribing}
              className="sr-only"
            />

            {!audioFile ? (
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDrop={handleDrop}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                aria-label="Upload audio file. Tap or drag and drop WAV, MP3, M4A, or OGG."
                className={`flex min-h-[144px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] ${
                  isDragging
                    ? 'border-[#E65100] bg-[#E65100]/10'
                    : 'border-white/20 bg-[#161616] hover:border-white/35 hover:bg-[#191919]'
                }`}
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-white/[0.06] text-neutral-200">
                  <Upload className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-medium text-neutral-100 sm:text-base">
                  Tap to upload or drag &amp; drop audio
                </p>
                <p className="mt-1 text-xs text-neutral-400">
                  Supports WAV, MP3, M4A, OGG · Up to 500 MB
                </p>
              </div>
            ) : (
              <div
                onDrop={handleDrop}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                className={`flex flex-col gap-3 rounded-xl border bg-[#161616] p-4 sm:flex-row sm:items-center sm:justify-between ${
                  isDragging ? 'border-[#E65100]' : 'border-white/[0.08]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E65100]/15 text-[#FF8A47]">
                    <FileAudio className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="truncate text-sm font-medium text-neutral-100 sm:text-base"
                      title={audioFile.name}
                    >
                      {audioFile.name}
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-400 tabular-nums">
                      {formatFileSize(audioFile.size)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isTranscribing}
                    className="min-h-[44px] rounded-lg border border-white/10 bg-[#242424] px-3.5 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-[#2E2E2E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveFile}
                    disabled={isTranscribing}
                    aria-label="Clear uploaded audio file"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#242424] px-3 py-2 text-xs font-medium text-neutral-200 transition-colors hover:border-red-400/30 hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 3. Output Format Selector */}
          <section
            aria-label="Output Format"
            className="rounded-2xl border border-white/[0.08] bg-[#1E1E1E] p-4 sm:p-6"
          >
            <fieldset disabled={isTranscribing}>
              <legend className="mb-3 text-sm font-semibold tracking-[0.01em] text-neutral-200">
                Output Format
              </legend>

              <div className="flex flex-col gap-2.5">
                {FORMAT_OPTIONS.map((option) => {
                  const isSelected = format === option.value;
                  return (
                    <label
                      key={option.value}
                      className={`flex min-h-[60px] cursor-pointer items-start gap-3.5 rounded-xl border p-3.5 transition-colors sm:items-center ${
                        isSelected
                          ? 'border-[#E65100] bg-[#E65100]/10'
                          : 'border-white/[0.08] bg-[#161616] hover:border-white/20 hover:bg-[#191919]'
                      } ${isTranscribing ? 'cursor-not-allowed opacity-70' : ''}`}
                    >
                      <input
                        type="radio"
                        name={formatGroupName}
                        value={option.value}
                        checked={isSelected}
                        onChange={() => setFormat(option.value)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors sm:mt-0 ${
                          isSelected
                            ? 'border-[#E65100] bg-[#E65100]'
                            : 'border-neutral-500 bg-transparent'
                        }`}
                      >
                        {isSelected && <span className="h-2 w-2 rounded-full bg-white" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-neutral-100">
                          {option.label}
                        </div>
                        <div className="mt-0.5 text-xs leading-relaxed text-neutral-400 sm:text-sm">
                          {option.description}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </section>

          {/* 4. Primary Action Button: Transcribe */}
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={handleTranscribe}
              disabled={!audioFile || isTranscribing}
              aria-busy={isTranscribing}
              className="inline-flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-xl bg-[#E65100] px-6 py-3.5 text-base font-semibold text-white transition-all hover:bg-[#F45D01] active:scale-[0.99] active:bg-[#CC4700] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8A47] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212] disabled:cursor-not-allowed disabled:bg-[#E65100]/40 disabled:text-white/60"
            >
              {isTranscribing ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span>{statusMessage}</span>
                </>
              ) : (
                <span>Transcribe</span>
              )}
            </button>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* 5. Preview Panel */}
          <section
            aria-label="Preview"
            className="rounded-2xl border border-white/[0.08] bg-[#1E1E1E] p-4 sm:p-6"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold tracking-[0.01em] text-neutral-200">
                Preview
              </h2>
              {previewMeta && !isTranscribing && (
                <span className="text-xs text-neutral-400 tabular-nums">{previewMeta}</span>
              )}
            </div>

            <div
              aria-live="polite"
              tabIndex={0}
              className="preview-scroll h-72 w-full overflow-y-auto rounded-xl border border-white/[0.08] bg-[#141414] p-4 font-mono text-xs leading-relaxed text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] sm:h-80 sm:text-sm"
            >
              {isTranscribing ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-neutral-400">
                  <Loader2 className="h-6 w-6 animate-spin text-[#E65100]" aria-hidden="true" />
                  <p className="font-sans text-sm">{statusMessage}</p>
                </div>
              ) : error && !output ? (
                <div className="flex h-full flex-col items-center justify-center gap-2.5 text-center font-sans text-sm text-red-300">
                  <AlertCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
                  <p className="max-w-md">{error}</p>
                </div>
              ) : output ? (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-neutral-100 sm:text-sm">
                  {output}
                </pre>
              ) : (
                <div className="flex h-full items-center justify-center text-center font-sans text-sm text-neutral-500">
                  Upload an audio file, select a format, and tap Transcribe to preview the output.
                </div>
              )}
            </div>
          </section>

          {/* 6. Download & Copy Actions */}
          <section aria-label="Export actions" className="flex flex-col gap-3">
            {output && !isTranscribing && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#1E1E1E] p-4 sm:px-6 sm:py-4">
                <label
                  htmlFor="suggested-filename"
                  className="mb-2 block text-xs font-medium text-neutral-400"
                >
                  Auto-suggested file name
                </label>
                <input
                  id="suggested-filename"
                  type="text"
                  value={downloadFilename}
                  onChange={(e) => setDownloadFilename(e.target.value)}
                  placeholder={buildSuggestedFilename(output, outputFormat).filename}
                  className="min-h-[44px] w-full rounded-xl border border-white/[0.1] bg-[#141414] px-3.5 py-2 font-mono text-xs text-neutral-100 placeholder:text-neutral-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] sm:text-sm"
                />
              </div>
            )}

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={handleDownload}
                disabled={!output || isTranscribing}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#1E1E1E] px-5 py-3 text-sm font-semibold text-neutral-100 transition-colors hover:border-[#E65100]/70 hover:bg-[#262626] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download result</span>
              </button>

              <button
                type="button"
                onClick={handleCopy}
                disabled={!output || isTranscribing}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#1E1E1E] px-5 py-3 text-sm font-semibold text-neutral-100 transition-colors hover:bg-[#262626] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E65100] disabled:cursor-not-allowed disabled:opacity-45 sm:min-w-[140px] whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </section>
        </div>

        <PricingSection
          proCredits={proCredits}
          onSelectFreeStarter={() =>
            uploaderSectionRef.current?.scrollIntoView({ behavior: 'smooth' })
          }
        />
      </main>
      <LegalFooter />
    </div>
  );
}
