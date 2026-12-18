"use client";

/**
 * Guard PIN Book (Head Security, Admin): gate tablet set-up, each guard's
 * Set / Change PIN (with a typed remark), and the history of PIN changes.
 * PINs are never shown or kept here. Updates live on the reg:GUARD_PINS ping.
 */
import { useState } from "react";
import { ChevronRight, KeyRound, Loader2, MonitorOff, Phone, UserCheck, UserX } from "lucide-react";
import { Modal } from "@/components/ui/primitives";
import { actionErrorMessage } from "@/lib/deployment";
import { setGuardActiveByHead } from "@/server/actions/admin";
import { useT } from "@/components/providers/language-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useGateData } from "@/lib/gate-cache";
import { SearchBox } from "@/components/ui/search-box";
import { callGate } from "@/lib/gate-call";
import { cn } from "@/lib/utils";
import { formatInstant } from "./format";
import { FactList } from "./record-layout";
import { SignOutEverywhereDialog } from "@/components/users/sign-out-everywhere";
import { GateTabletPanel, SetPinButton } from "./gate-tablet-panel";
import { matchesEveryWord } from "@/lib/search/words";

const LIVE = ["reg:GUARD_PINS"];
type Book =
  | { error: string }
  | { success: true; canSet: boolean; guards: Guard[]; history: { id: string; guard: string; by: string; at: string; remark: string }[] };

type Guard = {
  id: string;
  profileId?: string;
  name: string;
  hasPin: boolean;
  active: boolean;
  canSwitch: boolean;
  disabled: { reason: string; by: string; at: string } | null;
  isHead?: boolean;
  employeeId?: string;
  email?: string;
  phone?: string;
  designation?: string;
  gate?: string;
  pinSetAt?: string | null;
  addedAt?: string;
};

/** canSignOut: the Security Supervisor can sign a guard out of every device (from the guard's details) */
export function GuardPinBook({ canSignOut = false }: { canSignOut?: boolean } = {}) {
  const t = useT();
  const { data, error, loading, reload } = useGateData<Book>("guard-pin-book", () => callGate("getGuardPinBook", [], 15_000) as Promise<Book>, LIVE);
  const problem = error ?? (data && "error" in data ? data.error : null);
  const book = data && "success" in data ? data : null;
  // Phones / tablets: one list at a time, switched by the Active / Disabled buttons (wide screens show both)
  const [view, setView] = useState<"active" | "off" | "pins">("active");
  // A guard tapped: all their details
  const [shown, setShown] = useState<Guard | null>(null);
  // Search: name, phone, employee ID or email (PIN changes: guard, who changed it, remark)
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const matches = (g: Guard) => !needle || matchesEveryWord(needle, g.name, g.phone, g.employeeId, g.email);

  const hasOff = !!book?.guards.some((g) => !g.active);
  const pinRows = (book?.history ?? []).filter((h) => matchesEveryWord(needle, h.guard, h.by, h.remark));
  const noActiveMatch = !!book && needle !== "" && !book.guards.some((g) => g.active && matches(g));
  // The Disabled list emptied (a guard enabled again): back to Active
  const tab = view === "off" && !hasOff ? "active" : view;

  return (
    <div className="space-y-5">
      <GateTabletPanel />
      {shown && <GuardDetails guard={shown} history={book?.history ?? []} onClose={() => setShown(null)} canSignOut={canSignOut} />}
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
          {/* Phones / tablets: Active | Disabled | PIN changes, one at a time (wide screens show all) */}
          <div className="space-y-2.5 lg:hidden">
            {/* PIN changed details: its own full-width button above the switch (tap again to go back to the guards) */}
            <button
              type="button"
              aria-pressed={tab === "pins"}
              onClick={() => setView((v) => (v === "pins" ? "active" : "pins"))}
              className={cn(
                "flex h-14 w-full min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border-[1.5px] px-3 text-[15px] sm:px-4 sm:text-base font-bold shadow-card transition-[background-color,color,transform] active:scale-[0.98]",
                tab === "pins" ? "border-sky-700 bg-sky-700 text-white" : "border-sky-600/60 bg-sky-50 text-sky-800 hover:bg-sky-100"
              )}
            >
              <KeyRound className="h-4 w-4 shrink-0 sm:h-5 sm:w-5" aria-hidden="true" /> <span className="min-w-0 truncate">{t("PIN changed details")}</span>
              <span className={cn("rounded-full px-1.5 text-xs tabular-nums sm:px-2 sm:text-sm", tab === "pins" ? "bg-white/25 text-white" : "bg-sky-700 text-white")}>{book.history.length}</span>
            </button>
            <div role="tablist" aria-label={t("Guards")} className="grid w-full grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-1.5 rounded-full border border-zinc-800 bg-white p-1.5 shadow-card">
              {(["active", "off"] as const).map((v) => {
                const on = tab === v;
                const n = book.guards.filter((g) => (v === "active" ? g.active : !g.active)).length;
                const Icon = v === "active" ? UserCheck : UserX;
                return (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    disabled={v === "off" && n === 0}
                    onClick={() => setView(v)}
                    className={cn(
                      "flex h-11 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[13px] font-bold transition-[background-color,color,transform] active:scale-[0.98] disabled:opacity-40 sm:text-base",
                      on ? cn(v === "active" ? "bg-emerald-600" : "bg-zinc-300", "text-white shadow-card") : v === "active" ? "text-emerald-700" : "text-zinc-400"
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0 max-[419px]:hidden sm:h-5 sm:w-5" aria-hidden="true" />
                    <span className="min-w-0 truncate">{v === "active" ? t("Active") : t("Disabled")}</span>
                    <span className={cn("shrink-0 rounded-full px-1.5 text-[11px] tabular-nums sm:px-2 sm:text-sm", on ? "bg-white/25 text-white" : v === "active" ? "bg-emerald-600 text-white" : "bg-zinc-400 text-white")}>{n}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <SearchBox value={q} onChange={setQ} placeholder={tab === "pins" ? t("Search PIN changes…") : t("Search guards…")} />
          <Card className={cn(tab !== "active" && "max-lg:hidden")}>
            <CardContent className="space-y-2 p-4 sm:p-5">
              <p className="text-lg font-semibold text-zinc-100">{t("Active guards")}</p>
              {book.guards.length === 0 || noActiveMatch ? (
                <p className="text-base text-zinc-400">{t(noActiveMatch ? "No guards match your search" : "No guards found")}</p>
              ) : (
                book.guards
                  .filter((g) => g.active && matches(g))
                  .map((g) => (
                    <div key={g.id} className="flex flex-col gap-2.5 rounded-2xl border border-zinc-800 bg-white px-4 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:py-2.5">
                      {/* Active: a green dot before the name. Phones: the full name on its own line, the buttons under it */}
                      <button
                        type="button"
                        onClick={() => setShown(g)}
                        className="-my-1 flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl text-left sm:flex-1"
                      >
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                        <span className="min-w-0 break-words text-base font-semibold text-zinc-100 underline-offset-4 hover:underline sm:truncate">{g.name}</span>
                        {g.isHead && <span className="shrink-0 rounded-full bg-orange-500/10 px-2 py-0.5 text-xs font-bold text-[#b4321f]">{t("Head")}</span>}
                        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
                      </button>
                      <div className="flex flex-wrap items-center gap-2 max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center sm:shrink-0 sm:flex-nowrap">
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
            <Card className={cn(tab !== "off" && "max-lg:hidden")}>
              <CardContent className="space-y-2 p-4 sm:p-5">
                <p className="text-lg font-semibold text-zinc-100">{t("Disabled guards")}</p>
                {book.guards
                  .filter((g) => !g.active && matches(g))
                  .map((g) => (
                    <div key={g.id} className="space-y-3 rounded-2xl border border-dashed border-zinc-600 bg-zinc-950 p-3.5 sm:p-4">
                      {/* Full name (never cut) and the Disabled tag; tap for every detail */}
                      <button type="button" onClick={() => setShown(g)} className="flex w-full items-start gap-2.5 text-left">
                        <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-zinc-500" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-base font-bold text-zinc-300">{g.name}</span>
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs font-bold text-zinc-300">
                            <UserX className="h-3.5 w-3.5" aria-hidden="true" /> {t("Disabled")}
                          </span>
                        </span>
                        <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-zinc-500" aria-hidden="true" />
                      </button>
                      {/* Why, who and when; then the guard's contact */}
                      <dl className="divide-y divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800 bg-white text-base">
                        <div className="px-3.5 py-2.5">
                          <dt className="text-sm font-semibold text-zinc-400">{t("Reason")}</dt>
                          <dd className="whitespace-pre-wrap break-words font-bold text-zinc-100">{g.disabled?.reason || t("No reason was written")}</dd>
                        </div>
                        {g.disabled && (
                          <div className="px-3.5 py-2.5">
                            <dt className="text-sm font-semibold text-zinc-400">{t("Disabled by")}</dt>
                            <dd className="break-words font-semibold text-zinc-100">
                              {g.disabled.by}
                              {g.disabled.at ? <span className="text-zinc-400"> · {formatInstant(g.disabled.at)}</span> : null}
                            </dd>
                          </div>
                        )}
                        {(g.employeeId || g.phone) && (
                          <div className="flex flex-wrap gap-x-6 gap-y-1 px-3.5 py-2.5">
                            {g.employeeId && (
                              <div>
                                <dt className="text-sm font-semibold text-zinc-400">{t("Employee ID")}</dt>
                                <dd className="font-semibold text-zinc-100">{g.employeeId}</dd>
                              </div>
                            )}
                            {g.phone && (
                              <div>
                                <dt className="text-sm font-semibold text-zinc-400">{t("Phone")}</dt>
                                <dd>
                                  <a href={`tel:${g.phone}`} className="font-bold tabular-nums text-sky-700 hover:underline">{g.phone}</a>
                                </dd>
                              </div>
                            )}
                          </div>
                        )}
                      </dl>
                      <div className="flex flex-wrap gap-2 max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center">
                        <button
                          type="button"
                          onClick={() => setShown(g)}
                          className="inline-flex h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] border-zinc-700 bg-white px-4 text-sm font-bold text-zinc-200 hover:bg-zinc-950"
                        >
                          {t("All details")} <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {g.canSwitch && <GuardSwitchButton staffId={g.id} name={g.name} active={false} onDone={() => void reload()} />}
                      </div>
                    </div>
                  ))}
              </CardContent>
            </Card>
          )}
          <Card className={cn(tab !== "pins" && "max-lg:hidden")}>
            <CardContent className="space-y-2 p-4 sm:p-5">
              <p className="text-lg font-semibold text-zinc-100">{t("PIN changed details")}</p>
              {pinRows.length === 0 ? (
                <p className="text-base text-zinc-400">{t(needle ? "No PIN changes match your search" : "No PIN changes yet")}</p>
              ) : (
                pinRows.map((h) => {
                  // Tapping a change opens that guard's details
                  const who = book.guards.find((g) => g.name.trim().toLowerCase() === h.guard.trim().toLowerCase());
                  const Row = who ? "button" : "div";
                  return (
                    <Row
                      key={h.id}
                      {...(who ? { type: "button" as const, onClick: () => setShown(who) } : {})}
                      className={cn("block w-full rounded-2xl bg-zinc-950 px-4 py-3 text-left", who && "transition-colors hover:bg-zinc-800/60 active:scale-[0.99]")}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <p className="flex items-center gap-1 text-base font-semibold text-zinc-100">
                          {h.guard}
                          {who && <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />}
                        </p>
                        <p className="text-sm text-zinc-400">{formatInstant(h.at)}</p>
                      </div>
                      <p className="text-sm text-zinc-300">{t("Changed by")}: {h.by}</p>
                      <p className="whitespace-pre-wrap break-words text-base text-zinc-100">{h.remark === "Changed by the guard" ? t(h.remark) : h.remark}</p>
                    </Row>
                  );
                })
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
            ? "inline-flex h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-red-700 px-3.5 text-sm font-bold text-white shadow-sm hover:bg-red-800"
            : "inline-flex h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-700 px-3.5 text-sm font-bold text-white hover:bg-emerald-800"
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

/** A guard tapped: everything about them (and their PIN changes) */
function GuardDetails({ guard: g, history, onClose, canSignOut }: { guard: Guard; history: { id: string; guard: string; by: string; at: string; remark: string }[]; onClose: () => void; canSignOut?: boolean }) {
  const t = useT();
  const [signOutId, setSignOutId] = useState<string | null>(null);
  const pins = history.filter((h) => h.guard.trim().toLowerCase() === g.name.trim().toLowerCase());
  return (
    <Modal open onClose={onClose} title={g.name} className="max-w-xl">
      <div className="space-y-4">
        <FactList
          facts={[
            { label: t("Role"), value: g.isHead ? t("Head Security") : t("Security guard"), tone: "pill" },
            { label: t("Account"), value: g.active ? t("Active") : t("Disabled"), tone: g.active ? "good" : "warn" },
            { label: t("Employee ID"), value: g.employeeId || "" },
            {
              label: t("Phone"),
              value: g.phone ? (
                <a href={`tel:${g.phone}`} className="inline-flex items-center gap-1.5 font-bold text-sky-700 hover:underline">
                  <Phone className="h-4 w-4" aria-hidden="true" /> {g.phone}
                </a>
              ) : (
                ""
              ),
            },
            { label: t("Email"), value: g.email ? <span className="break-all">{g.email}</span> : "" },
            { label: t("Designation"), value: g.designation || "" },
            { label: t("Gate"), value: g.gate || "" },
            { label: t("Gate tablet PIN"), value: g.hasPin ? (g.pinSetAt ? t("Set · {time}", { time: formatInstant(g.pinSetAt) }) : t("Set")) : t("Not set"), tone: g.hasPin ? "good" : "warn" },
            { label: t("Added"), value: g.addedAt ? formatInstant(g.addedAt) : "" },
            ...(g.disabled
              ? [
                  { label: t("Disabled by"), value: `${g.disabled.by}${g.disabled.at ? ` · ${formatInstant(g.disabled.at)}` : ""}` },
                  { label: t("Reason"), value: g.disabled.reason || t("No reason was written"), wide: true },
                ]
              : []),
          ]}
        />
        {pins.length > 0 && (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-lg font-bold text-zinc-100">
              <KeyRound className="h-5 w-5 text-sky-700" aria-hidden="true" /> {t("PIN changes")}
            </p>
            <ul className="space-y-2">
              {pins.map((h) => (
                <li key={h.id} className="rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3">
                  <p className="text-sm font-semibold text-zinc-400">
                    {formatInstant(h.at)} · {t("Changed by")}: {h.by}
                  </p>
                  {h.remark && <p className="mt-1 break-words text-base text-zinc-100">{h.remark}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {canSignOut && g.profileId && (
          <>
            <button
              type="button"
              onClick={() => setSignOutId(g.profileId ?? null)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-[1.5px] border-zinc-700 bg-white text-base font-bold text-zinc-100 transition-colors hover:bg-zinc-950 active:scale-[0.99]"
            >
              <MonitorOff className="h-5 w-5" aria-hidden="true" />
              {t("Sign out of every device")}
            </button>
            <SignOutEverywhereDialog profileId={signOutId} name={g.name} onClose={() => setSignOutId(null)} />
          </>
        )}
      </div>
    </Modal>
  );
}
