import type { RateLimitConfig } from "@/lib/auth/rate-limiter";
import { clientIp, overLimitShared, readJsonBody, submitVisitRequest, TOO_MANY, VISIT_LIMITS, visitJson } from "@/lib/visits/requests";

/**
 * POST /api/visit/submit { t, data, hostProfileId? } (public: the visitor's phone)
 * -> { ok:true, name, at, forStudent? } | { ok:false, error }
 * A parent found by roll number sends data.studentRoll + data.parentWho (or their
 * typed details); the server fills the rest from the student's record and
 * answers with the student's name (forStudent: true), never the parent's.
 * The phone just shows "Your details are sent" with the name and time (kept on
 * the phone); it never asks the server again. See src/lib/visits/requests.ts.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await readJsonBody(req);
  if (!body) return visitJson({ ok: false, error: "Please check the details" }, 400);
  const token = typeof body.t === "string" ? body.t.slice(0, 200) : "";
  // The phone number the visitor typed (if any): one number cannot flood Security with requests
  const rawData = body.data && typeof body.data === "object" ? (body.data as Record<string, unknown>) : {};
  const phoneKey = typeof rawData.phone === "string" ? rawData.phone.replace(/\D/g, "").slice(-10) : "";
  const checks: [string, RateLimitConfig][] = [
    [`submit:${clientIp(req)}`, VISIT_LIMITS.submitIp],
    [`submit-t:${token}`, VISIT_LIMITS.submitToken],
  ];
  if (phoneKey.length >= 8) checks.push([`submit-p:${phoneKey}`, VISIT_LIMITS.submitPhone]);
  if (await overLimitShared(checks)) {
    return visitJson({ ok: false, error: TOO_MANY }, 429);
  }
  try {
    return visitJson(await submitVisitRequest(body));
  } catch (err: any) {
    console.error("[visit] submit failed:", err?.message);
    return visitJson({ ok: false, error: "Could not send. Please try again." }, 500);
  }
}
