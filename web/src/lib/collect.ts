// What the server does with each reply on a real call once the rate is agreed,
// shared by the `note_details`, `submit_quote` and `report_outcome` tools.
import { contextFor, detailQuestion, type DetailReply, type DetailResult, hearDetail, resultOf, startDetails } from "./details.ts";
import { normalizeMobile, normalizeVehicle } from "./vehicle.ts";
import type { Call, Load, Turn } from "./types.ts";

// Bolna only sends a transcript once a call ends. Until then the desk shows the
// lines the tools saw, which the final transcript replaces.
export function logTurn(call: Call, who: Turn["who"], text: string | undefined, at = Date.now()) {
  if (!call.live || call.transcriptFinal || !text?.trim()) return;
  call.transcript.push({ who, text: text.trim(), at });
}

/** Starts collecting the truck and driver numbers. Returns the first question. */
export function beginDetails(load: Load, call: Call): string {
  call.details ??= startDetails();
  return detailQuestion(call.details, contextFor(call, load.pickup));
}

/** Records how an agreed call ended, with the numbers the server collected. */
export function finishAgreed(call: Call, result: DetailResult, now = Date.now()) {
  call.vehicle = result.vehicle;
  call.driverPhone = result.driverPhone;
  call.detailsToCheck = result.toCheck;
  call.status = "agreed";
  call.endedAt = now;
}

/** One reply from the owner while the numbers are being collected. */
export function noteDetail(load: Load, call: Call, heard: string, now = Date.now()): DetailReply {
  call.details ??= startDetails();
  logTurn(call, "owner", heard, now);
  const reply = hearDetail(call.details, heard, contextFor(call, load.pickup));
  logTurn(call, "agent", reply.say, now);
  if (reply.result) finishAgreed(call, reply.result, now);
  return reply;
}

/**
 * The agent reported AGREED before the numbers were confirmed, usually because
 * the owner had to go. Book with what we have, flagged for a person, and fill
 * any gap with a valid number the agent passed itself.
 */
export function closeEarly(call: Call, rawVehicle?: string, rawPhone?: string, now = Date.now()) {
  const result = resultOf(call.details ?? startDetails());
  const vehicle = normalizeVehicle(rawVehicle);
  const phone = normalizeMobile(rawPhone);
  if (!normalizeVehicle(result.vehicle) && vehicle) result.vehicle = vehicle;
  if (!normalizeMobile(result.driverPhone) && phone) result.driverPhone = phone;
  result.toCheck = true;
  if (call.details) call.details.stage = "done";
  finishAgreed(call, result, now);
}
