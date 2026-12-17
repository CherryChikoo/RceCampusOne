import { requireRole } from "@/lib/auth/helpers";
import { getHalfDayTimings } from "@/lib/passes/half-day-config";
import { FacultyApplyClient } from "./client";
import { FreshOnReturn } from "@/components/providers/fresh-on-return";
import { renderedAt } from "@/lib/rendered-at";

export default async function FacultyApplyPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireRole("FACULTY");
  const { tab } = await searchParams;
  return (
    <>
      <FreshOnReturn at={renderedAt()} />
      <FacultyApplyClient initialTab={tab === "history" ? "HISTORY" : "APPLY"} halfDay={await getHalfDayTimings()} />
    </>
  );
}
