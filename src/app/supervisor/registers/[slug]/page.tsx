import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/helpers";
import { getRegisterAccess } from "@/lib/registers/access";
import { getRegisterBySlug } from "@/lib/registers/catalog";
import { bookKeysOf, mergedDef, mergedFromSlug } from "@/lib/registers/definitions";
import { RegisterPage } from "@/components/registers/register-pages";

export default async function RegisterDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  const { slug } = await params;
  // Coolie Book / Gate Stock Register: two books as one (the books this login may see), as Security sees them
  const view = mergedFromSlug(slug);
  if (view) {
    const access = await getRegisterAccess(user);
    const books = bookKeysOf(view).filter((k) => access.canView(k));
    if (!books.length) notFound();
    return <RegisterPage registerKey={view} register={mergedDef(view)} viewer={user.role === "GUARD_SUPERVISOR" ? "GUARD_SUPERVISOR" : "SECURITY_SUPERVISOR"} canCreate={books.some((k) => access.canCreate(k))} />;
  }
  // Built-in or portal-created register
  const [def, access] = await Promise.all([getRegisterBySlug(slug), getRegisterAccess(user)]);
  if (!def || !access.canView(def.key)) notFound();
  return <RegisterPage registerKey={def.key} register={def} viewer={user.role === "GUARD_SUPERVISOR" ? "GUARD_SUPERVISOR" : "SECURITY_SUPERVISOR"} canCreate={access.canCreate(def.key)} />;
}
