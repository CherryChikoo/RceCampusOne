"use client";

/**
 * The check-in QR's frame (instruction, the square, which scanner to use, "it
 * changes by itself") and the QR-shaped placeholder shown in the square while
 * the QR loads. Kept in this small file so the registers list can show the same
 * frame while the QR screen's code is still loading: nothing moves when the QR
 * arrives.
 */
import type { ReactNode } from "react";
import { Ban, Loader2, ScanLine } from "lucide-react";
import { useT } from "@/components/providers/language-provider";

export function CheckInQrFrame({ inModal = false, children }: { inModal?: boolean; children: ReactNode }) {
  const t = useT();
  return (
    // The QR: as large as the screen allows (in the pop-up: the pop-up's full width, no extra card)
    <section className={inModal ? undefined : "rounded-3xl border border-zinc-800/80 bg-zinc-900 p-4 sm:p-6 shadow-card"}>
      <p className="text-balance text-center text-lg font-semibold leading-snug text-zinc-100">
        {/* In the line, so a wrapped instruction stays centred with its icon */}
        <ScanLine className="-mt-0.5 mr-2 inline-block h-5 w-5 align-middle text-orange-500" aria-hidden="true" />
        {t("Scan with your phone camera to fill the form")}
      </p>
      <div
        className={
          inModal
            ? // Room left by the pop-up's title bar, its padding and the lines of text
              "mx-auto mt-3 aspect-square w-full max-w-[min(32rem,calc(100dvh-20rem))] min-w-[14rem]"
            : // Room left by the top bar, this screen's heading, the card's padding, the text and the bottom bar
              "mx-auto mt-4 aspect-square w-full max-w-[min(30rem,calc(100dvh-24rem))] min-w-[14rem]"
        }
      >
        {children}
      </div>
      {/* UPI apps treat the link as a payment and fail: a simple red alert for the apps not to use */}
      <div role="note" className="mx-auto mt-3 w-fit max-w-full rounded-2xl border border-red-500/25 bg-red-50 px-4 py-2 text-center">
        <p className="flex items-center justify-center gap-2 text-sm font-bold text-red-700">
          <Ban className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t("Do not use PhonePe / Google Pay")}
        </p>
        <p className="mt-0.5 text-balance text-xs font-medium text-red-700/75">{t("Use your phone's Camera or Google Lens")}</p>
      </div>
    </section>
  );
}

/** Where a QR's three corner squares sit (margin 4 + 7 dots of about 41) */
const FINDERS = ["left-[10%] top-[10%]", "right-[10%] top-[10%]", "bottom-[10%] left-[10%]"];

/** Fills the QR's square while it loads: QR-shaped, so the space reads as "a QR is coming". */
export function CheckInQrPlaceholder() {
  const t = useT();
  return (
    <div role="status" className="relative flex h-full w-full flex-col items-center justify-center gap-3 rounded-2xl bg-zinc-950/60 text-zinc-500">
      {FINDERS.map((pos) => (
        <span key={pos} aria-hidden="true" className={`absolute ${pos} h-[17%] w-[17%] rounded-xl border-[6px] border-zinc-800/80`}>
          <span className="absolute inset-[22%] rounded-md bg-zinc-800/80" />
        </span>
      ))}
      <Loader2 className="h-8 w-8 animate-spin" aria-hidden="true" />
      <p className="text-sm">{t("Getting the QR…")}</p>
    </div>
  );
}
