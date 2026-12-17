import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/helpers";
import { getUserFullHistory } from "@/server/actions/admin";
import { UserDetailClient } from "@/app/admin/users/[id]/client";
import { FreshOnReturn } from "@/components/providers/fresh-on-return";
import { renderedAt } from "@/lib/rendered-at";

export default async function HodStudentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const currentUser = await requireRole("FACULTY_ADMIN");

  // getUserFullHistory enforces department scope and returns null otherwise
  const targetUser = await getUserFullHistory(id);

  if (!targetUser) {
    notFound();
  }

  return (
    <>
    <FreshOnReturn at={renderedAt()} />
    <UserDetailClient
      currentUser={currentUser}
      targetUser={targetUser}
    />
    </>
  );
}
