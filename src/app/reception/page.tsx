import { requireRole } from "@/lib/auth/helpers";
import { PageIntro } from "@/components/reception/parts";
import { ReceptionInside } from "@/components/reception/visits";

export default async function ReceptionInsidePage() {
  await requireRole("RECEPTION", "ADMIN");
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageIntro title="Inside now" subtitle="Visitors who came to meet someone. If the faculty is busy or away, attend them and give the exit code." />
      <ReceptionInside />
    </div>
  );
}
