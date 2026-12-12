"use client";

/**
 * Guard PIN Book (Head Security, Admin): gate tablet set-up, each guard's
 * Set / Change PIN (with a typed remark), and the history of PIN changes.
 * PINs are never shown or kept here. Updates live on the reg:GUARD_PINS ping.
 */
import { useState } from "react";
import { ChevronDown, Loader2, UserCheck, UserX } from "lucide-react";
import { Modal } from "@/components/ui/primitives";
import { actionErrorMessage } from "@/lib/deployment";
import { setGuardActiveByHead } from "@/server/actions/admin";
import { useT } from "@/components/providers/language-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useGateData } from "@/lib/gate-cache";
import { cn } from "@/lib/utils";
import { getGuardPinBook } from "@/server/actions/gate-tablet";
import { formatInstant } from "./format";
import { GateTabletPanel, SetPinButton } from "./gate-tablet-panel";

const LIVE = ["reg:GUARD_PINS"];
type Book =
  | { error: string }
  | { success: true; canSet: boolean; guards: { id: string; name: string; hasPin: boolean; active: boolean; canSwitch: boolean; disabled: { reason: string; by: string; at: string } | null }[]; history: { id: string; guard: string; by: string; at: string; remark: string }[] };

export function GuardPinBook() {
  const t = useT();
  const { data, error, loading, reload } = useGateData<Book>("guard-pin-book", () => getGuardPinBook() as Promise<Book>, LIVE);
  const problem = error ?? (data && "error" in data ? data.error : null);
  const book = data && "success" in data ? data : null;
  // A disabled guard tapped open: why they were switched off
  const [openOff, setOpenOff] = useState<string | null>(null);
  // Phones / tablets: one list at a time, switched by the Active / Disabled buttons (wide screens show both)
  const [view, setView] = useState<"active" | "off">("active");

  return (
    <div className="space-y-5">
      <GateTabletPanel />
      {loading && !book && !problem ? (
        <div className="flex justify-center py-8">
          <Loader2 className="h-7 w-7 animate-spin text-orange-500" />
        </div>
      ) : problem && !book ? (
        <Card>
          <CardContent className="space-y-3 p-4 sm:p-5">
            <p role="alert" className="text-base font-semibold text-red-600">{t(problem)}</p>
            <Button type="button" variant="outline" className="h-12" onClick={() => void reload()}>
              {t("Try again")}
            </Button>
          </CardContent>
        </Card>
      ) : book ? (
        <>
          {book.guards.some((g) => !g.active) && (
            <div role="tablist" aria-label={t("Guards")} className="grid grid-cols-2 gap-2 rounded-full border border-zinc-800 bg-white p-1.5 shadow-card lg:hidden">
              {(["active", "off"] as const).map((v) => {
                const on = view === v;
                const n = book.guards.filter((g) => (v === "active" ? g.active : !g.active)).length;
                return (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => setView(v)}
                    className={cn(
                      "flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full text-base font-bold transition-[background-color,color,transform] active:scale-[0.98]",
                      on ? (v === "active" ? "bg-emerald-600 text-white shadow-card" : "bg-zinc-300 text-white shadow-card") : v === "active" ? "text-emerald-700" : "text-zinc-400"
                    )}
                  >
                    {v === "active" ? <UserCheck className="h-5 w-5" aria-hidden="true" /> : <UserX className="h-5 w-5" aria-hidden="true" />}
                    {v === "active" ? t("Active") : t("Disabled")}
                    <span className={cn("rounded-full px-2 text-sm tabular-nums", on ? "bg-white/25 text-white" : v === "active" ? "bg-emerald-600 text-white" : "bg-zinc-400 text-white")}>{n}</span>
                  </button>
                );
              })}
            </div>
          )}
          <Card className={cn(view !== "active" && book.guards.some((g) => !g.active) && "max-lg:hidden")}>
            <CardContent className="space-y-2 p-4 sm:p-5">
              <p className="text-lg font-semibold text-zinc-100">{t("Active guards")}</p>
              {book.guards.length === 0 ? (
                <p className="text-base text-zinc-400">{t("No guards found")}</p>
              ) : (
                book.guards
                  .filter((g) => g.active)
                  .map((g) => (
                    <div key={g.id} className="flex flex-col gap-2.5 rounded-2xl border border-zinc-800 bg-white px-4 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:py-2.5">
                      {/* Active: a green dot before the name. Phones: the full name on its own line, the buttons under it */}
                      <span className="flex min-w-0 items-center gap-2.5 sm:flex-1">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                        <span className="break-words text-base font-semibold text-zinc-100 sm:truncate">{g.name}</span>
                      </span>
                      <div className="flex items-center gap-2 max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center sm:shrink-0">
                        <SetPinButton staffId={g.id} name={g.name} hasPin={g.hasPin} onDone={() => void reload()} />
                        {g.canSwitch && <GuardSwitchButton staffId={g.id} name={g.name} active onDone={() => void reload()} />}
                      </div>
                    </div>
                  ))
              )}
            </CardContent>
          </Card>
          {/* Guards whose account is off (resigned, left): Enable brings them back */}
          {book.guards.some((g) => !g.active) && (
            <Card className={cn(view !== "off" && "max-lg:hidden")}>
              <CardContent className="space-y-2 p-4 sm:p-5">
                <p className="text-lg font-semibold text-zinc-100">{t("Disabled guards")}</p>
                {book.guards
                  .filter((g) => !g.active)
                  .map((g) => (
                    <div key={g.id} className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-950">
                      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                        {/* Faded name; tap it to see why the guard was disabled */}
                        <button
                          type="button"
                          onClick={() => setOpenOff((cur) => (cur === g.id ? null : g.id))}
                          aria-expanded={openOff === g.id}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span className="flex min-w-0 items-center gap-2.5 opacity-55">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-zinc-500" aria-hidden="true" />
                            <span className="truncate text-base font-medium text-zinc-500 line-through decoration-zinc-500">{g.name}</span>
                            <span className="shrink-0 rounded-full bg-zinc-800 px-2 py-0.5 text-xs font-semibold text-zinc-400">{t("Disabled")}</span>
                          </span>
                          <ChevronDown className={cn("h-4 w-4 shrink-0 text-zinc-500 transition-transform", openOff === g.id && "rotate-180")} aria-hidden="true" />
                        </button>
                        {g.canSwitch && <GuardSwitchButton staffId={g.id} name={g.name} active={false} onDone={() => void reload()} />}
                      </div>
                      {openOff === g.id && (
                        <div className="mx-3 mb-3 space-y-1 rounded-xl border border-zinc-800 bg-white px-3.5 py-3 animate-in fade-in-0 duration-150">
                          <p className="text-sm font-semibold text-zinc-500">{t("Reason")}</p>
                          <p className="whitespace-pre-wrap break-words text-base font-semibold text-zinc-100">{g.disabled?.reason || t("No reason was written")}</p>
                          {g.disabled && (
                            <p className="text-sm text-zinc-500">
                              {t("Disabled by")} {g.disabled.by}
                              {g.disabled.at ? ` · ${formatInstant(g.disabled.at)}` : ""}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="space-y-2 p-4 sm:p-5">
              <p className="text-lg font-semibold text-zinc-100">{t("PIN changes")}</p>
              {book.history.length === 0 ? (
                <p className="text-base text-zinc-400">{t("No PIN changes yet")}</p>
              ) : (
                book.history.map((h) => (
                  <div key={h.id} className="rounded-2xl bg-zinc-950 px-4 py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <p className="text-base font-semibold text-zinc-100">{h.guard}</p>
                      <p className="text-sm text-zinc-400">{formatInstant(h.at)}</p>
                    </div>
                    <p className="text-sm text-zinc-300">{t("Changed by")}: {h.by}</p>
                    <p className="whitespace-pre-wrap break-words text-base text-zinc-100">{h.remark === "Changed by the guard" ? t(h.remark) : h.remark}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}

/** Disable (with the reason, e.g. "Resigned") or enable one guard's account */
function GuardSwitchButton({ staffId, name, active, onDone }: { staffId: string; name: string; active: boolean; onDone: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    if (active && reason.trim().length < 2) return setError(t("Enter the reason for disabling this account."));
    setBusy(true);
    try {
      const res: any = await setGuardActiveByHead(staffId, !active, reason);
      if (res?.error) setError(t(res.error));
      else {
        setOpen(false);
        setReason("");
        onDone();
      }
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not save. Please try again.")));
    }
    setBusy(false);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className={
          active
            ? "inline-flex h-11 items-center gap-1.5 rounded-full bg-red-700 px-3.5 text-sm font-bold text-white shadow-sm hover:bg-red-800"
            : "inline-flex h-11 items-center gap-1.5 rounded-full bg-emerald-700 px-3.5 text-sm font-bold text-white hover:bg-emerald-800"
        }
      >
        {active ? <UserX className="h-4 w-4" aria-hidden="true" /> : <UserCheck className="h-4 w-4" aria-hidden="true" />}
        {active ? t("Disable") : t("Enable")}
      </button>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={name} className="max-w-md">
        <div className="space-y-4">
          <p className="text-base text-zinc-300">
            {active
              ? t("Their account will be switched off: they cannot sign in with the email or the gate tablet PIN, and they are signed out now. Their records are kept.")
              : t("Their account will be switched on again: they can sign in as before.")}
          </p>
          {active && (
            <label className="block space-y-1.5">
              <span className="text-base font-bold text-zinc-100">{t("Reason")} *</span>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={300}
                rows={3}
                className="w-full rounded-2xl border-[1.5px] border-zinc-600 bg-white px-4 py-3 text-base text-zinc-100 outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
              />
            </label>
          )}
          {error && (
            <p role="alert" data-keep className="rounded-2xl border-2 border-red-500/40 bg-red-50 px-4 py-3 text-base font-bold text-red-700">
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void save()}
            className={
              (active ? "bg-red-700 hover:bg-red-800" : "bg-emerald-700 hover:bg-emerald-800") +
              " flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-lg font-bold text-white disabled:opacity-70"
            }
          >
            {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
            {active ? t("Disable account") : t("Enable account")}
          </button>
        </div>
      </Modal>
    </>
  );
}
