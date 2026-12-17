"use client";

import Image from "next/image";
import { Languages } from "lucide-react";
import { useLang, useT } from "@/components/providers/language-provider";
import { LANGS } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { InlineSelectContext } from "@/components/ui/themed-select";

/**
 * The language choice on the visitor's own phone: two big buttons with the full words
 * ("English" | "తెలుగు"), the chosen one solid coral. Kept on this phone for next time.
 */
function VisitorLanguageSwitch() {
  const { lang, setLang } = useLang();
  return (
    <div role="radiogroup" aria-label="Language / భాష" className="flex items-center gap-2">
      <Languages className="h-5 w-5 shrink-0 text-zinc-500" aria-hidden="true" />
      <div className="grid flex-1 grid-cols-2 gap-1 rounded-full border border-zinc-800 bg-zinc-950 p-1">
        {LANGS.map((l) => {
          const on = lang === l.code;
          return (
            <button
              key={l.code}
              type="button"
              role="radio"
              aria-checked={on}
              lang={l.code}
              onClick={() => !on && setLang(l.code)}
              className={cn(
                "h-11 rounded-full px-4 text-base font-semibold transition-[background-color,color] duration-200",
                on
                  ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(210,52,32,0.75)]"
                  : "text-zinc-300 hover:bg-white hover:text-zinc-100"
              )}
            >
              {l.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Frame of every page on the visitor's own phone (no login): a white top card with the college
 * logo and the language buttons, then one narrow column with large touch targets.
 */
export function PhoneShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="min-h-dvh bg-zinc-950 text-zinc-100">
      <div className="mx-auto w-full max-w-md px-4 pb-[max(35vh,calc(2rem+env(safe-area-inset-bottom)))] pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <header className="mb-5 space-y-4 rounded-3xl border border-zinc-800/80 bg-white px-4 pb-4 pt-5 shadow-card">
          <Image
            src="/brand/logo-full.webp"
            alt="Ramachandra College of Engineering (Autonomous)"
            width={900}
            height={192}
            priority
            sizes="(max-width: 640px) 80vw, 320px"
            className="mx-auto h-auto w-full max-w-[260px]"
          />
          <p className="flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-wider text-orange-600">
            <span className="h-1.5 w-1.5 rounded-full bg-orange-500" aria-hidden="true" />
            {t("Visitor check-in")}
            <span className="h-1.5 w-1.5 rounded-full bg-orange-500" aria-hidden="true" />
          </p>
          <VisitorLanguageSwitch />
        </header>
        {/* Lists open right under their box (no pop-up from the bottom of the screen) */}
        <InlineSelectContext.Provider value={true}>
          <main>{children}</main>
        </InlineSelectContext.Provider>
      </div>
    </div>
  );
}
