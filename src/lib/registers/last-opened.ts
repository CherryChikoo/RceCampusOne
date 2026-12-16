/** The register (or tile) last opened from the Registers list: coming back shows the list at it, glowing */
export const LAST_OPENED_KEY = "gatepass:last-register";

export function rememberOpenedRegister(key: string) {
  try {
    sessionStorage.setItem(LAST_OPENED_KEY, JSON.stringify({ key, at: Date.now() }));
  } catch {}
}
