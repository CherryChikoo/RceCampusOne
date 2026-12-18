"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldCheck, TriangleAlert, Wallet, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Modal } from "@/components/ui/primitives";
import { BILL_PAY_MODES, MERGED_VIEWS, REGISTER_BY_KEY, mergedKeyOfBook, type RegisterKey } from "@/lib/registers/definitions";
import { callGate } from "@/lib/gate-call";
import { actionErrorMessage } from "@/lib/deployment";
import { registerMessage } from "@/components/registers/localize";
import { cn } from "@/lib/utils";

const GRADIENT = "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)]";
const GREEN = "bg-gradient-to-b from-emerald-500 to-emerald-700 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(4,120,87,0.7)]";
const BTN = "inline-flex h-12 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-[15px] font-semibold transition-[filter,transform] hover:brightness-105 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50";

type Notice = { tone: "ok" | "warn"; text: string } | null;

/**
 * Estate home: "Verify all" (every record not verified, last 60 days, in the books this login
 * verifies) and, for the Civil Engineer / Supervisor, "Mark all coolies paid" (no amount: amounts
 * are added later in each record). Each asks first, with the counts.
 */
export function EstateBulkActions({ counts, books, canPay }: { counts: Record<string, number>; books: string[]; canPay: boolean }) {
  const t = useT();
  const [dialog, setDialog] = useState<"verify" | "pay" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const toVerify = books.reduce((n, k) => n + (counts[k] ?? 0), 0);
  useEffect(() => {
    if (notice?.tone !== "ok") return;
    const id = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(id);
  }, [notice]);

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap">
        <button type="button" disabled={toVerify === 0} onClick={() => setDialog("verify")} className={cn(BTN, GREEN)}>
          <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" /> <span className="truncate">{t("Verify all")}</span>
          {toVerify > 0 && <span className="shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-[13px] tabular-nums">{toVerify}</span>}
        </button>
        {canPay && (
          <button type="button" onClick={() => setDialog("pay")} className={cn(BTN, GRADIENT)}>
            <Wallet className="h-5 w-5 shrink-0" aria-hidden="true" /> <span className="truncate">{t("Mark all paid")}</span>
          </button>
        )}
      </div>

      {notice && (
        <div role="status" className={cn("fixed inset-x-4 top-4 z-50 mx-auto flex max-w-md items-start gap-3 rounded-2xl border bg-white p-4 shadow-card", notice.tone === "ok" ? "border-emerald-500/40" : "border-amber-500/50")}>
          {notice.tone === "ok" ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" /> : <TriangleAlert className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />}
          <p className="min-w-0 flex-1 break-words text-[15px] font-semibold text-zinc-100">{notice.text}</p>
          <button type="button" aria-label={t("Clear")} onClick={() => setNotice(null)} className="-m-2.5 flex h-11 w-11 shrink-0 items-center justify-center text-zinc-400">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      )}

      <Modal open={dialog === "verify"} onClose={() => setDialog(null)} title={t("Verify all records?")} className="max-w-md">
        {dialog === "verify" && <VerifyAll counts={counts} books={books} onDone={(n) => { setDialog(null); setNotice({ tone: "ok", text: t("{n} records verified", { n }) }); }} onCancel={() => setDialog(null)} />}
      </Modal>
      <Modal open={dialog === "pay"} onClose={() => setDialog(null)} title={t("Mark all coolies paid?")} className="max-w-md">
        {dialog === "pay" && <PayAll onDone={(n) => { setDialog(null); setNotice({ tone: "ok", text: t("Saved for {n} coolies", { n }) }); }} onCancel={() => setDialog(null)} />}
      </Modal>
    </>
  );
}

function VerifyAll({ counts, books, onDone, onCancel }: { counts: Record<string, number>; books: string[]; onDone: (n: number) => void; onCancel: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The books as the tiles show them (a merged pair as one line)
  const lines = new Map<string, number>();
  for (const k of books) {
    const n = counts[k] ?? 0;
    if (!n) continue;
    const merged = mergedKeyOfBook(k);
    const title = merged ? MERGED_VIEWS[merged].title : REGISTER_BY_KEY[k as RegisterKey]?.title ?? k;
    lines.set(title, (lines.get(title) ?? 0) + n);
  }
  const total = [...lines.values()].reduce((a, b) => a + b, 0);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res: any = await callGate("verifyAllEstate", []);
      if (res?.error) setError(registerMessage(t, res.error));
      else onDone(res?.count ?? 0);
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not save. Please try again.")));
    }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-zinc-800/70 overflow-hidden rounded-2xl border border-zinc-800 bg-white">
        {[...lines.entries()].map(([title, n]) => (
          <li key={title} className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="min-w-0 break-words text-[15px] font-semibold text-zinc-100">{t(title)}</span>
            <span className="shrink-0 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-sm font-bold tabular-nums text-emerald-700">{n}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-zinc-400">{t("Every record not verified yet (last 60 days) is marked verified by you. It is saved in each record's history.")}</p>
      {error && <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={onCancel} className="h-12 rounded-full border border-zinc-700 bg-white text-base font-semibold text-zinc-200 transition-colors hover:bg-zinc-950 disabled:opacity-60">
          {t("Cancel")}
        </button>
        <button type="button" disabled={busy || total === 0} onClick={() => void run()} className={cn(BTN, GREEN, "px-3")}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <ShieldCheck className="h-5 w-5" aria-hidden="true" />}
          {t("Verify {n}", { n: total })}
        </button>
      </div>
    </div>
  );
}

function PayAll({ onDone, onCancel }: { onDone: (n: number) => void; onCancel: () => void }) {
  const t = useT();
  const [preview, setPreview] = useState<{ count: number; records: number } | null>(null);
  const [mode, setMode] = useState<string>(BILL_PAY_MODES[0]);
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // How many first (the confirm says exactly what will be saved)
  useEffect(() => {
    let live = true;
    callGate("payAllCoolies", [{ preview: true }], 15_000)
      .then((res: any) => {
        if (!live) return;
        if (res?.error) setError(registerMessage(t, res.error));
        else setPreview({ count: res?.count ?? 0, records: res?.records ?? 0 });
      })
      .catch((err) => live && setError(actionErrorMessage(err, t("Could not load. Please try again."))));
    return () => {
      live = false;
    };
  }, [t]);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res: any = await callGate("payAllCoolies", [{ mode, remark: remark.trim() }]);
      if (res?.error) setError(registerMessage(t, res.error));
      else onDone(res?.count ?? 0);
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not save. Please try again.")));
    }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      {/* How many: the big number, then what it covers */}
      <div className="flex items-center gap-3.5 rounded-2xl border border-orange-500/20 bg-orange-50 px-4 py-3.5">
        <span className="icon-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
          <Wallet className="h-5 w-5" aria-hidden="true" />
        </span>
        {preview ? (
          <span className="min-w-0">
            <span className="flex items-baseline gap-2">
              <span className="text-3xl font-normal leading-none tabular-nums text-zinc-100">{preview.count}</span>
              <span className="text-[15px] font-semibold text-zinc-100">{t("coolies not paid")}</span>
            </span>
            <span className="mt-1 block text-[13px] text-zinc-500">
              {t("{n} groups", { n: preview.records })} · {t("last 60 days")}
            </span>
          </span>
        ) : (
          <Loader2 className="h-5 w-5 animate-spin text-orange-500" aria-label={t("Loading…")} />
        )}
      </div>
      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-zinc-100">{t("Mode")}</span>
        <div role="radiogroup" aria-label={t("Mode")} className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-3">
          {BILL_PAY_MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "h-11 whitespace-nowrap rounded-xl px-3 text-[15px] font-semibold transition-colors",
                mode === m ? GRADIENT : "border border-zinc-800 bg-white text-zinc-300 hover:border-orange-500/40 hover:text-orange-700"
              )}
            >
              {t(m)}
            </button>
          ))}
        </div>
      </div>
      <label className="block space-y-1.5">
        <span className="text-sm font-semibold text-zinc-100">
          {t("Remark")} <span className="font-medium text-zinc-500">({t("optional")})</span>
        </span>
        <textarea
          value={remark}
          rows={2}
          maxLength={300}
          onChange={(e) => setRemark(e.target.value)}
          className="field-box h-auto min-h-[72px] w-full resize-none rounded-2xl border-[1.5px] border-zinc-300 bg-zinc-50 px-4 py-3 text-base text-zinc-100 outline-none"
        />
      </label>
      <p className="text-sm text-zinc-400">{t("No amount now: add or change each coolie's amount later in the record (Add amount).")}</p>
      <p className="text-sm text-zinc-400">{t("Coolies still inside are not marked: only those who have gone out or left for the day.")}</p>
      {error && <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={onCancel} className="h-12 rounded-full border border-zinc-700 bg-white text-base font-semibold text-zinc-200 transition-colors hover:bg-zinc-950 disabled:opacity-60">
          {t("Cancel")}
        </button>
        <button type="button" disabled={busy || !preview || preview.count === 0} onClick={() => void run()} className={cn(BTN, GRADIENT, "px-3")}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Wallet className="h-5 w-5" aria-hidden="true" />}
          {t("Mark {n} paid", { n: preview?.count ?? 0 })}
        </button>
      </div>
    </div>
  );
}
