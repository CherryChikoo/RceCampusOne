"use client";

import { callGate } from "@/lib/gate-call";

/**
 * The QR's first token, asked for the moment a waiting pass changes (approval
 * ping), at the same time as the screen's data reload — so the QR appears
 * together with the "Approved" status instead of one request later.
 *
 * Only the first token is taken from here; later ones (every 45 s) are asked for
 * as usual. A prefetch older than PREFETCH_FRESH_MS is not used (the token lives
 * 60 s), and one that came back with an error (e.g. the change was a rejection)
 * is ignored: the screen asks again itself.
 */
const PREFETCH_FRESH_MS = 20_000;

type QrAnswer = Awaited<ReturnType<typeof callGate<"generateLiveQrToken">>>;
const prefetched = new Map<string, { at: number; answer: Promise<QrAnswer | null> }>();

/** Ask for this pass's QR token now (the pass may have just been approved). */
export function prefetchLiveQr(passId: string | null | undefined): void {
  if (!passId) return;
  prefetched.set(passId, {
    at: Date.now(),
    answer: callGate("generateLiveQrToken", [passId], 15_000).catch(() => null),
  });
}

/** The prefetched token answer for this pass (used once), or null to ask now. */
export async function takePrefetchedLiveQr(passId: string): Promise<QrAnswer | null> {
  const hit = prefetched.get(passId);
  prefetched.delete(passId);
  if (!hit || Date.now() - hit.at > PREFETCH_FRESH_MS) return null;
  const answer = await hit.answer;
  if (!answer || ("error" in answer && answer.error) || !("token" in answer) || !answer.token) return null;
  return answer;
}
