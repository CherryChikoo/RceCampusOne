"use client";

import { useState } from "react";
import { LogOut, MonitorOff } from "lucide-react";
import { Modal } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { actionErrorMessage } from "@/lib/deployment";
import { showToast } from "@/lib/toast";
import { signOutUserEverywhere } from "@/server/actions/admin";
import { cn } from "@/lib/utils";
import { IconBadge } from "@/components/ui/icon-badge";

/** Admin: confirm, then sign this person out of every device */
export function SignOutEverywhereDialog({
  profileId,
  name,
  onClose,
  onDone,
}: {
  profileId: string | null;
  name: string;
  onClose: () => void;
  onDone?: (info: { at: string; by: string }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (busy) return;
    setError(null);
    onClose();
  }

  async function confirm() {
    if (!profileId) return;
    setBusy(true);
    setError(null);
    try {
      const res: any = await signOutUserEverywhere(profileId);
      if (res?.error) {
        setError(res.error);
      } else {
        showToast({ id: "sign-out-all", message: `${name} is signed out of every device`, tone: "success", durationMs: 4000 });
        onDone?.({ at: res.at, by: res.by });
        onClose();
      }
    } catch (err) {
      setError(actionErrorMessage(err, "Could not sign them out. Please try again."));
    }
    setBusy(false);
  }

  return (
    <Modal open={!!profileId} onClose={close} className="max-w-md">
      <div className="flex flex-col items-center justify-center p-2 sm:p-4 text-center">
        <IconBadge size="lg" className="mb-4">
          <MonitorOff className="h-7 w-7" />
        </IconBadge>
        <h2 className="mb-6 text-xl font-medium text-zinc-100">Sign out {name} from every device?</h2>
        {error && (
          <div role="alert" className="mb-5 flex w-full items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
            {error}
          </div>
        )}
        <div className="flex w-full flex-col-reverse sm:flex-row gap-3">
          <Button type="button" variant="outline" className="flex-1" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" className="flex-1" onClick={confirm} loading={busy}>
            Sign out
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** The button on a person's page (opens the confirmation) */
export function SignOutEverywhereButton({
  profileId,
  name,
  onDone,
  className = "",
}: {
  profileId: string;
  name: string;
  onDone?: (info: { at: string; by: string }) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3.5 rounded-full border border-zinc-800 bg-zinc-900 text-xs font-medium text-zinc-200 hover:bg-zinc-950 hover:border-zinc-700 transition-colors",
          className
        )}
      >
        <LogOut className="h-3.5 w-3.5 text-orange-400" /> Sign out of all devices
      </button>
      <SignOutEverywhereDialog profileId={open ? profileId : null} name={name} onClose={() => setOpen(false)} onDone={onDone} />
    </>
  );
}
