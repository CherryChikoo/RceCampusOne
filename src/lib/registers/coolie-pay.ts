/**
 * Coolie payments: one small supplement row (kind "PAYMENT") per coolie per
 * entry, saved by the Civil Engineer. Pure helpers, safe for the browser.
 */
export const PAYMENT_KIND = "PAYMENT";
/** A later change of a paid coolie's amount (the payment itself stays; the newest change counts) */
export const PAYMENT_EDIT_KIND = "PAYMENT_EDIT";

export type CooliePayment = {
  index: number;
  amount: number | null;
  mode: string;
  remark: string | null;
  /** The working day the payment is for */
  date: string;
  by: string;
  at: string;
  /** The amount was changed after paying (who changed it last) */
  amountBy?: string;
};

type Supp = { kind: string; data: unknown; createdAt: Date | string; recordedByName?: string | null };

/** The payments made on an entry, by the coolie's row number (the first one counts) */
export function coolieSupplementPayments(supplements: Supp[]): Map<number, CooliePayment> {
  const out = new Map<number, CooliePayment>();
  const sorted = supplements
    .filter((s) => s.kind === PAYMENT_KIND)
    .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  for (const s of sorted) {
    const d = (s.data ?? {}) as Record<string, unknown>;
    const index = Number(d.index);
    if (d.group !== "workers" || !Number.isInteger(index) || out.has(index)) continue;
    out.set(index, {
      index,
      amount: typeof d.amount === "number" ? d.amount : null,
      mode: typeof d.mode === "string" ? d.mode : "",
      remark: typeof d.remark === "string" && d.remark ? d.remark : null,
      date: typeof d.date === "string" ? d.date : "",
      by: s.recordedByName ?? "",
      at: new Date(s.createdAt).toISOString(),
    });
  }
  // Amounts added / changed later ("Mark all paid" first, amounts afterwards): the newest change counts
  const edits = supplements
    .filter((s) => s.kind === PAYMENT_EDIT_KIND)
    .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  for (const s of edits) {
    const d = (s.data ?? {}) as Record<string, unknown>;
    const p = out.get(Number(d.index));
    if (!p || d.group !== "workers" || typeof d.amount !== "number") continue;
    p.amount = d.amount;
    p.amountBy = s.recordedByName ?? "";
  }
  return out;
}
