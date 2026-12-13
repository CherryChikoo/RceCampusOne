import { requireRole } from "@/lib/auth/helpers";
import { PageIntro } from "@/components/reception/parts";
import { FacultyDirectory } from "@/components/reception/faculty-directory";

export default async function ReceptionFacultyDirectoryPage() {
  await requireRole("RECEPTION", "ADMIN");
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageIntro title="Faculty and staff" subtitle="Find a faculty or staff member, their phone number and whether they are out today." />
      <FacultyDirectory />
    </div>
  );
}
