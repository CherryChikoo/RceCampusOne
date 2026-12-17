"use client";

/**
 * Group disable / enable on the people lists (Admin, Director, Dean).
 * - useAccountSelection: ticked rows, cleared when the filters change
 * - SelectBox: the row / page tick box
 * - SelectAllMatching: "All 15 on this page are selected · Select all 240 matching"
 * - BulkAccountsBar: floating bar with Disable / Enable / Clear once something is ticked
 * - BulkAccountsDialog: the remark (needed to disable), a clear summary, the result
 */
import { useEffect, useState } from "react";
import { Check, CheckCircle2, Loader2, Minus, ShieldOff, ShieldCheck, Users, X } from "lucide-react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { useT } from "@/components/providers/language-provider";
import { actionErrorMessage } from "@/lib/deployment";
import { setAccountsActive } from "@/server/actions/accounts-bulk";

const MAX_REMARK = 300;

/** Ticked people; cleared whenever `resetKey` (the filters) changes */
export function useAccountSelection(resetKey: string) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setSelected(new Set());
  }
  return {
    selected,
    count: selected.size,
    has: (id: string) => selected.has(id),
    toggle: (id: string) =>
      setSelected((cur) => {
        const next = new Set(cur);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    /** Tick or untick these (e.g. a whole page) */
    setMany: (ids: string[], on: boolean) =>
      setSelected((cur) => {
        const next = new Set(cur);
        for (const id of ids) {
          if (on) next.add(id);
          else next.delete(id);
        }
        return next;
      }),
    /** Exactly these (e.g. everyone matching the filters) */
    replace: (ids: string[]) => setSelected(new Set(ids)),
    clear: () => setSelected(new Set()),
  };
}

/** A 22px tick box (44px tap area) for rows and the page header */
export function SelectBox({ checked, partial = false, onChange, label }: { checked: boolean; partial?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={partial ? "mixed" : checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className="-m-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
    >
      <span
        className={cn(
          "flex h-[22px] w-[22px] items-center justify-center rounded-[7px] border transition-[background-color,border-color] duration-150",
          checked || partial
            ? "border-transparent bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_4px_10px_-4px_rgba(210,52,32,0.7)]"
            : "border-zinc-700 bg-white hover:border-orange-500/60"
        )}
      >
        {partial ? <Minus className="h-3.5 w-3.5" strokeWidth={3} /> : checked ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
      </span>
    </button>
  );
}

type Group = { success: true; ids: string[]; total: number; capped: boolean } | { error: string };

/** Under the table head when the whole page is ticked: offer everyone matching the filters */
export function SelectAllMatching({
  pageCount,
  selectedCount,
  total,
  fetchGroup,
  onPick,
}: {
  pageCount: number;
  selectedCount: number;
  total: number;
  /** Everyone matching the current filters (server) */
  fetchGroup: () => Promise<Group>;
  onPick: (ids: string[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // The group last fetched for these filters: Admins and your own login can't be selected, so the
  // group can be smaller than the list count (it still counts as everyone selected)
  const [group, setGroup] = useState<{ total: number; size: number } | null>(null);
  if (total <= pageCount || selectedCount < pageCount || pageCount === 0) return null;
  const allPicked = selectedCount >= total || (!!group && group.total === total && selectedCount >= group.size);
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-zinc-800 bg-orange-500/[0.05] px-4 py-2.5 text-sm text-zinc-300">
      {allPicked ? (
        <span className="font-medium">All {selectedCount.toLocaleString("en-IN")} matching people are selected.</span>
      ) : (
        <>
          <span>All {pageCount} on this page are selected.</span>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setNote(null);
              try {
                const res = await fetchGroup();
                if ("error" in res) setNote(res.error);
                else {
                  onPick(res.ids);
                  setGroup({ total, size: res.ids.length });
                  if (!res.capped && res.ids.length < total) setNote(`${(total - res.ids.length).toLocaleString("en-IN")} can't be selected (Admins and your own login).`);
                  if (res.capped) setNote(`The first ${res.ids.length.toLocaleString("en-IN")} were selected (at most that many at a time).`);
                }
              } catch {
                setNote("Could not select everyone. Please try again.");
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-2 font-semibold text-orange-600 hover:underline disabled:opacity-60"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Select all {total.toLocaleString("en-IN")} matching
          </button>
        </>
      )}
      {note && <span className="w-full text-center text-xs text-zinc-500">{note}</span>}
    </div>
  );
}

/** Floating bar while people are ticked */
export function BulkAccountsBar({ count, onDisable, onEnable, onClear }: { count: number; onDisable: () => void; onEnable: () => void; onClear: () => void }) {
  if (!count) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-40 flex justify-center px-3">
      <div className="pointer-events-auto flex w-full max-w-xl items-center gap-2 rounded-full border border-zinc-800 bg-white/95 p-1.5 pl-4 shadow-[0_18px_40px_-16px_rgba(16,24,40,0.35)] animate-in fade-in-0 slide-in-from-bottom-2 duration-200">
        <Users className="h-4 w-4 shrink-0 text-orange-500" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-100">{count.toLocaleString("en-IN")} selected</span>
        <Button variant="ghost" size="sm" onClick={onClear} className="h-10 px-3" aria-label="Clear selection">
          <X className="h-4 w-4" />
          <span className="hidden sm:inline">Clear</span>
        </Button>
        <Button variant="outline" size="sm" onClick={onEnable} className="h-10 px-3.5">
          <ShieldCheck className="h-4 w-4" />
          Enable
        </Button>
        <Button size="sm" onClick={onDisable} className="h-10 px-4">
          <ShieldOff className="h-4 w-4" />
          Disable
        </Button>
      </div>
    </div>
  );
}

type Done = { changed: number; already: number; skipped: number; failed: number };

/** The remark and confirmation; calls the server once for the whole group */
export function BulkAccountsDialog({
  mode,
  ids,
  groupLabel,
  onClose,
  onDone,
}: {
  /** null = closed */
  mode: "disable" | "enable" | null;
  ids: string[];
  /** e.g. "CSE · 2nd Year students" (for the summary and the Admins' notification) */
  groupLabel?: string;
  onClose: () => void;
  /** After a change: refresh the list, clear the ticks */
  onDone: () => void;
}) {
  const t = useT();
  const [remark, setRemark] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const open = mode !== null;
  useEffect(() => {
    if (!open) return;
    setRemark("");
    setSure(false);
    setError(null);
    setDone(null);
  }, [open, mode]);

  const disabling = mode === "disable";
  const n = ids.length;
  const big = n >= 20;
  const clean = remark.replace(/\s+/g, " ").trim();
  const ready = (!disabling || clean.length >= 2) && (!big || sure);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await setAccountsActive(ids, !disabling, clean, groupLabel);
      if ("error" in res) setError(res.error ?? t("Could not change the accounts."));
      else {
        setDone({ changed: res.changed, already: res.already, skipped: res.skipped, failed: res.failed ?? 0 });
        onDone();
      }
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not change the accounts. Check the connection and try again.")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={disabling ? t("Disable accounts") : t("Enable accounts")} className="max-w-lg">
      {done ? (
        <div className="flex flex-col items-center py-4 text-center animate-in fade-in-0 duration-200">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
            <CheckCircle2 className="h-7 w-7" />
          </span>
          <p className="mt-4 text-lg font-semibold text-zinc-100">
            {done.changed.toLocaleString("en-IN")} {done.changed === 1 ? "account" : "accounts"} {disabling ? "disabled" : "enabled"}
          </p>
          <p className="mt-1 max-w-sm text-sm text-zinc-400">
            {[
              done.already ? `${done.already} were already ${disabling ? "disabled" : "enabled"}` : "",
              done.skipped ? `${done.skipped} skipped (not allowed for your login)` : "",
              disabling && done.changed ? "They are signed out on every device." : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {done.failed > 0 && (
            <p role="alert" className="mt-3 max-w-sm rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
              {done.failed.toLocaleString("en-IN")} could not be changed (connection problem). Select the same group and try again: the ones already changed are skipped.
            </p>
          )}
          <Button onClick={onClose} className="mt-5 h-11 min-w-32">
            Done
          </Button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) void submit();
          }}
        >
          <div className={cn("flex items-start gap-3 rounded-2xl p-4", disabling ? "bg-red-50 ring-1 ring-inset ring-red-200" : "bg-emerald-50 ring-1 ring-inset ring-emerald-200")}>
            <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", disabling ? "bg-red-100 text-red-600" : "bg-emerald-100 text-emerald-600")}>
              {disabling ? <ShieldOff className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
            </span>
            <div className="min-w-0">
              <p className={cn("text-base font-semibold", disabling ? "text-red-700" : "text-emerald-700")}>
                {n.toLocaleString("en-IN")} {n === 1 ? "person" : "people"}
                {groupLabel ? <span className="font-normal"> · {groupLabel}</span> : null}
              </p>
              <p className={cn("mt-0.5 text-sm", disabling ? "text-red-700/80" : "text-emerald-700/80")}>
                {disabling ? "They can't sign in and are signed out on every device. Admins are told." : "They can sign in again. Admins are told."}
              </p>
            </div>
          </div>

          {error && (
            <Banner tone="error" onClose={() => setError(null)}>
              {error}
            </Banner>
          )}

          <div>
            <label htmlFor="bulk-remark" className="field-label mb-1.5 flex items-center gap-2 text-[13px] font-semibold text-zinc-300">
              {disabling ? "Remark: why are they being disabled?" : "Remark"}
              {!disabling && <span className="rounded-full bg-zinc-950 px-2 py-0.5 text-[11px] font-medium text-zinc-500">optional</span>}
            </label>
            <textarea
              id="bulk-remark"
              rows={3}
              maxLength={MAX_REMARK}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              className="min-h-[5.5rem] w-full resize-none rounded-xl border border-zinc-800 bg-[#faf8f6] px-3.5 py-3 text-[15px] leading-relaxed text-zinc-100 shadow-[inset_0_1px_2px_rgba(16,24,40,0.05)] outline-none transition-[background-color,border-color] focus:border-orange-500/50 focus:bg-white focus:ring-4 focus:ring-orange-500/10"
            />
            <p className="mt-1 text-right text-xs tabular-nums text-zinc-500">
              {remark.length}/{MAX_REMARK}
            </p>
          </div>

          {big && (
            <button
              type="button"
              role="checkbox"
              aria-checked={sure}
              onClick={() => setSure((v) => !v)}
              className="flex w-full items-center gap-3 rounded-xl px-1 py-1 text-left text-sm text-zinc-300"
            >
              <span
                className={cn(
                  "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] border",
                  sure ? "border-transparent bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white" : "border-zinc-700 bg-white"
                )}
              >
                {sure && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
              Yes, {disabling ? "disable" : "enable"} all {n.toLocaleString("en-IN")} accounts
            </button>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy} className="h-11">
              Cancel
            </Button>
            <Button type="submit" variant={disabling ? "destructive" : "success"} loading={busy} disabled={!ready} className="h-11 sm:min-w-44">
              {disabling ? `Disable ${n.toLocaleString("en-IN")}` : `Enable ${n.toLocaleString("en-IN")}`}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
