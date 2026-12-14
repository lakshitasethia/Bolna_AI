import { callBudgetLeft, spendCalls } from "./access.ts";
import { dial } from "./dispatch.ts";
import { settleAndNotify } from "./finish.ts";
import { isDone } from "./loads.ts";
import type { Call, Load } from "./types.ts";

// An owner who didn't pick up, or was busy, gets one more call after a short
// wait, as long as nobody on the load has agreed a rate yet.
const MAX_RETRIES = 1;
export const retryAfterMs = () => Math.max(0, Number(process.env.BHAADA_RETRY_SECONDS ?? 60)) * 1000;

export function shouldRetry(load: Load, call: Call): boolean {
  return (
    call.live &&
    (call.retries ?? 0) < MAX_RETRIES &&
    retryAfterMs() > 0 &&
    load.status === "calling" &&
    !load.calls.some((c) => c.agreedRate !== undefined)
  );
}

export function scheduleRetry(load: Load, call: Call, now = Date.now()) {
  const wait = retryAfterMs();
  call.retries = (call.retries ?? 0) + 1;
  // Late updates about the missed call must not touch the next one.
  call.executionId = undefined;
  // Still open, so the load waits for this owner.
  call.status = "ringing";
  call.transcript.push({ who: "agent", text: `No answer. Calling again in ${Math.round(wait / 1000)} seconds.`, at: now });

  setTimeout(async () => {
    if (isDone(call) || load.status !== "calling" || load.calls.some((c) => c.agreedRate !== undefined)) {
      return giveUp(load, call);
    }
    if (callBudgetLeft() < 1) return giveUp(load, call);
    spendCalls(1);
    await dial(load, call);
    if (call.status === "failed") await settleAndNotify(load);
  }, wait);
}

async function giveUp(load: Load, call: Call) {
  if (!isDone(call)) {
    call.status = "no_answer";
    call.endedAt = Date.now();
  }
  await settleAndNotify(load);
}
