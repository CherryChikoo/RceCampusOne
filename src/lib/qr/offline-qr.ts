"use client";

import { callGate } from "@/lib/gate-call";

/**
 * The pass QR made on the phone itself (GP2, see src/lib/qr/token.ts): the server
 * gives a key for one pass when the QR first opens; after that the phone signs the
 * current 20-second time step every rotation — no request per rotation, and the
 * QR keeps working with no network at the gate. The key is kept on the phone until
 * the pass ends (or 3 days at most), so a page opened offline still shows the QR.
 *
 * Phones without Web Crypto (old browsers, or a page over plain http on a local
 * network) fall back to the server code every 45 s, exactly as before.
 */

type Seed = { prefix: string; key: string; stepSeconds: number; serverNow: number; until: string | null };
type Kept = Seed & { offset: number; savedAt: number };

const STORE = "gatepass:offline-qr";
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;
/** How often the phone draws a new code (one time step) */
export const OFFLINE_ROTATE_MS = 20_000;
/** The server code (fallback) is asked for this often */
export const SERVER_ROTATE_MS = 45_000;

const mem = new Map<string, Kept>();

function readAll(): Record<string, Kept> {
  try {
    return JSON.parse(localStorage.getItem(STORE) || "{}") as Record<string, Kept>;
  } catch {
    return {};
  }
}
function writeAll(all: Record<string, Kept>) {
  try {
    if (Object.keys(all).length) localStorage.setItem(STORE, JSON.stringify(all));
    else localStorage.removeItem(STORE);
  } catch {
    /* storage full / blocked: the in-memory copy still works */
  }
}
const isSeed = (s: unknown): s is Seed =>
  !!s && typeof (s as Seed).prefix === "string" && typeof (s as Seed).key === "string" && typeof (s as Seed).serverNow === "number";

/** Phone can sign codes itself (Web Crypto needs https or localhost) */
export function canMakeOfflineQr(): boolean {
  return typeof crypto !== "undefined" && !!crypto.subtle;
}

export function rememberOfflineQr(passId: string, seed: unknown) {
  if (!passId || !isSeed(seed)) return;
  // The server's clock: the phone's own clock may be minutes off
  const kept: Kept = { ...seed, offset: seed.serverNow - Date.now(), savedAt: Date.now() };
  mem.set(passId, kept);
  const all = readAll();
  for (const [id, k] of Object.entries(all)) {
    if (Date.now() - k.savedAt > KEEP_MS || (k.until && Date.parse(k.until) < Date.now())) delete all[id];
  }
  all[passId] = kept;
  writeAll(all);
}

export function forgetOfflineQr(passId: string) {
  mem.delete(passId);
  const all = readAll();
  if (all[passId]) {
    delete all[passId];
    writeAll(all);
  }
}

/** Every kept key goes (signing out) */
export function forgetAllOfflineQr() {
  mem.clear();
  writeAll({});
}

function keptFor(passId: string): Kept | null {
  const k = mem.get(passId) ?? readAll()[passId] ?? null;
  if (!k) return null;
  if (Date.now() - k.savedAt > KEEP_MS) return null;
  if (k.until && Date.parse(k.until) < Date.now() + k.offset) return null;
  return k;
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
function toB64url(bytes: Uint8Array): string {
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The code for this moment, made on the phone; null when there is no key for this pass */
export async function offlineQrToken(passId: string): Promise<string | null> {
  const k = keptFor(passId);
  if (!k || !canMakeOfflineQr()) return null;
  try {
    const step = Math.floor((Date.now() + k.offset) / 1000 / (k.stepSeconds || 20));
    const body = `${k.prefix}.${step.toString(36)}`;
    const key = await crypto.subtle.importKey("raw", fromB64url(k.key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))).slice(0, 16);
    return `${body}.${toB64url(mac)}`;
  } catch {
    return null;
  }
}

/**
 * The next code to draw for this pass. Made on the phone when it holds the key;
 * otherwise asked from the server (which also hands over the key for next time).
 * `early`: an answer already here (prefetched / sent with the page). `check`: also
 * ask the server once in the background (screen just opened) — refreshes the key
 * and the clock correction, and drops the key if the pass can no longer be used.
 */
export async function nextQrToken(passId: string, opts: { early?: any; check?: boolean } = {}): Promise<any> {
  if (opts.early?.offline) rememberOfflineQr(passId, opts.early.offline);
  const local = await offlineQrToken(passId);
  if (local) {
    if (opts.check && !opts.early) {
      callGate("generateLiveQrToken", [passId], 15_000)
        .then((res: any) => {
          if (res?.offline) rememberOfflineQr(passId, res.offline);
          else if (res?.error) forgetOfflineQr(passId);
        })
        .catch(() => {});
    }
    return { token: local };
  }
  if (opts.early) return opts.early;
  const res: any = await callGate("generateLiveQrToken", [passId], 15_000);
  if (res?.offline) rememberOfflineQr(passId, res.offline);
  else if (res?.error) forgetOfflineQr(passId);
  return res;
}

/** How often this phone redraws the QR */
export function qrRotateMs(): number {
  return canMakeOfflineQr() ? OFFLINE_ROTATE_MS : SERVER_ROTATE_MS;
}
