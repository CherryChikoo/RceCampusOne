/**
 * Exit codes at the gate (client side): how a finished meeting ended. The code entry itself
 * is in visit-code.tsx; the chips and detail lines are in visit-chips.tsx.
 */

/**
 * Left without the code / the host's confirmation, so it is flagged (amber). exit_method:
 * OVERRIDE (Head Security / Admin with a reason) and the older NO_CONFIRMATION (Nov 30 - Dec 13).
 * CODE and HOST_CONFIRMED are normal exits.
 */
export function exitedWithoutHost(exitMethod: string | null | undefined): boolean {
  return exitMethod === "NO_CONFIRMATION" || exitMethod === "OVERRIDE";
}
