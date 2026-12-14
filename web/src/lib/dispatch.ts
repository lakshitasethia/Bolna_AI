import { callBudgetLeft, spendCalls } from "./access.ts";
import { placeCall } from "./bolna.ts";
import { startSim } from "./simulate.ts";
import type { Call, Load } from "./types.ts";

// Starts every agent on a load at once: real Bolna calls for owners with a
// number, simulated owners for the rest. Bolna queues any calls past the
// account's concurrency limit and dials them as lines free up.
export async function dispatch(load: Load) {
  startSim(load);
  const live = load.calls.filter((call) => call.live);
  const allowed = Math.max(0, callBudgetLeft());
  spendCalls(Math.min(allowed, live.length));
  await Promise.all(
    live.map((call, i) =>
      i < allowed ? dial(load, call) : notPlaced(call, "the hourly limit on real calls has been reached"),
    ),
  );
}

// Places (or places again) one real call.
export async function dial(load: Load, call: Call) {
  try {
    call.executionId = await placeCall(load, call);
    call.status = "ringing";
    call.startedAt ??= Date.now();
  } catch (err) {
    notPlaced(call, (err as Error).message);
  }
}

function notPlaced(call: Call, why: string) {
  call.status = "failed";
  call.endedAt = Date.now();
  call.transcript.push({ who: "agent", text: `Call not placed: ${why}`, at: Date.now() });
}
