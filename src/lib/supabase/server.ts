import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * All of one request's Supabase Auth calls share one 8 s budget. The library retries a slow
 * renewal for up to 30 s (8 s per try): a request (live-updates token, sign-in…) could wait that
 * long. After the budget every further try fails at once.
 */
const AUTH_BUDGET_MS = 8_000;
function budgetFetch(): typeof fetch {
  const deadline = Date.now() + AUTH_BUDGET_MS;
  return (input, init) => {
    const left = deadline - Date.now();
    if (left <= 0) return Promise.reject(new Error("Supabase Auth timed out"));
    return fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(left) });
  };
}

/** keepCookies: a failed renewal never removes the login cookies (Security: only Log out signs out) */
export async function createServerSupabaseClient({ keepCookies = false }: { keepCookies?: boolean } = {}) {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: budgetFetch() },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          // A cleared login (empty value) is ignored when keepCookies is set
          if (keepCookies && cookiesToSet.some(({ value }) => !value)) return;
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing user sessions.
          }
        },
      },
    }
  );
}
