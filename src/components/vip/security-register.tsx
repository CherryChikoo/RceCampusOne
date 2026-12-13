"use client";

/**
 * VIP register for the guards — its own charcoal-and-gold look. VIP guests are let in at once
 * (no details taken at the gate); their host adds the details and marks them out. Guards see
 * who is inside, who is expected and who left today. Updates live; nothing to fill in here.
 */
import Link from "next/link";
import { CalendarClock, Car, ChevronRight, Crown, MessageSquareText, Phone, Target, UserRound, Users } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { GoBackButton } from "@/components/ui/go-back-button";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import { cn } from "@/lib/utils";
import { VIP_TOPIC, durationLabel, vipEndsAt, vipRef, vipStatus, type VipGuest } from "@/lib/vip/shared";
import { useMinuteNow, vipTime, vipWhen } from "./time";

type Result = { error: string } | { success: true; guests: VipGuest[] };

/** One query for the Registers tile and this page (shared cache, refreshed by the live ping) */
export const VIP_REGISTER_QUERY = {
  key: "vip-register",
  fetch: () => callGate("getVipRegister", [], 15_000) as Promise<Result>,
  topics: [VIP_TOPIC],
};

function useRegister() {
  const q = useGateData<Result>(VIP_REGISTER_QUERY.key, VIP_REGISTER_QUERY.fetch, VIP_REGISTER_QUERY.topics);
  // Keeps the live connection open while shown
  useLiveTopics([VIP_TOPIC], () => {});
  const now = useMinuteNow();
  const guests = q.data && "success" in q.data ? q.data.guests : null;
  const inside = (guests ?? []).filter((g) => ["INSIDE", "OVERTIME"].includes(vipStatus(g, now)));
  const expected = (guests ?? []).filter((g) => vipStatus(g, now) === "EXPECTED");
  const done = (guests ?? []).filter((g) => ["LEFT", "CANCELLED"].includes(vipStatus(g, now)));
  return { ...q, guests, inside, expected, done, now };
}

// Charcoal & gold
const GOLD = "text-[#e3c46a]";
const CREAM = "text-[#f6efdc]";
const MUTED = "text-[#b3a88f]";

function Chip({ g, now }: { g: VipGuest; now: number }) {
  const t = useT();
  const s = vipStatus(g, now);
  const [label, cls] =
    s === "INSIDE"
      ? [t("Inside"), "bg-gradient-to-b from-[#f0d27a] to-[#c9a23f] text-[#1d1606]"]
      : s === "OVERTIME"
      ? [t("Over time"), "bg-[#4a1a12] text-[#ffb8a8] ring-1 ring-inset ring-[#ff8a70]/40"]
      : s === "EXPECTED"
      ? [`${t("Expected")} · ${vipTime(g.visitAt)}`, "ring-1 ring-inset ring-[#e3c46a]/45 text-[#e3c46a]"]
      : s === "LEFT"
      ? [`${t("Left")} · ${vipTime(g.leftAt!)}`, "bg-[#2b2925] text-[#b3a88f]"]
      : [t("Cancelled"), "bg-[#2b2925] text-[#8f877a] line-through"];
  return <span className={cn("inline-flex h-8 items-center rounded-full px-3.5 text-sm font-semibold whitespace-nowrap", cls)}>{label}</span>;
}

function Fact({ icon, label, children, wide }: { icon: React.ReactNode; label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn("flex min-w-0 items-start gap-3 py-2.5", wide && "sm:col-span-2")}>
      <span className={cn("mt-0.5 shrink-0", GOLD)}>{icon}</span>
      <div className="min-w-0">
        <p className={cn("text-[11px] font-semibold uppercase tracking-[0.12em]", MUTED)}>{label}</p>
        <div className={cn("text-base font-medium leading-snug break-words", CREAM)}>{children}</div>
      </div>
    </div>
  );
}

function GuestCard({ g, now }: { g: VipGuest; now: number }) {
  const t = useT();
  const s = vipStatus(g, now);
  const closed = s === "LEFT" || s === "CANCELLED";
  const end = new Date(vipEndsAt(g)).toISOString();
  return (
    <article
      className={cn(
        "rounded-[22px] border p-4 sm:p-5",
        closed ? "border-[#2e2b26] bg-[#1d1c1a]" : "border-[#4a3f29] bg-gradient-to-b from-[#26231d] to-[#1b1a17] shadow-[inset_0_1px_0_rgba(227,196,106,0.12)]"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={cn("text-sm font-semibold tracking-[0.14em]", GOLD)}>{vipRef(g.ref)}</span>
        <Chip g={g} now={now} />
      </div>
      <p className={cn("mt-2 truncate text-2xl font-semibold", closed ? MUTED : CREAM)}>{g.guestName}</p>
      <p className={cn("truncate text-base", MUTED)}>{[g.designation, g.organisation].filter(Boolean).join(" · ")}</p>

      <div className="mt-3 grid grid-cols-1 gap-x-6 border-t border-[#3a3428] pt-1 sm:grid-cols-2">
        <Fact icon={<UserRound className="h-5 w-5" />} label={t("Meeting")}>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{g.host.name}</span>
            {g.host.title && <span className={cn("text-sm", MUTED)}>{g.host.title}</span>}
          </span>
        </Fact>
        <Fact icon={<CalendarClock className="h-5 w-5" />} label={t("Time")}>
          {vipWhen(g.visitAt)} – {vipTime(end)} <span className={cn("text-sm", MUTED)}>· {t(durationLabel(g.durationMin))}</span>
        </Fact>
        <Fact icon={<Users className="h-5 w-5" />} label={t("People")}>
          {g.people}
        </Fact>
        {g.vehicleNo && (
          <Fact icon={<Car className="h-5 w-5" />} label={t("Vehicle")}>
            {g.vehicleNo}
          </Fact>
        )}
        <Fact icon={<Target className="h-5 w-5" />} label={t("Purpose")} wide>
          {g.purpose}
        </Fact>
        {g.notes && (
          <Fact icon={<MessageSquareText className="h-5 w-5" />} label={t("Note from host")} wide>
            {g.notes}
          </Fact>
        )}
      </div>

      {!closed && (g.host.phone || g.phone) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {g.host.phone && (
            <a
              href={`tel:${g.host.phone}`}
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#f0d27a] to-[#c9a23f] px-5 text-base font-semibold text-[#1d1606] active:scale-[0.98] sm:flex-none"
            >
              <Phone className="h-5 w-5" />
              {t("Call host")}
            </a>
          )}
          {g.phone && (
            <a
              href={`tel:${g.phone}`}
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full px-5 text-base font-semibold text-[#e3c46a] ring-1 ring-inset ring-[#e3c46a]/45 active:scale-[0.98] sm:flex-none"
            >
              <Phone className="h-5 w-5" />
              {t("Call guest")}
            </a>
          )}
        </div>
      )}
    </article>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className={cn("flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em]", GOLD)}>
        {title}
        <span className="rounded-full bg-[#2f2a20] px-2.5 py-0.5 text-xs tabular-nums text-[#e3c46a]">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-[#3a3428] bg-[#1b1a17] px-3 py-3 text-center">
      <p className="text-3xl font-normal tabular-nums text-[#f0d27a]">{value}</p>
      <p className={cn("mt-0.5 truncate text-xs font-semibold uppercase tracking-[0.12em]", MUTED)}>{label}</p>
    </div>
  );
}

export function VipRegister() {
  const t = useT();
  const { guests, inside, expected, done, now, loading, error, reload } = useRegister();
  const problem = error ?? null;

  return (
    <div className="mx-auto max-w-3xl pb-10">
      <GoBackButton href="/security" className="mb-3" />
      <div className="space-y-6 rounded-[28px] border border-[#3a3428] bg-gradient-to-b from-[#1f1e1b] via-[#191816] to-[#141312] p-4 text-[#f6efdc] shadow-[0_24px_60px_-30px_rgba(0,0,0,0.7)] sm:p-6">
        <header className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#f0d27a] to-[#b8902f] text-[#1d1606] shadow-[0_10px_24px_-12px_rgba(227,196,106,0.7)]">
            <Crown className="h-7 w-7" strokeWidth={1.9} />
          </span>
          <div className="min-w-0">
            <h1 className={cn("text-2xl font-semibold tracking-tight sm:text-3xl", CREAM)}>{t("VIP guests")}</h1>
            <p className={cn("text-[15px] leading-snug", MUTED)}>{t("Let VIP guests in at once. Their host adds the details and marks them out.")}</p>
          </div>
        </header>

        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <Stat label={t("Inside")} value={inside.length} />
          <Stat label={t("Expected")} value={expected.length} />
          <Stat label={t("Left today")} value={done.filter((g) => g.leftAt).length} />
        </div>

        {loading && !guests ? (
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-48 animate-pulse rounded-[22px] bg-[#25231f]" />
            ))}
          </div>
        ) : problem && !guests ? (
          <div className="rounded-[22px] border border-[#3a3428] p-6 text-center">
            <p className={cn("text-base", MUTED)}>{problem}</p>
            <button type="button" onClick={() => void reload()} className="mt-3 h-12 rounded-full px-6 text-base font-semibold text-[#e3c46a] ring-1 ring-inset ring-[#e3c46a]/45">
              {t("Try again")}
            </button>
          </div>
        ) : guests && guests.length === 0 ? (
          <div className="flex flex-col items-center rounded-[22px] border border-dashed border-[#4a3f29] px-6 py-12 text-center">
            <Crown className="h-10 w-10 text-[#e3c46a]" strokeWidth={1.5} />
            <p className={cn("mt-3 text-xl font-semibold", CREAM)}>{t("No VIP guests now")}</p>
            <p className={cn("mt-1 max-w-sm text-[15px]", MUTED)}>{t("When a host adds a VIP guest, the details appear here at once.")}</p>
          </div>
        ) : guests ? (
          <>
            <Section title={t("Inside now")} count={inside.length}>
              {inside.length ? inside.map((g) => <GuestCard key={g.id} g={g} now={now} />) : <p className={cn("text-[15px]", MUTED)}>{t("No VIP guests inside.")}</p>}
            </Section>
            {expected.length > 0 && (
              <Section title={t("Expected")} count={expected.length}>
                {expected.map((g) => (
                  <GuestCard key={g.id} g={g} now={now} />
                ))}
              </Section>
            )}
            {done.length > 0 && (
              <Section title={t("Left or cancelled today")} count={done.length}>
                {done.map((g) => (
                  <GuestCard key={g.id} g={g} now={now} />
                ))}
              </Section>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The tile at the top of Security's Registers: charcoal & gold, with today's numbers */
export function VipRegisterTile() {
  const t = useT();
  const { guests, inside, expected } = useRegister();
  const line = !guests
    ? t("Guests of the Directors, Deans and Admin")
    : inside.length || expected.length
    ? [inside.length ? `${inside.length} ${t("inside")}` : "", expected.length ? `${expected.length} ${t("expected")}` : ""].filter(Boolean).join(" · ")
    : t("No VIP guests now");
  return (
    <Link
      href="/security/vip"
      className="flex items-center gap-4 rounded-[22px] border border-[#3a3428] bg-gradient-to-b from-[#24221e] to-[#171614] p-4 shadow-[0_16px_36px_-24px_rgba(0,0,0,0.7)] transition-transform active:scale-[0.99]"
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#f0d27a] to-[#b8902f] text-[#1d1606]">
        <Crown className="h-6 w-6" strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-lg font-semibold", CREAM)}>{t("VIP guests")}</span>
        <span className={cn("block truncate text-[15px]", inside.length ? GOLD : MUTED)}>{line}</span>
      </span>
      {inside.length > 0 && (
        <span className="flex h-9 min-w-9 items-center justify-center rounded-full bg-gradient-to-b from-[#f0d27a] to-[#c9a23f] px-2.5 text-base font-semibold tabular-nums text-[#1d1606]">{inside.length}</span>
      )}
      <ChevronRight className="h-6 w-6 shrink-0 text-[#e3c46a]" />
    </Link>
  );
}
