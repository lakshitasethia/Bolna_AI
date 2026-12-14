import { createHash, timingSafeEqual } from "node:crypto";

// Real calls cost money and ring real phones, so the desk asks for a passcode
// before it dials anyone. Only its SHA-256 lives here. To change it, set
// DESK_PASSCODE_SHA256 on the server to the new passcode's hash.
const DEFAULT_HASH = "f7ac3915a161263ad1462f4f63ca60dab2192cc459fbf69b77b037329f9bd83e";

export const PASSCODE_HEADER = "x-desk-passcode";

export function passcodeOk(given: string | null | undefined): boolean {
  if (!given) return false;
  const want = Buffer.from(process.env.DESK_PASSCODE_SHA256 || DEFAULT_HASH, "hex");
  const got = createHash("sha256").update(given.trim()).digest();
  return want.length === got.length && timingSafeEqual(want, got);
}

// A ceiling on real calls per hour across the whole server, so a leaked
// passcode can't run up the Bolna bill.
const dialled: number[] = [];
const HOUR = 60 * 60 * 1000;

export function callBudgetLeft(now = Date.now()): number {
  const limit = Number(process.env.BHAADA_MAX_CALLS_PER_HOUR) || 30;
  while (dialled.length && now - dialled[0] > HOUR) dialled.shift();
  return limit - dialled.length;
}

export function spendCalls(n: number, now = Date.now()) {
  for (let i = 0; i < n; i++) dialled.push(now);
}
