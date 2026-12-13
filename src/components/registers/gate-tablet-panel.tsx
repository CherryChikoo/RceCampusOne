"use client";

/**
 * Gate tablet sign-in, management side:
 * - GateTabletPanel: "Make this a gate tablet" (Admin: pick the gate; Head Security: own gate),
 *   and (Admin, showDevices) the list of tablets with Revoke. Shown in the Guard PIN Book.
 * - SetPinButton: Set / change one guard's PIN with a typed remark (Guard PIN Book, Admin's user screen).
 * - ChangeMyPinCard: a guard changes their own PIN (My shift).
 * PINs are only ever sent to the server; nothing is kept here.
 */
import { useCallback, useEffect, useState } from "react";
import { callGate } from "@/lib/gate-call";
import { KeyRound, Loader2, Tablet, Trash2 } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Modal, Badge } from "@/components/ui/primitives";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { actionErrorMessage } from "@/lib/deployment";
import { formatInstant } from "./format";
import { ThemedSelect } from "@/components/ui/themed-select";
import {
  changeMyPin,
  enrollGateDevice,
  listGateDevices,
  removeThisGateTablet,
  revokeGateDevice,
  setGuardPin,
} from "@/server/actions/gate-tablet";

const FIELD = "h-14 w-full rounded-2xl border border-transparent bg-[#eef0f3] px-4 text-center text-2xl tracking-[0.5em] text-zinc-100 outline-none focus:border-orange-500/50 focus:bg-white focus:ring-4 focus:ring-orange-500/10";
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 4);

export type GateTabletInfo =
  | { canManage: false }
  | { canManage: true; isAdmin: boolean; gates: { id: string; name: string }[]; gate: { id: string; name: string } | null; thisTablet: { name: string; gateName: string } | null };
export type Device = { id: string; name: string; gate: string; createdBy: string; createdAt: string; lastUsedAt: string | null; revoked: boolean };

function errText(t: (s: string, v?: Record<string, string | number>) => string, res: { error?: string; lockedMinutes?: number }) {
  return res.lockedMinutes ? t("Locked. Try again in {n} minutes", { n: res.lockedMinutes }) : t(res.error ?? "Could not save. Please try again.");
}

/** Set (or replace) one guard's PIN */
export function SetPinButton({ staffId, name, hasPin, onDone }: { staffId: string; name: string; hasPin?: boolean; onDone?: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    const note = remark.trim();
    if (pin.length !== 4) return setError(t("The PIN must be 4 digits"));
    if (note.length < 2) return setError(t("Write the reason for the change"));
    if (note.length > 300) return setError(t("Remark: at most 300 characters"));
    setBusy(true);
    setError(null);
    try {
      const res = await setGuardPin(staffId, pin, note);
      if (res && "error" in res && res.error) setError(t(res.error));
      else {
        setSaved(true);
        setOpen(false);
        setPin("");
        setRemark("");
        onDone?.();
      }
    } catch (err) {
      setError(actionErrorMessage(err, "Could not save. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {/* Solid blue: never mistaken for the red Disable beside it */}
      <button type="button" className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-sky-700 px-3.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-sky-800 active:scale-[0.98]" onClick={() => { setOpen(true); setError(null); }}>
        <KeyRound className="h-4 w-4" />
        {hasPin || saved ? t("Change PIN") : t("Set PIN")}
      </button>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={name}>
        <div className="space-y-4">
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(digits(e.target.value))}
            aria-label={t("PIN")}
            placeholder="••••"
            className={FIELD}
          />
          <textarea
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            maxLength={300}
            rows={3}
            aria-label={t("Remark")}
            placeholder={t("Remark")}
            className="w-full resize-none rounded-2xl border border-transparent bg-[#eef0f3] px-4 py-3 text-base text-zinc-100 outline-none focus:border-orange-500/50 focus:bg-white focus:ring-4 focus:ring-orange-500/10"
          />
          {error && <p role="alert" className="text-center text-sm font-semibold text-red-600">{error}</p>}
          <Button type="button" className="h-14 w-full text-base" loading={busy} onClick={save}>
            {t("Save PIN")}
          </Button>
        </div>
      </Modal>
    </>
  );
}

/** A guard changes their own PIN (old PIN first) */
export function ChangeMyPinCard() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await changeMyPin(oldPin, newPin);
      if (res && "error" in res && res.error) setError(errText(t, res as { error?: string; lockedMinutes?: number }));
      else {
        setDone(true);
        setOpen(false);
        setOldPin("");
        setNewPin("");
      }
    } catch (err) {
      setError(actionErrorMessage(err, "Could not save. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <CardContent className="flex items-center justify-between gap-3 p-4 sm:p-5">
          <p className="flex min-w-0 items-center gap-2 text-base font-medium text-zinc-100">
            <KeyRound className="h-5 w-5 shrink-0 text-orange-500" />
            <span className="truncate">{done ? t("PIN changed") : t("My PIN")}</span>
          </p>
          <Button type="button" variant="outline" className="h-12 shrink-0" onClick={() => { setOpen(true); setError(null); setDone(false); }}>
            {t("Change PIN")}
          </Button>
        </CardContent>
      </Card>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={t("Change PIN")}>
        <div className="space-y-3">
          <input type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={oldPin} onChange={(e) => setOldPin(digits(e.target.value))} aria-label={t("Old PIN")} placeholder={t("Old PIN")} className={FIELD} />
          <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} value={newPin} onChange={(e) => setNewPin(digits(e.target.value))} aria-label={t("New PIN")} placeholder={t("New PIN")} className={FIELD} />
          {error && <p role="alert" className="text-center text-sm font-semibold text-red-600">{error}</p>}
          <Button type="button" className="h-14 w-full text-base" disabled={oldPin.length !== 4 || newPin.length !== 4} loading={busy} onClick={save}>
            {t("Save PIN")}
          </Button>
        </div>
      </Modal>
    </>
  );
}

type Info = GateTabletInfo;

/**
 * initialInfo / initialDevices: given by the page (Admin → Gate Management), so the panel is drawn
 * with the page instead of popping in a moment later.
 */
export function GateTabletPanel({
  showDevices = false,
  canEnroll = true,
  initialInfo,
  initialDevices,
}: {
  showDevices?: boolean;
  /** "Make this a gate tablet": only on Security logins (Head Security); Admin just sees and revokes tablets */
  canEnroll?: boolean;
  initialInfo?: GateTabletInfo;
  initialDevices?: Device[];
}) {
  const t = useT();
  const [info, setInfo] = useState<Info | null>(initialInfo ?? null);
  const [gateId, setGateId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(initialDevices ?? null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const loadInfo = useCallback(async () => {
    try {
      // Through the gate route: runs alongside the page's other loads (server actions wait in a queue)
      setInfo((await callGate("getGateTabletInfo", [], 15_000)) as Info);
    } catch {
      setInfo({ canManage: false });
    }
  }, []);
  const loadDevices = useCallback(async () => {
    try {
      const res = await listGateDevices();
      setDevices(res.devices as Device[]);
    } catch {
      setDevices([]);
    }
  }, []);
  useEffect(() => {
    if (!initialInfo) void loadInfo();
  }, [loadInfo, initialInfo]);
  const admin = !!info && info.canManage && info.isAdmin;
  useEffect(() => {
    if (admin && showDevices && !initialDevices) void loadDevices();
  }, [admin, showDevices, loadDevices, initialDevices]);

  if (!info || !info.canManage) return null;

  async function enroll() {
    setBusy(true);
    setError(null);
    try {
      const res = await enrollGateDevice({ gateId });
      if (res && "error" in res && res.error) setError(t(res.error));
      else {
        await loadInfo();
        if (admin && showDevices) await loadDevices();
      }
    } catch (err) {
      setError(actionErrorMessage(err, "Could not set up this tablet"));
    } finally {
      setBusy(false);
    }
  }

  // This device stops being a gate tablet (asked first)
  async function removeTablet() {
    setConfirmRemove(false);
    setRemoving(true);
    setError(null);
    try {
      const res = await removeThisGateTablet();
      if (res && "error" in res && res.error) setError(t(res.error));
      else await loadInfo();
    } catch (err) {
      setError(actionErrorMessage(err, "Could not remove. Please try again."));
    } finally {
      setRemoving(false);
    }
  }

  async function revoke(id: string) {
    setRevoking(id);
    try {
      await revokeGateDevice(id);
      await loadDevices();
    } finally {
      setRevoking(null);
    }
  }

  const needGate = info.isAdmin && !gateId;
  return (
    <div className="space-y-4">
      {canEnroll && (
      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-orange-500">
              <Tablet className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <p className="text-lg font-semibold text-zinc-100">{t("Gate tablet")}</p>
              {info.thisTablet && <p className="truncate text-sm font-medium text-emerald-600">{info.thisTablet.name}</p>}
            </div>
          </div>
          {info.isAdmin && (
            <ThemedSelect
              value={gateId}
              onChange={(e) => setGateId(e.target.value)}
              aria-label={t("Gate")}
              className="h-14 w-full rounded-2xl border border-transparent bg-[#eef0f3] px-4 text-base text-zinc-100 outline-none focus:border-orange-500/50"
            >
              <option value="">{t("Choose the gate")}</option>
              {info.gates.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </ThemedSelect>
          )}
          {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
          {/* Already a gate tablet: the Make button is greyed out; Remove turns it back into a normal device */}
          <Button type="button" className="h-14 w-full text-base" loading={busy} disabled={!!info.thisTablet || needGate || (!info.isAdmin && !info.gate)} onClick={enroll}>
            {info.thisTablet ? t("This is a gate tablet") : t("Make this a gate tablet")}
          </Button>
          {info.thisTablet && (
            <button
              type="button"
              disabled={removing}
              onClick={() => setConfirmRemove(true)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-red-600 bg-white text-base font-bold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-60"
            >
              {removing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Trash2 className="h-5 w-5" />}
              {t("Remove this gate tablet")}
            </button>
          )}
          <ConfirmDialog
            open={confirmRemove}
            onClose={() => setConfirmRemove(false)}
            title={t("Remove this gate tablet")}
            description={t("Guards can't sign in here with their PIN after this.")}
            confirmText={t("Remove")}
            cancelText={t("Cancel")}
            variant="danger"
            onConfirm={() => void removeTablet()}
          />
        </CardContent>
      </Card>
      )}

      {admin && showDevices && (
        <Card>
          <CardContent className="space-y-2 p-4 sm:p-5">
            <p className="text-lg font-semibold text-zinc-100">{t("Gate tablets")}</p>
            {devices === null ? (
              <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
            ) : devices.length === 0 ? (
              <p className="text-base text-zinc-400">{t("No gate tablets yet")}</p>
            ) : (
              devices.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-zinc-950 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-base font-medium text-zinc-100">{d.name}</p>
                    <p className="truncate text-xs text-zinc-500">
                      {d.createdBy} · {d.lastUsedAt ? formatInstant(d.lastUsedAt) : t("Never used")}
                    </p>
                  </div>
                  {d.revoked ? (
                    <Badge variant="danger">{t("Revoked")}</Badge>
                  ) : (
                    <Button type="button" variant="outline" size="sm" className="h-11" loading={revoking === d.id} onClick={() => void revoke(d.id)}>
                      <Trash2 className="h-4 w-4" />
                      {t("Revoke")}
                    </Button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
