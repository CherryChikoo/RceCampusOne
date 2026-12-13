"use client";

/**
 * The sidebar's "VIP guests" link: always for Directors, Deans and Admin; for staff logins
 * Admin allowed, after one small check (cached in the browser). Others never ask.
 */
import { useEffect } from "react";
import { prefetchGateData, useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { VIP_ALWAYS_ROLES, VIP_GRANTABLE_ROLES, VIP_PAGE } from "./shared";

export function useVipPage(role: string): string | null {
  const always = (VIP_ALWAYS_ROLES as readonly string[]).includes(role);
  const ask = (VIP_GRANTABLE_ROLES as readonly string[]).includes(role);
  const { data } = useGateData<{ allowed: boolean } | { error: string }>(
    ask ? "vip-access" : null,
    () => callGate("getVipAccess", [], 15_000) as Promise<{ allowed: boolean }>,
    []
  );
  const allowed = always || (ask && !!data && "allowed" in data && data.allowed);
  // A moment after the page settles: the guest list loads quietly, so VIP guests opens at once
  useEffect(() => {
    if (!allowed) return;
    const id = setTimeout(() => prefetchGateData("vip-mine|OPEN|1", () => callGate("getMyVipGuests", ["OPEN", 1], 15_000), []), 2500);
    return () => clearTimeout(id);
  }, [allowed]);
  return allowed ? VIP_PAGE[role] ?? null : null;
}
