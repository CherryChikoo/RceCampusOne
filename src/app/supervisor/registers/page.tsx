import { requireRole } from "@/lib/auth/helpers";
import { getRegisterAccess } from "@/lib/registers/access";
import { listAllRegisters } from "@/lib/registers/catalog";
import { getSecurityHiddenRegisters } from "@/lib/registers/security-hidden";
import { RegistersHub } from "@/components/registers/register-pages";

export default async function RegistersPage() {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  const [access, registers, securityHidden] = await Promise.all([getRegisterAccess(user), listAllRegisters(), getSecurityHiddenRegisters()]);
  const creatable = registers.filter((r) => access.canView(r.key) && access.canCreate(r.key)).map((r) => r.key);
  return <RegistersHub viewer={user.role === "GUARD_SUPERVISOR" ? "GUARD_SUPERVISOR" : "SECURITY_SUPERVISOR"} hidden={access.hidden} creatable={creatable} registers={registers} canBuild={true} securityHidden={securityHidden} />;
}
