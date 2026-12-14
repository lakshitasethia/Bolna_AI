// Bolna custom function `report_outcome`: the agent calls this once, at the
// end of the conversation, with how the call ended.
import { recordLock } from "@/lib/board.ts";
import { parseRupees, readParams, toolAuthorized } from "@/lib/bolna.ts";
import { settleAndNotify } from "@/lib/finish.ts";
import { closeUnreported } from "@/lib/loads.ts";
import { beginDetails, closeEarly, logTurn } from "@/lib/collect.ts";
import { findCall } from "@/lib/store.ts";
import type { CallStatus } from "@/lib/types.ts";

const OUTCOMES: Record<string, CallStatus> = {
  AGREED: "agreed",
  NOT_FREE: "not_free",
  TOO_EXPENSIVE: "too_expensive",
  CALL_LATER: "call_later",
  WRONG_PERSON: "call_later",
};

export async function POST(req: Request) {
  if (!toolAuthorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const p = await readParams(req);
  const found = findCall(p.load_id, p.call_id);
  if (!found) return Response.json({ error: "Unknown load or call." }, { status: 404 });

  const { load, call } = found;
  // A call that already has its outcome can't be changed by a second report.
  if (call.endedAt !== undefined) return Response.json({ ok: true, say: "Dhanyavaad!" });
  const status = OUTCOMES[(p.outcome ?? "").toUpperCase()];
  if (!status) return Response.json({ error: `outcome must be one of ${Object.keys(OUTCOMES).join(", ")}` }, { status: 400 });

  if (status === "agreed") {
    // Only a rate our rules produced can be booked: one we accepted, or one we offered.
    const rate = parseRupees(p.final_rate);
    const approved = rate === call.agreedRate || call.offers.includes(rate);
    if (!approved || rate > load.ceiling) {
      return Response.json({
        ok: false,
        say: "Ek minute, rate confirm karna padega. Main office se baat karke callback karti hoon.",
      });
    }
    const fresh = call.agreedRate !== rate;
    call.agreedRate = rate;
    // The owner took one of our offers without the agent submitting it first.
    if (fresh) recordLock(load, call, Date.now());
    // The numbers are collected and read back by the server (note_details).
    // Reported before that started: start it now instead of booking blind.
    if (!call.details) {
      const say = `ठीक है, ${beginDetails(load, call)}`;
      logTurn(call, "agent", say);
      return Response.json({ ok: false, retry: "details", say });
    }
    // Reported part-way, usually because the owner had to go: book what we
    // have, flagged for a person to confirm.
    if (call.details.stage !== "done") closeEarly(call, p.vehicle_number, p.driver_phone);
  }

  // An agreed call was recorded above, by closeEarly or earlier by note_details.
  if (status === "call_later") {
    // An explicit "call later" or "wrong person" is not a booking.
    call.agreedRate = undefined;
    closeUnreported(call, Date.now());
  } else if (status !== "agreed") {
    // Keep "outbid" when the agent reports a decline that the board caused.
    call.status = status === "too_expensive" && call.status === "outbid" ? "outbid" : status;
    call.endedAt = Date.now();
  }
  await settleAndNotify(load);

  const name = call.contact.name.split(" ")[0];
  const say = status === "agreed" ? `धन्यवाद ${name} जी। दस मिनट में फ़ाइनल कन्फ़र्मेशन भेजती हूँ। नमस्ते।` : `धन्यवाद ${name} जी। नमस्ते।`;
  logTurn(call, "agent", say);
  return Response.json({ ok: true, end: true, say });
}

export const GET = POST;
