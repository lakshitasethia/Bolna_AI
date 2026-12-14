// Bolna custom function `submit_quote`: the agent calls this every time the
// truck owner names a price, and says back what we return. Decisions use the
// load's shared board, so a rate another agent has locked lowers this one's
// budget the moment it happens.
import { declineStatus, quoteGuard, recordLock, recordOutbid, termsFor } from "@/lib/board.ts";
import { parseRupees, readParams, toolAuthorized } from "@/lib/bolna.ts";
import { beginDetails, logTurn, noteDetail } from "@/lib/collect.ts";
import { settleAndNotify } from "@/lib/finish.ts";
import { rupeesInWords } from "@/lib/hindi.ts";
import { isDone } from "@/lib/loads.ts";
import { decide, plausibleQuote, sayFor } from "@/lib/negotiate.ts";
import { findCall } from "@/lib/store.ts";

export async function POST(req: Request) {
  if (!toolAuthorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const p = await readParams(req);
  const found = findCall(p.load_id, p.call_id);
  if (!found) return Response.json({ error: "Unknown load or call. Tell the owner you'll call back." }, { status: 404 });

  const { load, call } = found;
  // Once a rate is agreed it's fixed, and whatever the agent sends here is part
  // of a vehicle or driver number, so it goes to the detail collector.
  if (!isDone(call) && call.details) {
    const reply = noteDetail(load, call, p.quote ?? "");
    if (reply.end) await settleAndNotify(load);
    return Response.json({ action: "continue", rate: call.agreedRate, end: reply.end ?? false, say: reply.say });
  }
  logTurn(call, "owner", p.quote);
  const quote = parseRupees(p.quote);
  const plausible = plausibleQuote(quote, load.ceiling);
  const guarded = quoteGuard(call);
  if (guarded) return Response.json(guarded);
  if (!plausible) {
    // No number at all, before any price: the agent skipped asking if the truck is free.
    const say =
      !/\d/.test(p.quote ?? "") && call.quotes.length === 0
        ? "पहले यह बताइए, क्या आपकी गाड़ी इस लोड के लिए खाली है?"
        : "आपका रेट क्या है? पूरा बताइए, कितने हज़ार रुपये?";
    logTurn(call, "agent", say);
    return Response.json({ action: "ask_again", say });
  }

  const isFinal = /^(true|yes|1|haan)$/i.test(p.is_final ?? "");
  const terms = termsFor(load, call);
  const decision = decide(terms, { offers: call.offers, quotes: call.quotes }, quote, isFinal);
  const now = Date.now();
  call.quotes.push(quote);
  call.status = "talking";

  if (decision.action === "counter") {
    call.offers.push(decision.offer);
    call.rival = terms.rival;
  }
  let say = sayFor(decision, call.contact.name.split(" ")[0], terms.rival);
  if (decision.action === "accept") {
    call.agreedRate = decision.rate;
    recordLock(load, call, now);
    say = `ठीक है ${call.contact.name.split(" ")[0]} जी, ${rupeesInWords(decision.rate)} रुपये पक्का। ${beginDetails(load, call)}`;
  }
  if (decision.action === "decline") {
    call.status = declineStatus(load, call, terms.rival);
    if (call.status === "outbid") recordOutbid(load, call, terms.rival!, now);
  }

  logTurn(call, "agent", say, now);
  return Response.json({ ...decision, rival: terms.rival ?? null, say });
}

export const GET = POST;
