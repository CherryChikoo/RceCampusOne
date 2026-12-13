-- Central Reception login + what Reception recorded for a visitor (Supabase → SQL Editor).
-- Run as TWO separate queries, in order: a new enum value cannot be used in
-- the same transaction that adds it. Safe to run more than once.

-- ── Query 1 ─────────────────────────────────────────────────
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'RECEPTION';

-- ── Query 2 ─────────────────────────────────────────────────
-- Reception: outcome (what happened), an optional note, who and when
ALTER TABLE public.visit_passes ADD COLUMN IF NOT EXISTS reception_outcome text;
ALTER TABLE public.visit_passes ADD COLUMN IF NOT EXISTS reception_note text;
ALTER TABLE public.visit_passes ADD COLUMN IF NOT EXISTS reception_by_name text;
ALTER TABLE public.visit_passes ADD COLUMN IF NOT EXISTS reception_at timestamptz;

-- Live updates: Reception may also listen on the "gatepass-live" channel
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
      AND p.role::text IN ('SECURITY', 'ADMIN', 'SECURITY_SUPERVISOR', 'ESTATE_MANAGER', 'CIVIL_ENGINEER', 'CIVIL_SUPERVISOR', 'RECEPTION')
  );
$$;

REVOKE ALL ON FUNCTION public.gatepass_is_gate_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gatepass_is_gate_staff() TO authenticated;
