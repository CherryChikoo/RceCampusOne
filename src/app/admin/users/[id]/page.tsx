import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/helpers";
import { getUserFullHistory } from "@/server/actions/admin";
import { readSignedOutInfo } from "@/lib/auth/sign-out-all";
import { prisma } from "@/lib/db/prisma";
import { UserDetailClient } from "./client";
import { FreshOnReturn } from "@/components/providers/fresh-on-return";
import { renderedAt } from "@/lib/rendered-at";

export default async function UserDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const currentUser = await requireRole("ADMIN", "FACULTY", "WARDEN");

  // Admin only: when this person was last signed out of all devices, and by whom.
  // Loaded alongside the history (not after it), so the page opens sooner.
  const [targetUser, signedOut] = await Promise.all([
    getUserFullHistory(id),
    currentUser.role === "ADMIN"
      ? prisma.profile
          .findUnique({ where: { id }, select: { userId: true } })
          .then((p) => (p ? readSignedOutInfo(p.userId) : null))
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  if (!targetUser) {
    notFound();
  }

  return (
    <>
    <FreshOnReturn at={renderedAt()} />
    <UserDetailClient
      currentUser={currentUser}
      targetUser={targetUser}
      signedOut={signedOut}
    />
    </>
  );
}
