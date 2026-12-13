import { requireRole } from "@/lib/auth/helpers";
import { PageIntro } from "@/components/reception/parts";
import { ReceptionInside } from "@/components/reception/visits";

export default async function ReceptionInsidePage() {
  await requireRole("RECEPTION", "ADMIN");
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageIntro
        title="Faculty visitors"
        subtitle="Only visitors who came to meet a faculty or staff member and are still inside. If the faculty is busy or away, attend them and give the exit code. Everyone who came today is in Today's visitors."
      />
      <ReceptionInside />
    </div>
  );
}
