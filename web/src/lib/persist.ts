// Keeps loads across restarts. The free Render server sleeps and every deploy
// restarts it, which used to wipe every load. With an Upstash Redis database
// (UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN), loads are saved a few
// seconds after they change and read back when the server starts. Without
// those, nothing is saved, as before.
import { closeUnreported, isDone, settle } from "./loads.ts";
import { allLoads, restoreLoads } from "./store.ts";
import type { Load } from "./types.ts";

const KEY = "bhaada:loads";
const KEEP = 200; // most recent loads kept
const EVERY_MS = 3000;

const url = () => process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
const token = () => process.env.UPSTASH_REDIS_REST_TOKEN;
export const persistenceOn = () => Boolean(url() && token());

async function redis(command: (string | number)[]): Promise<unknown> {
  const res = await fetch(url()!, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Upstash returned ${res.status}`);
  return ((await res.json()) as { result?: unknown }).result;
}

// What gets saved: the most recent loads, without the simulated owners' timers.
export function snapshot(loads: Load[] = allLoads()): string {
  return JSON.stringify([...loads].sort((a, b) => b.createdAt - a.createdAt).slice(0, KEEP));
}

let last = "";
let timer: ReturnType<typeof setInterval> | undefined;

export async function startPersistence() {
  if (!persistenceOn() || timer) return;
  try {
    const saved = await redis(["GET", KEY]);
    if (typeof saved === "string") {
      const loads = JSON.parse(saved) as Load[];
      restoreLoads(loads.map(interrupted));
      last = saved;
    }
  } catch (err) {
    console.error("Couldn't read saved loads:", (err as Error).message);
  }
  timer = setInterval(save, EVERY_MS);
  timer.unref?.();
}

async function save() {
  const now = snapshot();
  if (now === last) return;
  try {
    await redis(["SET", KEY, now]);
    last = now;
  } catch (err) {
    console.error("Couldn't save loads:", (err as Error).message);
  }
}

// A load that was still calling when the server stopped can't carry on: its
// simulated owners' timers and the tools' state are gone. Close every open
// call the way a dropped line is closed (a rate already agreed still books,
// flagged for a person), then settle the load.
export function interrupted(load: Load, now = Date.now()): Load {
  if (load.status !== "calling") return load;
  for (const call of load.calls) {
    if (isDone(call)) continue;
    if (call.live) closeUnreported(call, now);
    else {
      call.status = "failed";
      call.endedAt = now;
    }
  }
  settle(load, now);
  return load;
}
