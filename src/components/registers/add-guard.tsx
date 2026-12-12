"use client";

/**
 * Head Security: "Add security guard" card on the Registers list. Tapping it opens one short form
 * (name, mobile, rank); saving makes the guard's login at once. The guard then signs in on the gate
 * tablet with their name card and PIN (= the first 4 digits of their mobile).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, CheckCircle2, KeyRound, Loader2, Mail, UserPlus, X, Image as ImageIcon } from "lucide-react";
import { squareAvatar } from "@/lib/images/compress-photo";
import { useT } from "@/components/providers/language-provider";
import { Modal } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { actionErrorMessage } from "@/lib/deployment";
import { addGuardByHead } from "@/server/actions/gate-tablet";
import { callGate } from "@/lib/gate-call";

const RANKS = ["SUP", "H.G", "S.G", "L.G"] as const;
const FIELD =
  "h-14 w-full rounded-2xl border-[1.5px] border-zinc-700 bg-white px-4 text-lg font-semibold text-zinc-100 outline-none placeholder:font-normal placeholder:text-zinc-500 focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15";

/** The card in the Staff section (same size as the other register cards) */
export function AddGuardTile() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <li className="relative min-w-0 rounded-3xl [contain:layout]">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-full min-h-[8.5rem] w-full flex-col gap-2 rounded-3xl border-[1.5px] border-emerald-500/50 bg-emerald-50 p-3.5 text-left shadow-card transition-[background-color,transform] hover:bg-emerald-100 active:scale-[0.98]"
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white">
          <UserPlus className="h-6 w-6" aria-hidden="true" />
        </span>
        <span className="text-balance break-words text-base font-bold leading-snug text-zinc-100 [hyphens:manual] sm:text-lg">{t("Add security guard")}</span>
      </button>
      {open && <AddGuardForm onClose={() => setOpen(false)} />}
    </li>
  );
}

const EMAIL_DOMAIN = "@rcee.ac.in";

/** "K. Ramesh Babu" → "rameshbabu" (initials left out), like the other guards' sign-in names */
function emailNameFrom(name: string): string {
  const words = name.toLowerCase().replace(/[^a-z\s.]/g, " ").split(/[\s.]+/).filter(Boolean);
  const main = words.filter((w) => w.length > 1);
  return (main.length ? main : words).join("").slice(0, 30);
}


function AddGuardForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [rank, setRank] = useState<(typeof RANKS)[number]>("S.G");
  // Sign-in email: always made from the name (the part before @rcee.ac.in)
  const typedEmailName = emailNameFrom(name);
  // Checked on the tablet as each letter is typed (no waiting): the guard names and staff emails are
  // fetched once when the form opens; Add checks again on the server
  const [lookups, setLookups] = useState<{ names: Set<string>; emails: Set<string> } | null>(null);
  useEffect(() => {
    let stop = false;
    callGate("getGuardFormLookups", [], 15_000)
      .then((res) => {
        if (!stop && res && !("error" in res)) setLookups({ names: new Set(res.names), emails: new Set(res.emails) });
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, []);
  const checked = useMemo(() => {
    if (!lookups || !typedEmailName) return null;
    const candidates = [typedEmailName, ...Array.from({ length: 20 }, (_, i) => `${typedEmailName}${i + 2}`)].map((b) => b + EMAIL_DOMAIN);
    const first = candidates[0];
    return { for: typedEmailName, free: !lookups.emails.has(first), suggestion: candidates.find((c) => !lookups.emails.has(c)) ?? first };
  }, [lookups, typedEmailName]);
  // Taken already: the first free one (name2, name3…) is given
  const shownEmail = !typedEmailName ? "" : checked && !checked.free ? checked.suggestion : typedEmailName + EMAIL_DOMAIN;
  // Another guard already has this name
  const nameTaken = !!lookups && name.trim().length >= 2 && lookups.names.has(name.replace(/\s+/g, " ").trim().toLowerCase());
  // The email made from the name is taken: they get the next free one
  const gotAlternative = !!checked && !checked.free;
  // Their photo (optional): a small square picture
  const [photo, setPhoto] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setError(null);
    try {
      setPhoto(await squareAvatar(file));
    } catch {
      setError(t("Could not use this photo. Try another one."));
    }
    setPhotoBusy(false);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; email: string; pinSet: boolean } | null>(null);

  const save = async () => {
    setError(null);
    if (name.trim().length < 2) return setError(t("Enter the guard's full name"));
    // Full name: at least two parts (e.g. "K. Ramesh" or "Ramesh Kumar"), so guards are not mixed up
    if (name.trim().split(/[\s.]+/).filter(Boolean).length < 2) return setError(t("Enter the full name: name and surname (or initial)"));
    if (phone.length !== 10) return setError(t("Enter all 10 digits of the mobile number ({n} entered)", { n: phone.length }));
    if (!/^[6-9]/.test(phone)) return setError(t("A mobile number starts with 6, 7, 8 or 9"));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(shownEmail.trim())) return setError(t("Enter a valid email"));
    if (nameTaken) return setError(t("A guard with this name already exists. Change the name a little (for example add an initial or surname)."));
    setBusy(true);
    try {
      const res = await addGuardByHead({ name, phone, rank, email: shownEmail.trim(), photo: photo || undefined });
      if ("error" in res) setError(t(res.error ?? "Could not add the guard. Please try again."));
      else setDone({ name: res.name, email: res.email, pinSet: res.pinSet });
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not add the guard. Please try again.")));
    }
    setBusy(false);
  };

  return (
    <Modal open onClose={() => !busy && onClose()} title={t("Add security guard")} className="max-w-lg">
      {done ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl border-2 border-emerald-500/40 bg-emerald-50 px-4 py-4">
            <CheckCircle2 className="h-8 w-8 shrink-0 text-emerald-600" aria-hidden="true" />
            <p className="text-lg font-bold text-emerald-800">{t("{name} can sign in now", { name: done.name })}</p>
          </div>
          <dl className="space-y-3 rounded-2xl border-[1.5px] border-zinc-700 bg-white px-4 py-4 text-base">
            <div>
              <dt className="text-sm font-semibold text-zinc-500">{t("Gate tablet")}</dt>
              <dd className="font-bold text-zinc-100">
                {done.pinSet ? t("Tap their name, then the PIN: first 4 digits of their mobile") : t("Set their PIN in Security Details")}
              </dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-zinc-500">{t("Sign-in name")}</dt>
              <dd className="break-all font-bold text-zinc-100">{done.email}</dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-zinc-500">{t("Password")}</dt>
              <dd className="font-bold text-zinc-100">{t("Their full 10-digit mobile number")}</dd>
            </div>
          </dl>
          <button type="button" onClick={onClose} className="h-14 w-full rounded-2xl bg-orange-600 text-lg font-bold text-white active:scale-[0.99]">
            {t("Done")}
          </button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {/* Photo (optional): tap to take or choose */}
          <div className="flex items-center gap-4 rounded-2xl border-[1.5px] border-zinc-800 bg-zinc-950 p-3">
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              aria-label={t("Add photo")}
              className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-dashed border-zinc-600 bg-zinc-950 text-zinc-500"
            >
              {photo ? (
                <img src={photo} alt="" className="h-full w-full object-cover" />
              ) : photoBusy ? (
                <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" />
              ) : (
                <Camera className="h-8 w-8" aria-hidden="true" />
              )}
            </button>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-base font-bold text-zinc-100">
                {t("Photo")} <span className="font-medium text-zinc-500">({t("optional")})</span>
              </p>
              <div className="flex gap-2">
                {/* Take it now with the camera, or pick one already on the tablet */}
                <button type="button" onClick={() => cameraRef.current?.click()} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-sky-700 px-3 text-base font-bold text-white hover:bg-sky-800">
                  <Camera className="h-5 w-5" aria-hidden="true" />
                  {t("Camera")}
                </button>
                <button type="button" onClick={() => fileRef.current?.click()} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border-[1.5px] border-sky-700 bg-white px-3 text-base font-bold text-sky-800 hover:bg-sky-50">
                  <ImageIcon className="h-5 w-5" aria-hidden="true" />
                  {t("Gallery")}
                </button>
                {photo && (
                  <button type="button" onClick={() => setPhoto("")} aria-label={t("Remove photo")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-zinc-600 bg-white text-zinc-300">
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <label className="block space-y-1.5">
            <span className="block text-base font-bold text-zinc-100">{t("Full name")}</span>
            <span className="block text-sm text-zinc-400">{t("Name with surname or initial, as on their ID")}</span>
            <input className={cn(FIELD, nameTaken && "border-red-500 focus:border-red-500 focus:ring-red-500/15")} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={80} autoCapitalize="words" required />
            {nameTaken && (
              <span className="block rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
                {t("A guard with this name already exists. Change the name a little (for example add an initial or surname).")}
              </span>
            )}
            {/* What they will sign in with: highlighted, and whether it is free */}
            {shownEmail && (
              <span
                className={cn(
                  "block space-y-1 rounded-xl border-[1.5px] px-3.5 py-2.5",
                  gotAlternative ? "border-amber-500/60 bg-amber-50" : "border-emerald-500/50 bg-emerald-50"
                )}
              >
                <span className="block text-xs font-semibold uppercase tracking-wide text-zinc-500">{t("They will sign in with")}</span>
                <span className={cn("block break-all text-lg font-bold", gotAlternative ? "text-amber-800" : "text-emerald-800")}>{shownEmail}</span>
                {checked && (
                  <span className="block text-sm font-semibold">
                    {gotAlternative ? (
                      <span className="text-amber-700">{t("{email} is already used, so this one is given instead", { email: checked.for + EMAIL_DOMAIN })}</span>
                    ) : (
                      <span className="text-emerald-700">✓ {t("Available")}</span>
                    )}
                  </span>
                )}
              </span>
            )}
          </label>
          <label className="block space-y-1.5">
            <span className="text-base font-bold text-zinc-100">{t("Mobile number")}</span>
            <input
              className={cn(FIELD, "tabular-nums tracking-wide")}
              value={phone}
              onChange={(e) => {
                // Digits only; a leading 0 or +91 is dropped (the last 10 digits are the number)
                const d = e.target.value.replace(/\D/g, "");
                setPhone(d.length > 10 ? d.slice(-10) : d);
                setError(null);
              }}
              inputMode="numeric"
              autoComplete="off"
              required
            />
            {phone.length > 0 && (
              <span className={cn("block text-sm font-semibold tabular-nums", phone.length === 10 && /^[6-9]/.test(phone) ? "text-emerald-700" : "text-zinc-400")}>
                {phone.length === 10 && /^[6-9]/.test(phone) ? t("10 digits ✓") : t("{n} of 10 digits", { n: phone.length })}
              </span>
            )}
          </label>
          <fieldset className="space-y-1.5">
            <legend className="text-base font-bold text-zinc-100">{t("Rank")}</legend>
            <div className="grid grid-cols-4 gap-2">
              {RANKS.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={rank === r}
                  onClick={() => setRank(r)}
                  className={cn(
                    "h-12 rounded-xl border-[1.5px] text-base font-bold transition-colors",
                    rank === r ? "border-orange-600 bg-orange-600 text-white" : "border-zinc-700 bg-white text-zinc-300 hover:bg-zinc-950"
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
          </fieldset>
          {/* How the guard signs in: two clear lines */}
          <div className="space-y-2 rounded-2xl border-[1.5px] border-sky-500/40 bg-sky-50 px-4 py-3">
            <p className="flex items-start gap-2.5 text-base text-zinc-100">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" />
              <span>
                <span className="font-bold">{t("Gate tablet PIN")}:</span> {t("the first 4 digits of the mobile number")}
                {/^\d{4}/.test(phone) && <span className="ml-1.5 rounded-md bg-white px-1.5 font-bold tabular-nums text-sky-800">{phone.slice(0, 4)}</span>}
              </span>
            </p>
            <p className="flex items-start gap-2.5 text-base text-zinc-100">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" />
              <span>
                <span className="font-bold">{t("Email password")}:</span> {t("the full 10-digit mobile number")}
              </span>
            </p>
            <p className="text-sm text-zinc-500">{t("The Admin is told.")}</p>
          </div>
          {error && (
            <p role="alert" className="rounded-2xl border-2 border-red-500/40 bg-red-50 px-4 py-3 text-base font-bold text-red-700">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-orange-600 text-lg font-bold text-white disabled:opacity-70 active:scale-[0.99]">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <UserPlus className="h-5 w-5" aria-hidden="true" />}
            {busy ? t("Adding…") : t("Add guard")}
          </button>
        </form>
      )}
    </Modal>
  );
}
