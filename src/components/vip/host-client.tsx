"use client";

/**
 * VIP guests — the host's page (Directors, Deans, Admin, and staff Admin allowed).
 * Add a guest before the visit or after the meeting (date, time, how long); Security sees
 * them at once in the VIP register. Mark the guest as left when they go; cancel a visit
 * that has not started. Admin also chooses who else can add VIP guests.
 */
import { useEffect, useState } from "react";
import { Ban, CalendarClock, Car, Clock, Crown, LogOut, Pencil, Phone, Plus, Target, UserPlus, Users, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { PagerBar } from "@/components/ui/pager-bar";
import { Modal } from "@/components/ui/primitives";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { SearchBox } from "@/components/ui/search-box";
import { SlideTabs } from "@/components/ui/slide-tabs";
import { Time12Input } from "@/components/ui/time-field";
import { useDebounced } from "@/hooks/use-paged-list";
import { forgetGateData, useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { istDateString } from "@/lib/time/ist";
import { cn } from "@/lib/utils";
import { VIP_DURATIONS, durationLabel, vipEndsAt, vipRef, vipStatus, type VipGuest, type VipGuestInput } from "@/lib/vip/shared";
import type { VipAccessPerson } from "@/server/actions/vip";
import { useMinuteNow, vipTime, vipWhen } from "./time";

type ListResult = { error: string } | { success: true; guests: VipGuest[]; total: number; page: number; pageSize: number };
type Done = { error: string } | { success: true };

const LABEL = "field-label mb-1.5 block text-sm font-medium text-zinc-300";
const FIELD =
  "h-11 w-full rounded-xl border border-zinc-800 bg-white px-3.5 text-[15px] text-zinc-100 outline-none transition-colors focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10";

/** The gold crown badge used for VIP on the portal */
function CrownBadge({ className }: { className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#fbf1d6] to-[#f1dfae] text-[#9a6b00] ring-1 ring-inset ring-[#d9b45a]/50", className)}>
      <Crown className="h-1/2 w-1/2" strokeWidth={1.8} />
    </span>
  );
}

export function HostStatusChip({ g, now }: { g: VipGuest; now: number }) {
  const t = useT();
  const s = vipStatus(g, now);
  const [label, cls] =
    s === "INSIDE"
      ? [t("Inside"), "bg-[#f6e7bd] text-[#7a5600]"]
      : s === "OVERTIME"
      ? [t("Over time"), "bg-red-50 text-red-600 ring-1 ring-inset ring-red-200"]
      : s === "EXPECTED"
      ? [t("Expected"), "bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200"]
      : s === "LEFT"
      ? [`${t("Left")} ${vipTime(g.leftAt!)}`, "bg-zinc-950 text-zinc-400"]
      : [t("Cancelled"), "bg-zinc-950 text-zinc-500 line-through"];
  return <span className={cn("inline-flex h-7 items-center rounded-full px-3 text-xs font-semibold whitespace-nowrap", cls)}>{label}</span>;
}

function Fact({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-zinc-400">
      <span className="shrink-0 text-[#b08a2e]">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

function GuestCard({
  g,
  now,
  onEdit,
  onLeft,
  onCancel,
}: {
  g: VipGuest;
  now: number;
  onEdit?: () => void;
  onLeft?: () => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const s = vipStatus(g, now);
  const open = s !== "LEFT" && s !== "CANCELLED";
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <CrownBadge className="h-12 w-12" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold tracking-wider text-[#9a6b00]">{vipRef(g.ref)}</span>
            <HostStatusChip g={g} now={now} />
          </div>
          <p className="mt-1 truncate text-lg font-semibold text-zinc-100">{g.guestName}</p>
          <p className="truncate text-sm text-zinc-400">{[g.designation, g.organisation].filter(Boolean).join(" · ")}</p>
          <div className="mt-3 grid grid-cols-1 gap-x-5 gap-y-1.5 sm:grid-cols-2">
            <Fact icon={<CalendarClock className="h-4 w-4" />}>
              {vipWhen(g.visitAt)} – {vipTime(new Date(vipEndsAt(g)).toISOString())} · {t(durationLabel(g.durationMin))}
            </Fact>
            <Fact icon={<Users className="h-4 w-4" />}>
              {g.people} {t(g.people === 1 ? "person" : "people")}
            </Fact>
            <Fact icon={<Target className="h-4 w-4" />}>{g.purpose}</Fact>
            {g.vehicleNo && <Fact icon={<Car className="h-4 w-4" />}>{g.vehicleNo}</Fact>}
            {g.phone && <Fact icon={<Phone className="h-4 w-4" />}>{g.phone}</Fact>}
          </div>
          {g.notes && <p className="mt-2 text-sm text-zinc-500">{g.notes}</p>}
        </div>
      </div>
      {open && (onLeft || onEdit || onCancel) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-900 pt-4">
          {s !== "EXPECTED" && onLeft && (
            <Button onClick={onLeft} className="h-11 flex-1 sm:flex-none">
              <LogOut className="h-4 w-4" />
              {t("Mark guest left")}
            </Button>
          )}
          {onEdit && (
            <Button variant="outline" onClick={onEdit} className="h-11 flex-1 sm:flex-none">
              <Pencil className="h-4 w-4" />
              {t("Edit")}
            </Button>
          )}
          {s === "EXPECTED" && onCancel && (
            <Button variant="ghost" onClick={onCancel} className="h-11 flex-1 sm:flex-none text-red-600 hover:bg-red-50 hover:text-red-700">
              <Ban className="h-4 w-4" />
              {t("Cancel visit")}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

// ── The add / edit form ─────────────────────────────────────────────────

const istHm = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date(iso));

function nowHm(): string {
  const ist = new Date(Date.now() + 330 * 60_000);
  const mins = Math.floor((ist.getUTCHours() * 60 + ist.getUTCMinutes()) / 5) * 5;
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

function blank(): VipGuestInput {
  return { guestName: "", designation: "", organisation: "", phone: "", people: 1, purpose: "", vehicleNo: "", notes: "", date: istDateString(), time: nowHm(), durationMin: 60 };
}

function fromGuest(g: VipGuest): VipGuestInput {
  return {
    guestName: g.guestName,
    designation: g.designation,
    organisation: g.organisation ?? "",
    phone: g.phone ?? "",
    people: g.people,
    purpose: g.purpose,
    vehicleNo: g.vehicleNo ?? "",
    notes: g.notes ?? "",
    date: istDateString(new Date(g.visitAt)),
    time: istHm(g.visitAt),
    durationMin: g.durationMin,
  };
}

function GuestForm({ editing, open, onClose, onSaved }: { editing: VipGuest | null; open: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const t = useT();
  const [f, setF] = useState<VipGuestInput>(blank);
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  // Each time the form opens: fresh, or this guest's details
  if (seen.open !== open || seen.id !== (editing?.id ?? null)) {
    setSeen({ open, id: editing?.id ?? null });
    if (open) {
      const start = editing ? fromGuest(editing) : blank();
      setF(start);
      setCustom(!(VIP_DURATIONS as readonly number[]).includes(start.durationMin));
      setError(null);
    }
  }
  const set = <K extends keyof VipGuestInput>(k: K, v: VipGuestInput[K]) => setF((cur) => ({ ...cur, [k]: v }));
  const hours = Math.floor(f.durationMin / 60);
  const mins = f.durationMin % 60;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = (await callGate("saveVipGuest", editing ? [f, editing.id] : [f], 15_000)) as Done;
      if ("error" in res) setError(res.error);
      else onSaved(editing ? t("Changes saved. Security sees them now.") : t("VIP guest added. Security sees the details now."));
    } catch {
      setError(t("Could not save. Check the connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const minDate = istDateString(new Date(Date.now() - 7 * 86_400_000));
  const maxDate = istDateString(new Date(Date.now() + 90 * 86_400_000));

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={editing ? t("Edit VIP guest") : t("Add VIP guest")} className="max-w-2xl" scrollTopKey={error ?? ""}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-5"
      >
        {error && <Banner tone="error" onClose={() => setError(null)}>{error}</Banner>}

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="vip-name" className={LABEL}>{t("Guest name")}</label>
            <input id="vip-name" required maxLength={80} value={f.guestName} onChange={(e) => set("guestName", e.target.value)} className={FIELD} autoComplete="off" />
          </div>
          <div>
            <label htmlFor="vip-desig" className={LABEL}>{t("Designation")}</label>
            <input id="vip-desig" required maxLength={80} value={f.designation} onChange={(e) => set("designation", e.target.value)} className={FIELD} autoComplete="off" />
          </div>
          <div>
            <label htmlFor="vip-org" className={LABEL}>
              {t("Organisation")} <span className="font-normal text-zinc-500">({t("optional")})</span>
            </label>
            <input id="vip-org" maxLength={100} value={f.organisation} onChange={(e) => set("organisation", e.target.value)} className={FIELD} autoComplete="off" />
          </div>
          <div>
            <label htmlFor="vip-phone" className={LABEL}>
              {t("Mobile")} <span className="font-normal text-zinc-500">({t("optional")})</span>
            </label>
            <input id="vip-phone" inputMode="tel" maxLength={14} value={f.phone} onChange={(e) => set("phone", e.target.value)} className={FIELD} autoComplete="off" />
          </div>
          <div>
            <span className={LABEL}>{t("Number of people")}</span>
            <div className="flex h-11 items-center gap-2">
              <button type="button" aria-label={t("Fewer")} onClick={() => set("people", Math.max(1, f.people - 1))} className="h-11 w-11 rounded-xl border border-zinc-800 bg-white text-lg text-zinc-200 hover:border-orange-500/40">−</button>
              <span className="w-12 text-center text-lg font-semibold tabular-nums text-zinc-100">{f.people}</span>
              <button type="button" aria-label={t("More")} onClick={() => set("people", Math.min(50, f.people + 1))} className="h-11 w-11 rounded-xl border border-zinc-800 bg-white text-lg text-zinc-200 hover:border-orange-500/40">+</button>
            </div>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="vip-purpose" className={LABEL}>{t("Purpose of visit")}</label>
            <input id="vip-purpose" required maxLength={200} value={f.purpose} onChange={(e) => set("purpose", e.target.value)} className={FIELD} autoComplete="off" />
          </div>
          <div>
            <label htmlFor="vip-vehicle" className={LABEL}>
              {t("Vehicle number")} <span className="font-normal text-zinc-500">({t("optional")})</span>
            </label>
            <input id="vip-vehicle" maxLength={20} value={f.vehicleNo} onChange={(e) => set("vehicleNo", e.target.value.toUpperCase())} className={cn(FIELD, "uppercase")} autoComplete="off" />
          </div>
        </section>

        <section className="space-y-4 rounded-2xl border border-[#e6cf91]/60 bg-[#fdf8ea] p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#7a5600]">
            <Clock className="h-4 w-4" />
            {t("When and how long")}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className={LABEL}>{t("Date")}</span>
              <DateField value={f.date} min={minDate} max={maxDate} onChange={(e) => set("date", e.target.value)} aria-label={t("Date")} />
            </div>
            <div>
              <span className={LABEL}>{t("Time")}</span>
              <Time12Input value={f.time} onChange={(v) => set("time", v)} required />
            </div>
          </div>
          <div>
            <span className={LABEL}>{t("Duration")}</span>
            <div className="flex flex-wrap gap-2">
              {VIP_DURATIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={!custom && f.durationMin === d}
                  onClick={() => {
                    setCustom(false);
                    set("durationMin", d);
                  }}
                  className={cn(
                    "h-11 rounded-full border px-4 text-sm font-semibold transition-colors",
                    !custom && f.durationMin === d ? "border-transparent bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white" : "border-zinc-800 bg-white text-zinc-300 hover:border-orange-500/40"
                  )}
                >
                  {t(durationLabel(d))}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={custom}
                onClick={() => setCustom(true)}
                className={cn(
                  "h-11 rounded-full border px-4 text-sm font-semibold transition-colors",
                  custom ? "border-transparent bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white" : "border-zinc-800 bg-white text-zinc-300 hover:border-orange-500/40"
                )}
              >
                {t("Custom")}
              </button>
            </div>
            {custom && (
              <div className="mt-3 flex items-center gap-2">
                <select aria-label={t("Hours")} value={hours} onChange={(e) => set("durationMin", Math.min(720, Math.max(15, Number(e.target.value) * 60 + mins)))} className={cn(FIELD, "w-28")}>
                  {Array.from({ length: 13 }, (_, h) => (
                    <option key={h} value={h}>{h} {t("hr")}</option>
                  ))}
                </select>
                <select aria-label={t("Minutes")} value={mins} onChange={(e) => set("durationMin", Math.min(720, Math.max(15, hours * 60 + Number(e.target.value))))} className={cn(FIELD, "w-28")}>
                  {[0, 15, 30, 45].map((m) => (
                    <option key={m} value={m}>{m} {t("min")}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </section>

        <div>
          <label htmlFor="vip-notes" className={LABEL}>
            {t("Notes for Security")} <span className="font-normal text-zinc-500">({t("optional")})</span>
          </label>
          <textarea id="vip-notes" rows={2} maxLength={300} value={f.notes} onChange={(e) => set("notes", e.target.value)} className={cn(FIELD, "h-auto min-h-[4.5rem] py-2.5")} />
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy} className="h-11">
            {t("Close")}
          </Button>
          <Button type="submit" loading={busy} className="h-11 sm:min-w-44">
            {editing ? t("Save changes") : t("Add VIP guest")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ── Admin: who else can add VIP guests ──────────────────────────────────

function AccessCard() {
  const t = useT();
  const list = useGateData<{ error: string } | { success: true; people: VipAccessPerson[] }>("vip-access-list", () => callGate("getVipAccessList", [], 15_000) as never, []);
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const found = useGateData<{ error: string } | { success: true; people: VipAccessPerson[] }>(
    needle.trim() ? `vip-candidates|${needle.trim()}` : null,
    () => callGate("searchVipCandidates", [needle.trim()], 15_000) as never,
    []
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const people = list.data && "success" in list.data ? list.data.people : [];
  const options = found.data && "success" in found.data ? found.data.people : [];

  const change = async (id: string, on: boolean) => {
    setBusy(id);
    setError(null);
    try {
      const res = (await callGate("setVipAccess", [id, on], 15_000)) as Done;
      if ("error" in res) setError(res.error);
      else {
        if (on) setQ("");
        await Promise.all([list.reload(), found.reload()]);
      }
    } catch {
      setError(t("Could not save. Check the connection and try again."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 text-orange-500">
          <UserPlus className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-base font-semibold text-zinc-100">{t("Who can add VIP guests")}</p>
          <p className="text-sm text-zinc-400">{t("Directors, Deans and Admin always can. Allow other staff here.")}</p>
        </div>
      </div>
      {error && <Banner tone="error" onClose={() => setError(null)} className="mt-3">{error}</Banner>}
      <div className="mt-4">
        <SearchBox value={q} onChange={setQ} placeholder={t("Search staff by name or email…")} />
        {needle.trim() && (
          <ul className="mt-2 divide-y divide-zinc-900 overflow-hidden rounded-2xl border border-zinc-800 bg-white">
            {found.loading && !options.length ? (
              <li className="px-4 py-3 text-sm text-zinc-500">{t("Searching…")}</li>
            ) : options.length === 0 ? (
              <li className="px-4 py-3 text-sm text-zinc-500">{t("No staff found")}</li>
            ) : (
              options.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-zinc-100">{p.name}</span>
                    <span className="block truncate text-xs text-zinc-500">{p.title}</span>
                  </span>
                  <Button size="sm" variant="outline" loading={busy === p.id} onClick={() => void change(p.id, true)} className="h-9">
                    <Plus className="h-3.5 w-3.5" />
                    {t("Allow")}
                  </Button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
      {people.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2">
          {people.map((p) => (
            <li key={p.id} className="inline-flex h-10 max-w-full items-center gap-2 rounded-full border border-[#e6cf91] bg-[#fdf8ea] pl-4 pr-1.5 text-sm">
              <span className="min-w-0 truncate font-semibold text-zinc-100">{p.name}</span>
              {p.title && <span className="hidden truncate text-zinc-500 sm:inline">· {p.title}</span>}
              <button
                type="button"
                aria-label={`${t("Remove")} ${p.name}`}
                disabled={busy === p.id}
                onClick={() => void change(p.id, false)}
                className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-500 hover:bg-white hover:text-red-600 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ── The page ────────────────────────────────────────────────────────────

export function VipHostPage({ manage, canAdd = true }: { manage: boolean; canAdd?: boolean }) {
  const t = useT();
  const now = useMinuteNow();
  const [tab, setTab] = useState<"OPEN" | "HISTORY">("OPEN");
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useGateData<ListResult>(
    `vip-mine|${tab}|${tab === "HISTORY" ? page : 1}`,
    () => callGate("getMyVipGuests", [tab, page], 15_000) as Promise<ListResult>,
    []
  );
  const res = data && "success" in data ? data : null;
  const problem = error ?? (data && "error" in data ? data.error : null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<VipGuest | null>(null);
  const [ask, setAsk] = useState<{ g: VipGuest; kind: "left" | "cancel" } | null>(null);
  const [note, setNote] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!note || note.tone !== "success") return;
    const id = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(id);
  }, [note]);

  const close = async (g: VipGuest, kind: "left" | "cancel") => {
    try {
      const res = (await callGate(kind === "left" ? "markVipLeft" : "cancelVipGuest", [g.id], 15_000)) as Done;
      if ("error" in res) setNote({ tone: "error", text: res.error });
      else {
        setNote({ tone: "success", text: kind === "left" ? `${g.guestName} ${t("marked as left.")}` : t("Visit cancelled.") });
        forgetGateData("vip-mine|");
      }
    } catch {
      setNote({ tone: "error", text: t("Could not save. Check the connection and try again.") });
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-10">
      {/* Phones: title, then a full-width button; tablets and up: the button sits at the right */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3 sm:flex-1 sm:items-center">
          <CrownBadge className="h-11 w-11 sm:h-12 sm:w-12" />
          <div className="min-w-0">
            <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("VIP guests")}</h1>
            <p className="max-w-xl text-sm leading-snug text-zinc-400">{t("Security lets your guest in at once. Add the details before or after the meeting, and mark them out when they leave.")}</p>
          </div>
        </div>
        {canAdd && (
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="h-11 w-full shrink-0 sm:w-auto"
          >
            <Plus className="h-4 w-4" />
            {t("Add VIP guest")}
          </Button>
        )}
      </div>

      {note && (
        <Banner tone={note.tone} onClose={() => setNote(null)}>
          {note.text}
        </Banner>
      )}

      {manage && <AccessCard />}

      <SlideTabs
        label={t("VIP guests")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        options={[
          { id: "OPEN", label: t("Current & upcoming") },
          { id: "HISTORY", label: t("History") },
        ]}
        className="max-w-md"
      />

      {loading && !res ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-3xl bg-zinc-950" />
          ))}
        </div>
      ) : problem && !res ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-zinc-400">{problem}</p>
          <Button variant="outline" onClick={() => void reload()} className="mt-3 h-11">
            {t("Try again")}
          </Button>
        </Card>
      ) : res && res.guests.length === 0 ? (
        <Card className="flex flex-col items-center px-6 py-12 text-center">
          <CrownBadge className="h-14 w-14" />
          <p className="mt-4 text-lg font-semibold text-zinc-100">{tab === "OPEN" ? t("No VIP guests now") : t("No past VIP guests")}</p>
          <p className="mt-1 max-w-sm text-sm text-zinc-400">
            {tab === "OPEN" ? t("When a VIP guest comes to meet you, add them here so Security knows who they are.") : t("Guests you marked as left, and cancelled visits, appear here.")}
          </p>
        </Card>
      ) : res ? (
        <div className={cn("space-y-3 transition-opacity", loading && "opacity-60")}>
          {res.guests.map((g) => (
            <GuestCard
              key={g.id}
              g={g}
              now={now}
              onEdit={() => {
                setEditing(g);
                setFormOpen(true);
              }}
              onLeft={() => setAsk({ g, kind: "left" })}
              onCancel={() => setAsk({ g, kind: "cancel" })}
            />
          ))}
          {tab === "HISTORY" && res.total > res.pageSize && (
            <PagerBar page={res.page} pageSize={res.pageSize} total={res.total} onPageChange={setPage} itemLabel={t("guests")} />
          )}
        </div>
      ) : null}

      <GuestForm
        open={formOpen}
        editing={editing}
        onClose={() => setFormOpen(false)}
        onSaved={(msg) => {
          setFormOpen(false);
          setNote({ tone: "success", text: msg });
          setTab("OPEN");
          forgetGateData("vip-mine|");
        }}
      />
      <ConfirmDialog
        open={!!ask}
        onClose={() => setAsk(null)}
        title={ask?.kind === "left" ? t("Mark guest as left?") : t("Cancel this visit?")}
        description={ask ? (ask.kind === "left" ? `${ask.g.guestName} · ${t("Security will see them as gone out.")}` : `${ask.g.guestName} · ${vipWhen(ask.g.visitAt)}`) : ""}
        confirmText={ask?.kind === "left" ? t("Mark left") : t("Cancel visit")}
        cancelText={t("Back")}
        variant={ask?.kind === "cancel" ? "danger" : "info"}
        onConfirm={() => {
          if (ask) void close(ask.g, ask.kind);
          setAsk(null);
        }}
      />
    </div>
  );
}
