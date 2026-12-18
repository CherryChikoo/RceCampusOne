import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/helpers";
import { getRegisterAccess } from "@/lib/registers/access";
import { getRegisterBySlug } from "@/lib/registers/catalog";
import { RegisterPage } from "@/components/registers/register-pages";
import { bookKeysOf, mergedDef, mergedFromSlug } from "@/lib/registers/definitions";

export default async function RegisterDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  const { slug } = await params;
  // Coolie Book / Gate Stock Register / Labour book: two books as one, filtered inside (as Security sees them).
  // Each record opens in its own book, so who may verify / pay stays per book.
  const view = mergedFromSlug(slug);
  if (view) {
    const access = await getRegisterAccess(user);
    if (!bookKeysOf(view).some((k) => access.canView(k))) notFound();
    return <RegisterPage registerKey={view} register={mergedDef(view)} viewer="ESTATE_MANAGER" estateRole={user.role} canCreate={false} />;
  }
  // Built-in or portal-created register
  const [def, access] = await Promise.all([getRegisterBySlug(slug), getRegisterAccess(user)]);
  if (!def || !access.canView(def.key)) notFound();
  return <RegisterPage registerKey={def.key} register={def} viewer="ESTATE_MANAGER" estateRole={user.role} canCreate={false} />;
}
