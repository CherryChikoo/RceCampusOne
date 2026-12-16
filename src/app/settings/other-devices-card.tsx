"use client";

import { useState } from "react";
import { MonitorSmartphone, MonitorOff } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { actionErrorMessage } from "@/lib/deployment";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/primitives";
import { showToast } from "@/lib/toast";
import { signOutOtherDevices } from "@/server/actions/sessions";
import { IconBadge } from "@/components/ui/icon-badge";

/** Settings (everyone except Security): sign out of every other device, keep this one */
export function OtherDevicesCard() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (busy) return;
    setOpen(false);
    setError(null);
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const res: any = await signOutOtherDevices();
      if (res?.error) {
        setError(res.error);
      } else {
        showToast({ id: "sign-out-others", message: "Signed out of all other devices", tone: "success", durationMs: 4000 });
        setOpen(false);
      }
    } catch (err) {
      setError(actionErrorMessage(err, "Could not sign out the other devices. Please try again."));
    }
    setBusy(false);
  }

  return (
    <Card>
      <CardHeader className="border-b border-zinc-800/80 pb-4">
        <CardTitle className="text-base font-medium flex items-center gap-2 text-zinc-100">
          <span className="icon-tile flex h-8 w-8 items-center justify-center rounded-full">
            <MonitorSmartphone className="h-4 w-4" />
          </span>
          {t("Devices")}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-5 sm:p-6">
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(true)}>
          <MonitorOff className="h-4 w-4 text-orange-400" />
          {t("Sign out of all other devices")}
        </Button>
      </CardContent>
      <Modal open={open} onClose={close} className="max-w-md">
        <div className="flex flex-col items-center justify-center p-2 sm:p-4 text-center">
          <IconBadge size="lg" className="mb-4">
            <MonitorOff className="h-7 w-7" />
          </IconBadge>
          <h2 className="mb-6 text-xl font-medium text-zinc-100">{t("Sign out of all other devices?")}</h2>
          {error && (
            <div role="alert" className="mb-5 flex w-full items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
              {t(error)}
            </div>
          )}
          <div className="flex w-full flex-col-reverse sm:flex-row gap-3">
            <Button type="button" variant="outline" className="flex-1" onClick={close} disabled={busy}>
              {t("Cancel")}
            </Button>
            <Button type="button" className="flex-1" onClick={confirm} loading={busy}>
              {t("Sign out")}
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
