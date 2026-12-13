import { requireRole } from "@/lib/auth/helpers";
import { PageIntro } from "@/components/reception/parts";
import { VisitorsToday } from "@/components/reception/visitors-today";

export default async function ReceptionVisitorsTodayPage() {
  await requireRole("RECEPTION", "ADMIN");
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageIntro title="Visitors today" subtitle="Everyone who came to the gate today, with In and Out times." />
      <VisitorsToday />
    </div>
  );
}
