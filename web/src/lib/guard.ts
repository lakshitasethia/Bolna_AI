import { callBudgetLeft } from "./access.ts";
import { toE164 } from "./bolna.ts";
import { hasPhone, isDone } from "./loads.ts";
import { allLoads } from "./store.ts";
import type { Contact } from "./types.ts";

// How long a placed call can still be ringing or talking before we stop
// treating its number as busy.
const LINE_BUSY_FOR = 10 * 60_000;

// Numbers that already have a real call ringing or in progress.
export function numbersOnACall(now = Date.now()): Set<string> {
  const busy = new Set<string>();
  for (const load of allLoads()) {
    if (now - load.createdAt > LINE_BUSY_FOR) continue;
    for (const call of load.calls) {
      if (call.live && !isDone(call)) busy.add(toE164(call.contact.phone));
    }
  }
  return busy;
}

// Why these owners can't be dialled right now, or null if they can.
export function dialProblem(contacts: Contact[], now = Date.now()): string | null {
  const real = contacts.filter(hasPhone);
  if (!real.length) return null;
  const busy = numbersOnACall(now);
  const onCall = real.find((c) => busy.has(toE164(c.phone)));
  if (onCall) {
    return `${onCall.name || "An owner"} is already on a call from Bhaada. Wait for it to end before calling again.`;
  }
  if (callBudgetLeft(now) < real.length) {
    return "The hourly limit on real calls has been reached. Try again later, or use simulated owners.";
  }
  return null;
}
