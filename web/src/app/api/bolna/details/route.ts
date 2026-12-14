// Bolna custom function `note_details`: once a rate is agreed, the agent sends
// every reply the owner gives, word for word, and says back what we return.
// The server joins the pieces of the vehicle and driver numbers, reads them
// back, and books once the owner says they're right.
import { readParams, toolAuthorized } from "@/lib/bolna.ts";
import { noteDetail } from "@/lib/collect.ts";
import { settleAndNotify } from "@/lib/finish.ts";
import { isDone } from "@/lib/loads.ts";
import { findCall } from "@/lib/store.ts";

export async function POST(req: Request) {
  if (!toolAuthorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const p = await readParams(req);
  const found = findCall(p.load_id, p.call_id);
  if (!found) return Response.json({ error: "Unknown load or call. Tell the owner you'll call back." }, { status: 404 });

  const { load, call } = found;
  if (isDone(call)) return Response.json({ ok: true, end: true, say: "धन्यवाद! नमस्ते।" });
  if (call.agreedRate === undefined) {
    return Response.json({ ok: false, say: "पहले रेट तय कर लेते हैं। आपका रेट क्या है?" });
  }

  const reply = noteDetail(load, call, p.heard ?? "");
  if (reply.end) await settleAndNotify(load);
  return Response.json({ ok: true, end: reply.end ?? false, say: reply.say });
}
