import { closeUnreported, isDone } from "./loads.ts";
import type { Load } from "./types.ts";

// Loads go to the browser. Without the desk passcode, phone numbers are cut to
// their last four digits, so a shared load link doesn't leak owners' numbers.
const mask = (phone: string | undefined) => {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : (phone ?? "");
};

export function forBrowser(load: Load, full: boolean): Load {
  if (full) return load;
  return {
    ...load,
    transporterPhone: load.transporterPhone && mask(load.transporterPhone),
    calls: load.calls.map((c) => ({ ...c, contact: { ...c.contact, phone: c.contact.phone && mask(c.contact.phone) } })),
  };
}

// Bolna stops a call at 7 minutes. A real call still open long after that
// missed its final update; close it the way a dropped line is closed so the
// load can settle instead of hanging.
export const STALE_AFTER = 12 * 60_000;

export function closeStale(load: Load, now = Date.now()): boolean {
  let closed = false;
  for (const call of load.calls) {
    if (!call.live || isDone(call)) continue;
    if (now - (call.startedAt ?? load.createdAt) > STALE_AFTER) {
      closeUnreported(call, now);
      closed = true;
    }
  }
  return closed;
}
