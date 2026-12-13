import { requireRole } from "@/lib/auth/helpers";
import { PageIntro } from "@/components/reception/parts";
import { ReceptionAttended } from "@/components/reception/visits";

export default async function ReceptionAttendedPage() {
  await requireRole("RECEPTION", "ADMIN");
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageIntro title="Attended" subtitle="Visitors Reception attended: what happened, the note, who and when." />
      <ReceptionAttended />
    </div>
  );
}
