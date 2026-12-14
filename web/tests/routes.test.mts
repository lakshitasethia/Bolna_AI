// Drives the real Bolna tool routes the way a live call does, with no network:
// the load is created in memory and no phone is dialled.
import assert from "node:assert/strict";
import test from "node:test";
import { POST as details } from "../src/app/api/bolna/details/route.ts";
import { POST as outcome } from "../src/app/api/bolna/outcome/route.ts";
import { POST as quote } from "../src/app/api/bolna/quote/route.ts";
import { POST as webhook } from "../src/app/api/bolna/webhook/route.ts";
import { createLoad } from "../src/lib/loads.ts";
import { saveLoad } from "../src/lib/store.ts";
import type { Load } from "../src/lib/types.ts";

delete process.env.BHAADA_TOOL_TOKEN;
delete process.env.TELEGRAM_BOT_TOKEN;

function liveLoad(): Load {
  const load = createLoad({
    transporter: "Sharma Roadlines",
    from: "Okhla, Delhi",
    to: "Jaipur",
    pickup: "kal subah 6 baje",
    truck: "32 ft container",
    weightTons: 20,
    target: 35000,
    ceiling: 38000,
    mode: "live",
    contacts: [{ id: "o1", name: "Raju Yadav", phone: "9000012345", city: "Okhla", truck: "32 ft container" }],
  });
  load.calls[0].status = "talking";
  load.calls[0].executionId = `exec_${load.id}`;
  saveLoad(load);
  return load;
}

const send = async (route: (r: Request) => Promise<Response>, load: Load, body: Record<string, string>) => {
  const res = await route(
    new Request("http://bhaada.test/api", {
      method: "POST",
      body: JSON.stringify({ load_id: load.id, call_id: load.calls[0].id, ...body }),
    }),
  );
  return res.json();
};

test("a full real call: bargain, numbers in pieces, read-back, yes, booked", async () => {
  const load = liveLoad();
  const call = load.calls[0];

  assert.equal((await send(quote, load, { quote: "40000" })).action, "counter");
  // The owner takes our ₹35,000 counter.
  const accept = await send(quote, load, { quote: "35000" });
  assert.equal(accept.action, "accept");
  assert.match(accept.say, /पैंतीस हज़ार रुपये पक्का। गाड़ी का नंबर बताइए/);

  // The model sent part of the plate to the price tool, as on the real calls.
  const stray = await send(quote, load, { quote: "एम एच 10" });
  assert.equal(stray.action, "continue");
  assert.equal(call.agreedRate, 35000);
  assert.match(stray.say, /एम एच दस मिला/);

  for (const heard of ["सी डी", "5678", "98290"]) await send(details, load, { heard });
  const readBack = await send(details, load, { heard: "41234" });
  assert.match(readBack.say, /कन्फ़र्म कर लेती हूँ/);
  assert.equal(readBack.end, false);
  assert.equal(load.status, "calling");

  const bye = await send(details, load, { heard: "हाँ सही है" });
  assert.equal(bye.end, true);
  assert.match(bye.say, /नमस्ते।$/);
  assert.equal(load.status, "booked");
  assert.deepEqual(
    { rate: load.booking?.rate, vehicle: load.booking?.vehicle, phone: load.booking?.driverPhone, check: load.booking?.detailsToCheck },
    { rate: 35000, vehicle: "MH 10 CD 5678", phone: "9829041234", check: false },
  );

  // The desk saw the call as it happened.
  const said = call.transcript.map((t) => `${t.who}: ${t.text}`);
  assert.ok(said.includes("owner: 40000"));
  assert.ok(said.includes("owner: हाँ सही है"));
  assert.ok(said.some((l) => l.startsWith("agent: धन्यवाद Raju जी")));

  // A late tool call after the goodbye changes nothing.
  assert.equal((await send(details, load, { heard: "हाँ" })).end, true);
  assert.equal(load.booking?.vehicle, "MH 10 CD 5678");

  // Bolna's transcript replaces the logged lines and tells the desk it can stop polling.
  await webhook(
    new Request("http://bhaada.test/api", {
      method: "POST",
      body: JSON.stringify({ execution_id: call.executionId, status: "completed", transcript: "assistant: नमस्ते\nuser: जी बताइए" }),
    }),
  );
  assert.equal(call.transcriptFinal, true);
  assert.equal(call.transcript.length, 2);
});

test("a price tool call with no number, before any price, asks whether the truck is free", async () => {
  const load = liveLoad();
  const r = await send(quote, load, { quote: "बताइए" });
  assert.equal(r.action, "ask_again");
  assert.match(r.say, /गाड़ी इस लोड के लिए खाली है/);
});

test("a lower number after agreement can't become the rate", async () => {
  const load = liveLoad();
  await send(quote, load, { quote: "35000" });
  const r = await send(quote, load, { quote: "22314" });
  assert.equal(r.action, "continue");
  assert.equal(load.calls[0].agreedRate, 35000);
});

test("AGREED reported before the numbers starts collecting them instead of booking", async () => {
  const load = liveLoad();
  load.calls[0].offers.push(36000);
  const r = await send(outcome, load, { outcome: "AGREED", final_rate: "36000" });
  assert.equal(r.ok, false);
  assert.equal(r.retry, "details");
  assert.match(r.say, /गाड़ी का नंबर बताइए/);
  assert.equal(load.status, "calling");
  assert.equal(load.calls[0].agreedRate, 36000);
});

test("an owner who has to go part-way gets booked, flagged, with valid numbers the agent passed", async () => {
  const load = liveLoad();
  await send(quote, load, { quote: "35000" });
  await send(details, load, { heard: "MH 10 CD 5678" });
  const r = await send(outcome, load, { outcome: "AGREED", final_rate: "35000", driver_phone: "9829041234" });
  assert.equal(r.end, true);
  assert.equal(load.status, "booked");
  assert.equal(load.booking?.vehicle, "MH 10 CD 5678");
  assert.equal(load.booking?.driverPhone, "9829041234");
  assert.equal(load.booking?.detailsToCheck, true);
});

test("'call later' after a rate was agreed is not a booking", async () => {
  const load = liveLoad();
  await send(quote, load, { quote: "35000" });
  await send(outcome, load, { outcome: "CALL_LATER" });
  assert.equal(load.calls[0].status, "call_later");
  assert.equal(load.status, "no_truck");
});
