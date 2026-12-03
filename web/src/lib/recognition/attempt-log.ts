import type { RecognitionProviderKind } from './types';

// One console line per request attempt to a recognition provider: who, which model, which attempt, how long, how it ended.
// Never contains keys or document content; `documentId` is only the row number.
export function logRecognitionAttempt(a: { provider: RecognitionProviderKind; model: string; attempt: number; ms: number; outcome: string; documentId?: number | null }) {
  console.info(`[recognition] provider=${a.provider} model=${a.model} doc=${a.documentId ?? '-'} attempt=${a.attempt} ms=${Math.round(a.ms)} outcome=${a.outcome}`);
}

// AbortSignal.timeout() rejects with a DOMException named TimeoutError; anything else is another network failure.
export const isTimeoutError = (error: unknown) => Boolean(error) && typeof error === 'object' && (error as { name?: unknown }).name === 'TimeoutError';
