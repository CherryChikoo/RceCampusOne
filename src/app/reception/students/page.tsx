import { requireRole } from "@/lib/auth/helpers";
import { PageIntro } from "@/components/reception/parts";
import { StudentDirectory } from "@/components/reception/student-directory";

export default async function ReceptionStudentDirectoryPage() {
  await requireRole("RECEPTION", "ADMIN");
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageIntro title="Students" subtitle="Search by roll number or name to see where a student is and who to call." />
      <StudentDirectory />
    </div>
  );
}
