"use client";

import { useT } from "@/components/providers/language-provider";
import { MERGED_VIEWS, REGISTER_BY_KEY, mergedKeyOfBook, type RegisterKey } from "@/lib/registers/definitions";
import { cn } from "@/lib/utils";

/**
 * Which book a record is in, as a small coloured tag. The two books of a pair get their own
 * colours (the same as the Work for tags): Siros Venture violet, College teal; daily labour violet,
 * labour contract teal. Any other book: a neutral tag with its name.
 */
export function BookTag({ book, className }: { book: string; className?: string }) {
  const t = useT();
  const view = mergedKeyOfBook(book);
  const i = view ? (MERGED_VIEWS[view].books as readonly string[]).indexOf(book) : -1;
  const v = view ? MERGED_VIEWS[view] : null;
  // Coolie / stock pairs: "Siros Venture" and "College"; the labour pair: its two labour types
  const label = v && i >= 0 ? (i === 1 && v.typed ? "College" : v.values[i]) : REGISTER_BY_KEY[book as RegisterKey]?.title ?? book;
  return (
    <span
      title={t(REGISTER_BY_KEY[book as RegisterKey]?.title ?? book)}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-2.5 py-0.5 text-[12px] font-semibold ring-1 ring-inset",
        i === 0 ? "bg-violet-500/10 text-violet-700 ring-violet-500/25" : i === 1 ? "bg-teal-500/10 text-teal-700 ring-teal-500/25" : "bg-zinc-950 text-zinc-300 ring-zinc-800",
        className
      )}
    >
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", i === 0 ? "bg-violet-500" : i === 1 ? "bg-teal-500" : "bg-zinc-500")} aria-hidden="true" />
      <span className="truncate">{t(label)}</span>
    </span>
  );
}
