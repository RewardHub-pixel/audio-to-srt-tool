export type OutputFormat = 'txt' | 'sentence_srt' | 'word_srt';

export interface SrtCue {
  start: string;
  end: string;
  text: string;
}

export interface TranscriptionResponse {
  format: OutputFormat;
  output: string;
  cueCount?: number;
  wordCount?: number;
  suggestedTitle?: string;
  suggestedFilename?: string;
}
