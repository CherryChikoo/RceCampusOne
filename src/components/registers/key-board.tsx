"use client";

/**
 * College Keys Book board: one card per key the college has, with where it is —
 * "In" (at the office, green) or "Out · who · since when" (amber) — and one big
 * button: Out (asks only who takes it) or In (one confirm, no inputs).
 * "Add key" registers a new key (name, optional place). Keys with an open record
 * that are not in the list (older hand-typed records) show under their typed name.
 */
import { useMemo, useState } from "react";
import { formatInstant } from "./format";
import { CheckCircle2, KeyRound, Loader2, LogIn, LogOut, Plus, Search, X, ChevronRight, Phone } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { registerMessage } from "./localize";
import { Modal } from "@/components/ui/primitives";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { actionErrorMessage } from "@/lib/deployment";
import { useSecurityLook } from "@/lib/ui/security-look";
import { cn, formatTime } from "@/lib/utils";
import type { KeyOnBoard } from "@/server/actions/registers";
import { newClientToken } from "./format";
import { KeyHolderInput, inputCls } from "./register-form";
import { matchesEveryWord } from "@/lib/search/words";

/** Search box shows from this many keys */
const SEARCH_FROM = 8;

type Board = { success?: true; keys?: KeyOnBoard[]; canAdd?: boolean; error?: string };

/** The faculty name without " (EMP ID)" stays as saved; the card shows holder and details in one line */
function holderLine(k: Pick<KeyOnBoard, "holder" | "holderDetails">) {
  return [k.holder, k.holderDetails].filter(Boolean).join(" · ");
}

export function KeyBoard({ canAct }: { canAct: boolean }) {
  const t = useT();
  const sec = useSecurityLook();
  const { data, reload } = useGateData<Board>(
    "board|KEYS",
    () => callGate("getKeyBoard", [], 15_000) as Promise<Board>,
    ["reg:KEYS"]
  );
  // A tap shows at once; the reloaded board replaces it
  const [moved, setMoved] = useState<Record<string, { state: "in" | "out"; since: string; holder: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  // Out: who takes it
  const [taking, setTaking] = useState<KeyOnBoard | null>(null);
  // In: the confirm
  const [returning, setReturning] = useState<KeyOnBoard | null>(null);

  const keys = (data?.keys ?? []).map((k) => {
    const m = moved[k.key];
    return m && m.state !== k.state ? { ...k, state: m.state, since: m.since, holder: m.holder, holderDetails: "", openId: null } : k;
  });
  const q = query.trim().toLowerCase();
  const shown = q ? keys.filter((k) => matchesEveryWord(q, k.name, k.place)) : keys;
  const outCount = keys.filter((k) => k.state === "out").length;

  const fail = (k: KeyOnBoard, message: string) => {
    setError(message);
    setMoved((s) => {
      const next = { ...s };
      delete next[k.key];
      return next;
    });
  };

  /** In: the key's open record marked returned, one tap */
  const [viewing, setViewing] = useState<KeyOnBoard | null>(null);

  const markIn = async (k: KeyOnBoard) => {
    if (!k.openId) return;
    setBusy(k.key);
    setError(null);
    setMoved((s) => ({ ...s, [k.key]: { state: "in", since: new Date().toISOString(), holder: "" } }));
    const res: any = await callGate("completeRegisterEntry", [k.openId, { markMovement: true }, newClientToken()]).catch((e) => ({
      error: actionErrorMessage(e, "Could not save. Please try again."),
    }));
    setBusy(null);
    if (res?.error) fail(k, registerMessage(t, String(res.error)));
    reload();
  };

  // One row per key (like a table): icon and name · where it is · the button on the right
  const card = (k: KeyOnBoard) => {
    const out = k.state === "out";
    return (
      <li key={k.key} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-4 sm:flex-nowrap sm:px-5", out && "bg-amber-50")}>
        {/* Out: tap the key to see who has it */}
        <button
          type="button"
          disabled={!out}
          onClick={() => setViewing(k)}
          className={cn("flex min-w-0 flex-1 items-center gap-3 text-left sm:w-[30%] sm:flex-none", out ? "cursor-pointer" : "cursor-default")}
        >
          <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-xl", out ? "bg-amber-500/20 text-amber-700" : "bg-emerald-500/15 text-emerald-700")}>
            <KeyRound className="h-6 w-6" aria-hidden="true" />
          </span>
          <span className={cn("min-w-0 break-words leading-snug text-zinc-100", sec ? "text-xl font-bold" : "text-lg font-semibold")}>{k.name}</span>
          {out && <ChevronRight className="h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />}
        </button>
        <span className="order-3 flex min-w-0 basis-full items-start gap-2 sm:order-none sm:flex-1 sm:basis-auto">
          {out ? (
            <span role="button" tabIndex={0} onClick={() => setViewing(k)} onKeyDown={(e) => e.key === "Enter" && setViewing(k)} className="flex min-w-0 cursor-pointer items-start gap-2 text-base font-bold leading-snug text-amber-800">
              <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
              <span className="min-w-0 break-words">
                {t("Out")}
                {holderLine(k) ? ` · ${holderLine(k)}` : ""}
                {k.since ? ` · ${t("since {time}", { time: formatTime(k.since) })}` : ""}
              </span>
            </span>
          ) : (
            <span className="flex items-center gap-2 text-base font-bold text-emerald-700">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
              {t("In")} · {t("At the office")}
            </span>
          )}
        </span>
        {canAct && (
          <button
            type="button"
            disabled={busy === k.key || (out && !k.openId)}
            onClick={() => (out ? setReturning(k) : setTaking(k))}
            className={cn(
              "flex h-14 w-32 shrink-0 items-center justify-center gap-2 rounded-xl text-lg font-bold text-white shadow-sm transition-[background-color,transform] active:scale-[0.98] disabled:opacity-60",
              out ? "bg-emerald-700 hover:bg-emerald-800" : "bg-amber-600 hover:bg-amber-700"
            )}
          >
            {busy === k.key ? <Loader2 className="h-5 w-5 animate-spin" /> : out ? <LogIn className="h-5 w-5" /> : <LogOut className="h-5 w-5" />}
            {out ? t("In") : t("Out")}
          </button>
        )}
      </li>
    );
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <h2 className="flex items-center gap-2 text-lg font-bold text-zinc-100">
          <KeyRound className="h-5 w-5 text-cyan-700" aria-hidden="true" /> {t("Keys")}
          {keys.length > 0 && <span className="font-semibold tabular-nums text-zinc-400">({keys.length})</span>}
          {outCount > 0 && <span className="rounded-full bg-amber-600 px-2.5 text-base font-bold tabular-nums text-white">{t("{n} out", { n: outCount })}</span>}
        </h2>
        {data?.canAdd && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-orange-600 px-4 text-base font-bold text-white shadow-card hover:bg-orange-700 active:scale-[0.98]"
          >
            <Plus className="h-5 w-5" /> {t("Add key")}
          </button>
        )}
      </div>
      {keys.length > SEARCH_FROM && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Search keys…")}
            aria-label={t("Search keys…")}
            autoComplete="off"
            className={cn(inputCls, "rounded-full pl-11")}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-500">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="shrink-0 px-2 text-xs font-semibold hover:underline">
            OK
          </button>
        </p>
      )}
      {data?.error && <p className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-500">{registerMessage(t, data.error)}</p>}
      {!data && <div className="h-40 animate-pulse rounded-3xl bg-zinc-900" aria-hidden="true" />}
      {data && !data.error && keys.length === 0 && (
        <p className="rounded-3xl border border-zinc-800 bg-zinc-900 px-4 py-8 text-center text-base text-zinc-500 shadow-card">
          {t(data.canAdd ? "No keys yet. Add one with “Add key”." : "No keys yet.")}
        </p>
      )}
      {keys.length > 0 && shown.length === 0 && (
        <p className="px-1 py-4 text-base font-semibold text-zinc-500">{t("No key matches your search.")}</p>
      )}
      {shown.length > 0 && (
        <ul className={cn("divide-y overflow-hidden rounded-2xl bg-white shadow-card", sec ? "divide-zinc-700 border-2 border-zinc-700" : "divide-zinc-800 border border-zinc-800")}>
          {shown.map((k) => card(k))}
        </ul>
      )}

      {taking && (
        <TakeKeyModal
          keyItem={taking}
          onClose={() => setTaking(null)}
          onSaved={(holder) => {
            setMoved((s) => ({ ...s, [taking.key]: { state: "out", since: new Date().toISOString(), holder } }));
            setTaking(null);
            reload();
          }}
        />
      )}

      {/* In: the key and who has it; one tap */}
      <Modal open={!!returning} onClose={() => setReturning(null)} title={t("Mark In now?")} className="max-w-md border-2 border-orange-500/80">
        {returning && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-950 px-4 py-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-700">
                <KeyRound className="h-7 w-7" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block break-words text-xl font-bold text-zinc-100">{returning.name}</span>
                {holderLine(returning) && <span className="block break-words text-base font-semibold text-zinc-400">{holderLine(returning)}</span>}
              </span>
            </div>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const k = returning;
                  setReturning(null);
                  void markIn(k);
                }}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white shadow-card hover:bg-emerald-700 active:scale-[0.98]"
              >
                <LogIn className="h-5 w-5 shrink-0" /> {t("In")}
              </button>
              <button
                type="button"
                onClick={() => setReturning(null)}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-red-500 bg-red-50 text-base font-bold text-red-600 hover:bg-red-100"
              >
                <X className="h-5 w-5 shrink-0" /> {t("Cancel")}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {adding && (
        <AddKeyModal
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      {/* Who has the key */}
      <Modal open={!!viewing} onClose={() => setViewing(null)} title={viewing?.name ?? ""} className="max-w-md">
        {viewing && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-base font-bold text-amber-800">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
              {t("Out")}
              {viewing.since ? ` · ${t("since {time}", { time: formatTime(viewing.since) })}` : ""}
            </div>
            <dl className="space-y-3 rounded-2xl border-[1.5px] border-zinc-700 bg-white px-4 py-4">
              {[
                [t("Taken by"), viewing.holder || "—"],
                [t("Faculty / Student"), viewing.holderType ? t(viewing.holderType) : ""],
                [t("Employee ID / Roll Number"), viewing.holderId],
                [t("Details"), viewing.holderDetails],
                [t("Taken at"), viewing.since ? formatInstant(viewing.since) : ""],
                [t("Recorded by"), viewing.recordedBy],
              ]
                .filter(([, v]) => !!v)
                .map(([label, v]) => (
                  <div key={label}>
                    <dt className="text-sm font-semibold text-zinc-500">{label}</dt>
                    <dd className="break-words text-lg font-bold text-zinc-100">{v}</dd>
                  </div>
                ))}
              {viewing.phone && (
                <div>
                  <dt className="text-sm font-semibold text-zinc-500">{t("Phone Number")}</dt>
                  <dd>
                    <a href={`tel:${viewing.phone}`} className="mt-1 inline-flex h-11 items-center gap-2 rounded-full bg-sky-700 px-4 text-base font-bold text-white">
                      <Phone className="h-4 w-4" aria-hidden="true" /> {viewing.phone}
                    </a>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        )}
      </Modal>
    </section>
  );
}

/** Out: asks only who takes the key (Faculty / Staff, Student, or Other) */
function TakeKeyModal({ keyItem, onClose, onSaved }: { keyItem: KeyOnBoard; onClose: () => void; onSaved: (holder: string) => void }) {
  const t = useT();
  const [values, setValues] = useState<Record<string, string>>({ holderType: "", holderId: "", personName: "", phone: "" });
  // One token for this save: a retry never saves twice
  const [token] = useState(newClientToken);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setValue = (key: string, v: string) => setValues((s) => ({ ...s, [key]: v }));
  const ready = !!values.holderType && values.personName.trim() !== "";

  const save = async () => {
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    const fields: Record<string, string> = { keyName: keyItem.name, personName: values.personName.trim(), holderType: values.holderType };
    if (values.holderId) fields.holderId = values.holderId;
    if (values.holderType === "Other" && values.phone.trim()) fields.phone = values.phone.trim();
    const res: any = await callGate("createRegisterEntry", ["KEYS", { fields, direction: "OUT" }, token]).catch((e) => ({
      error: actionErrorMessage(e, "Could not save. Please try again."),
    }));
    setSaving(false);
    if (res?.error) {
      setError(registerMessage(t, String(res.error)));
      return;
    }
    onSaved(values.personName.trim());
  };

  return (
    <Modal open onClose={() => !saving && onClose()} title={`${t("Out")} · ${keyItem.name}`} className="max-w-xl border-2 border-orange-500/80">
      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-lg font-bold text-zinc-100">{t("Who is taking it?")}</p>
          <KeyHolderInput
            id="key-board-holder"
            value={values.personName}
            onChange={(v) => setValue("personName", v)}
            values={values}
            setValue={setValue}
            allowOther
            required
          />
        </div>
        {error && (
          <div role="alert" className="rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-base font-bold leading-snug text-red-700">
            {error}
          </div>
        )}
        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            disabled={!ready || saving}
            onClick={() => void save()}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-amber-600 text-lg font-bold text-white shadow-card hover:bg-amber-700 active:scale-[0.98] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogOut className="h-5 w-5 shrink-0" />}
            {t("Out")}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-red-500 bg-red-50 text-base font-bold text-red-600 hover:bg-red-100 disabled:opacity-50"
          >
            <X className="h-5 w-5 shrink-0" /> {t("Cancel")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** "Add key": registers a new key in the college's list (just its name) */
export function AddKeyModal({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [token] = useState(newClientToken);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = useMemo(() => name.trim() !== "", [name]);

  const save = async () => {
    if (!ready || saving || saved) return;
    setSaving(true);
    setError(null);
    const res: any = await callGate("addBoardKey", [name, "", token]).catch((e) => ({
      error: actionErrorMessage(e, "Could not save. Please try again."),
    }));
    setSaving(false);
    if (res?.error) {
      setError(registerMessage(t, String(res.error)));
      return;
    }
    setSaved(true);
    onSaved?.();
    onClose();
  };

  return (
    <Modal open onClose={() => !saving && onClose()} title={t("Add key")} className="max-w-md border-2 border-orange-500/80">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor="add-key-name" className="block text-lg font-bold text-zinc-100">
            {t("Key name")} <span className="text-orange-500">*</span>
          </label>
          <input
            id="add-key-name"
            autoFocus
            autoComplete="off"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </div>
        {error && (
          <div role="alert" className="rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-base font-bold leading-snug text-red-700">
            {error}
          </div>
        )}
        <div className="flex flex-col gap-2.5">
          <button
            type="submit"
            disabled={!ready || saving}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-orange-600 text-lg font-bold text-white shadow-card hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5 shrink-0" />}
            {t("Save")}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-red-500 bg-red-50 text-base font-bold text-red-600 hover:bg-red-100 disabled:opacity-50"
          >
            <X className="h-5 w-5 shrink-0" /> {t("Cancel")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
