-- Security Supervisor (new): supervises the guards — duty plan, attendance, guard accounts and PINs,
-- register switches, signing guards out — and sees every pass and register (view-only: no entries,
-- no verifying). The old SECURITY_SUPERVISOR role stays as it is and is shown as "Campus Supervisor".
-- Run as TWO separate queries, in order: a new enum value cannot be used in the same transaction
-- that adds it. Safe to run more than once.

-- ── Query 1 ─────────────────────────────────────────────────
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'GUARD_SUPERVISOR';

-- ── Query 2 ─────────────────────────────────────────────────
-- Live updates: the Security Supervisor may also listen on the "gatepass-live" channel
CREATE OR REPLACE FUNCTION public.gatepass_is_gate_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p."userId" = auth.uid()::text
      AND p.active
      AND p.role::text IN ('SECURITY', 'ADMIN', 'SECURITY_SUPERVISOR', 'GUARD_SUPERVISOR', 'ESTATE_MANAGER', 'CIVIL_ENGINEER', 'CIVIL_SUPERVISOR', 'RECEPTION')
  );
$$;

REVOKE ALL ON FUNCTION public.gatepass_is_gate_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gatepass_is_gate_staff() TO authenticated;
