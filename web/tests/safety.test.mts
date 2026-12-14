// The guards around real calls, the call-back, saving, and the desk helpers.
// Bolna is stubbed: no phone is dialled.
import assert from "node:assert/strict";
import test from "node:test";
import { passcodeOk } from "../src/lib/access.ts";
import { POST as postLoad } from "../src/app/api/loads/route.ts";
import { POST as webhook } from "../src/app/api/bolna/webhook/route.ts";
import { GET as getBookings } from "../src/app/api/bookings/route.ts";
import { hearDetail, startDetails } from "../src/lib/details.ts";
import { confirmationText, laneStats, whatsAppLink } from "../src/lib/history.ts";
import { createLoad } from "../src/lib/loads.ts";
import { interrupted } from "../src/lib/persist.ts";
import type { Load, LoadInput } from "../src/lib/types.ts";

process.env.BOLNA_API_KEY = "test";
process.env.BOLNA_AGENT_ID = "test";
delete process.env.BHAADA_TOOL_TOKEN;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.DESK_PASSCODE_SHA256;
process.env.BHAADA_RETRY_SECONDS = "0.05";

// Every call to Bolna is answered with a new execution id, and counted.
let dialled: string[] = [];
let executions = 0;
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? "{}"));
  dialled.push(body.recipient_phone_number);
  return new Response(JSON.stringify({ execution_id: `exec_${++executions}` }), { status: 200 });
}) as typeof fetch;

const PASS = "lakshitasethia";
let phone = 9000000000;
const nextPhone = () => String(++phone);

function input(ownerPhone: string): LoadInput & { requestId?: string } {
  return {
    transporter: "Sharma Roadlines",
    from: "Okhla, Delhi",
    to: "Jaipur",
    pickup: "kal subah",
    truck: "32 ft container",
    weightTons: 20,
    target: 35000,
    ceiling: 38000,
    mode: "live",
    contacts: [{ id: "o1", name: "Raju Yadav", phone: ownerPhone, city: "Okhla", truck: "32 ft container" }],
  };
}

const post = (body: object, passcode?: string) =>
  postLoad(
    new Request("http://bhaada.test/api/loads", {
      method: "POST",
      headers: passcode ? { "x-desk-passcode": passcode } : {},
      body: JSON.stringify(body),
    }),
  );

test("the passcode is checked by hash, and real calls need it", async () => {
  assert.equal(passcodeOk(PASS), true);
  assert.equal(passcodeOk(` ${PASS} `), true);
  assert.equal(passcodeOk("wrong"), false);
  assert.equal(passcodeOk(""), false);

  dialled = [];
  const res = await post(input(nextPhone()));
  assert.equal(res.status, 401);
  assert.equal(dialled.length, 0);

  // Simulated loads stay open to anyone.
  const sim = await post({ ...input(""), mode: "sim", contacts: [{ ...input("").contacts[0], persona: { available: false } }] });
  assert.equal(sim.status, 201);
});

test("a click retried after a slow answer gets the same load, and dials once", async () => {
  dialled = [];
  const body = { ...input(nextPhone()), requestId: "req_same" };
  const first = await post(body, PASS);
  const again = await post(body, PASS);
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.equal((await first.json()).id, (await again.json()).id);
  assert.equal(dialled.length, 1);
});

test("an owner already on a call from Bhaada isn't dialled again", async () => {
  dialled = [];
  const busy = nextPhone();
  assert.equal((await post(input(busy), PASS)).status, 201);
  const second = await post(input(busy), PASS);
  assert.equal(second.status, 409);
  assert.match((await second.json()).error, /already on a call/);
  assert.equal(dialled.length, 1);
});

test("a busy or unanswered owner is called once more, then left", async () => {
  dialled = [];
  const res = await post(input(nextPhone()), PASS);
  const load = (await res.json()) as Load;
  const { getLoad } = await import("../src/lib/store.ts");
  const live = getLoad(load.id)!;
  const call = live.calls[0];
  const firstExec = call.executionId!;

  const hook = (execution_id: string, status: string) =>
    webhook(new Request("http://bhaada.test/api", { method: "POST", body: JSON.stringify({ execution_id, status }) }));

  await hook(firstExec, "busy");
  assert.equal(call.status, "ringing");
  assert.equal(call.retries, 1);
  assert.equal(call.executionId, undefined);
  // A late "completed" for the missed call changes nothing.
  await hook(firstExec, "completed");
  assert.equal(call.status, "ringing");

  await new Promise((r) => setTimeout(r, 120));
  assert.equal(dialled.length, 2);
  assert.ok(call.executionId && call.executionId !== firstExec);

  // No answer the second time: no third call, and the load closes.
  await hook(call.executionId!, "no-answer");
  assert.equal(call.status, "no_answer");
  assert.equal(live.status, "no_truck");
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(dialled.length, 2);
});

test("a load fetched without the passcode hides phone numbers", async () => {
  const { GET } = await import("../src/app/api/loads/[id]/route.ts");
  const made = (await (await post({ ...input(""), mode: "sim", contacts: [{ ...input("9829041234").contacts[0], persona: { available: false } }] })).json()) as Load;
  const read = (headers: Record<string, string>) =>
    GET(new Request(`http://bhaada.test/api/loads/${made.id}`, { headers }), { params: Promise.resolve({ id: made.id }) }).then(
      (r) => r.json() as Promise<Load>,
    );
  assert.equal((await read({})).calls[0].contact.phone, "•••• 1234");
  assert.equal((await read({ "x-desk-passcode": PASS })).calls[0].contact.phone, "9829041234");
});

test("bookings with phone numbers need the passcode", async () => {
  const shut = await getBookings(new Request("http://bhaada.test/api/bookings"));
  assert.equal(shut.status, 401);
  const open = await getBookings(new Request("http://bhaada.test/api/bookings", { headers: { "x-desk-passcode": PASS } }));
  assert.equal(open.status, 200);
  assert.ok(Array.isArray(await open.json()));
});

function booked(rate: number, at: number): Load {
  const load = createLoad({ ...input("9829041234"), mode: "live" }, at);
  load.status = "booked";
  load.booking = {
    callId: load.calls[0].id,
    ownerName: "Raju Yadav",
    rate,
    vehicle: "MH 12 AB 1234",
    driverPhone: "9769581177",
    detailsToCheck: false,
    savedVsCeiling: 38000 - rate,
    savedVsFirst: 0,
    seconds: 90,
  };
  return load;
}

test("past bookings on a route suggest the budget, whatever the pickup area", () => {
  const loads = [booked(36000, 1), booked(34500, 2), booked(35000, 3)];
  assert.deepEqual(laneStats(loads, "Delhi", "Jaipur"), { count: 3, last: 35000, low: 34500, high: 36000 });
  assert.equal(laneStats(loads, "Delhi", "Agra"), null);
});

test("the WhatsApp confirmation carries the rate and both numbers", () => {
  const text = confirmationText(booked(35000, 1));
  assert.match(text, /Raju जी/);
  assert.match(text, /₹35,000/);
  assert.match(text, /MH 12 AB 1234/);
  assert.match(text, /9769581177/);
  assert.match(whatsAppLink("97695 81177", text)!, /^https:\/\/wa\.me\/919769581177\?text=/);
  assert.equal(whatsAppLink("12345", text), null);
});

test("a load cut off by a restart is closed: an agreed rate still books, flagged", () => {
  const load = createLoad({ ...input("9829041234"), mode: "live" });
  load.calls[0].status = "talking";
  load.calls[0].agreedRate = 35000;
  interrupted(load);
  assert.equal(load.status, "booked");
  assert.equal(load.booking?.detailsToCheck, true);

  const open = createLoad({ ...input("9829041234"), mode: "live" });
  open.calls[0].status = "ringing";
  interrupted(open);
  assert.equal(open.status, "no_truck");
});

test("a plate that doesn't start with a state code is asked again", () => {
  const ctx = { rate: 35000, pickup: "kal", name: "Raju" };
  const d = startDetails();
  hearDetail(d, "गाड़ी नंबर बताता हूँ", ctx);
  const r = hearDetail(d, "एक्स वाई 12", ctx);
  assert.match(r.say, /किसी राज्य का कोड नहीं/);
  assert.equal(d.plate, "");
  hearDetail(d, "एम एच 12", ctx);
  assert.equal(d.plate, "MH12");
});
