import assert from "node:assert/strict";
import test from "node:test";
import { type Context, type DetailReply, dropEchoes, hearCharacters, hearDetail, mergeOverlaps, plateInWords, startDetails } from "../src/lib/details.ts";
import { digitsInWords, mobileInWords, rupeesInWords } from "../src/lib/hindi.ts";

const ctx: Context = { rate: 35000, pickup: "kal subah 6 baje", name: "Raju" };

// Plays the owner's replies in order and returns the state and every reply.
function play(...said: string[]) {
  const d = startDetails();
  const replies: DetailReply[] = said.map((s) => hearDetail(d, s, ctx));
  return { d, replies, last: replies.at(-1)! };
}

test("Hindi words for amounts and digits", () => {
  assert.equal(rupeesInWords(35000), "पैंतीस हज़ार");
  assert.equal(rupeesInWords(35500), "पैंतीस हज़ार पाँच सौ");
  assert.equal(rupeesInWords(138250), "एक लाख अड़तीस हज़ार दो सौ पचास");
  assert.equal(digitsInWords("5678"), "पाँच छह सात आठ");
  assert.equal(mobileInWords("9829041234"), "नौ आठ दो नौ शून्य, चार एक दो तीन चार");
  assert.equal(plateInWords("MH10CD5678"), "एम एच दस, सी डी, पाँच छह सात आठ");
  assert.equal(plateInWords("DL01AB0042"), "डी एल शून्य एक, ए बी, शून्य शून्य चार दो");
});

test("hears letters and digits the way the transcriber writes them", () => {
  const cases: [string, string][] = [
    ["एम एच 10।", "MH10"],
    ["सीडी। 35678।", "CD35678"],
    ["पेमेंट। 10।", "10"],
    ["जी, एम एच बारह", "MH12"],
    ["नौ आठ डबल सात", "9877"],
    ["९८२९०", "98290"],
    ["एक सेकंड", ""],
    ["हाँ लिख दो", ""],
    ["राजू जी", ""],
    ["जी के", "GK"],
    ["के एल शून्य सात", "KL07"],
    ["MH 12 AB 1234", "MH12AB1234"],
    ["ठीक।", ""],
    ["6 7। 18।", "6718"],
    ["पांच छः", "56"],
  ];
  for (const [heard, chars] of cases) assert.equal(hearCharacters(heard), chars, heard);
});

test("third real call: plate with a fifth digit is caught, not silently trimmed", () => {
  const { d, replies } = play("एम एच 10।", "सीडी। 35678।");
  assert.equal(d.plate, "MH10CD");
  assert.match(replies[1].say, /तीन पाँच छह सात आठ सुना/);
  assert.match(replies[1].say, /आख़िरी चार अंक बताइए/);
});

test("a full booking: pieces joined, mobile checked, read back, then goodbye", () => {
  const { d, replies, last } = play(
    "एम एच 10।", // state + RTO
    "सी डी", // series
    "5678", // last four -> moves to driver
    "1 2 3 4 5।", // not a mobile: starts with 1
    "98290", // first half
    "41234", // second half -> read back
    "हाँ, सही है।",
  );
  assert.match(replies[0].say, /^एम एच दस मिला। अब सीरीज़/);
  assert.match(replies[2].say, /^गाड़ी नंबर एम एच दस, सी डी, पाँच छह सात आठ। ड्राइवर का मोबाइल नंबर/);
  assert.match(replies[3].say, /छह, सात, आठ या नौ से शुरू/);
  assert.match(replies[4].say, /नौ आठ दो नौ शून्य मिला। बाकी पाँच अंक/);
  assert.match(replies[5].say, /कन्फ़र्म कर लेती हूँ/);
  assert.match(replies[5].say, /गाड़ी नंबर एम एच दस, सी डी, पाँच छह सात आठ/);
  assert.match(replies[5].say, /नौ आठ दो नौ शून्य, चार एक दो तीन चार/);
  assert.match(replies[5].say, /रेट पैंतीस हज़ार रुपये/);
  assert.match(replies[5].say, /सब सही है\?$/);
  assert.equal(last.end, true);
  assert.match(last.say, /नमस्ते।$/);
  assert.deepEqual(last.result, { vehicle: "MH 10 CD 5678", driverPhone: "9829041234", toCheck: false });
  assert.equal(d.stage, "done");
});

test("a number split across many short turns is joined in order", () => {
  const { d, last } = play("एम", "एच", "1", "0", "सी", "डी", "5 6", "7 8", "9 8 2", "9 0 4", "1 2 3 4");
  assert.equal(d.plate, "MH10CD5678");
  assert.equal(d.phone, "9829041234");
  assert.equal(d.stage, "confirm");
  assert.match(last.say, /सब सही है\?/);
});

test("the second real call: fragments that confused the agent now fit", () => {
  // "पेमेंट 10" was "MH 10" misheard: the 10 alone can't start a plate.
  const { d, replies } = play("पेमेंट। 10।", "एम एच 10", "सी डी", "5678");
  assert.match(replies[0].say, /पहले स्टेट और आरटीओ कोड/);
  assert.equal(d.plate, "MH10CD5678");
  assert.equal(d.stage, "phone");
});

test("a series starting with G isn't lost, and a leading 'जी' meaning yes is dropped", () => {
  assert.equal(play("आर जे 14", "जी बी", "4521").d.plate, "RJ14GB4521");
  assert.equal(play("जी, एम एच बारह").d.plate, "MH12");
});

test("the last four said before the series wait for the letters", () => {
  const { d } = play("एम एच 12", "4521", "ए बी");
  assert.equal(d.plate, "MH12AB4521");
});

test("a whole number said again replaces a half-heard one", () => {
  assert.equal(play("एम एच 12", "MH 10 CD 5678").d.plate, "MH10CD5678");
  const phone = play("MH10CD5678", "98290", "98290 41234");
  assert.equal(phone.d.phone, "9829041234");
  assert.equal(phone.d.stage, "confirm");
});

test("an 11 digit mobile is rejected and asked again", () => {
  const { d, last } = play("MH10CD5678", "98290 412345");
  assert.equal(d.phone, "");
  assert.match(last.say, /ग्यारह अंक सुने/);
});

test("correcting the driver number at the read-back asks only for that", () => {
  const { d, replies, last } = play("MH10CD5678", "9829041234", "नहीं, ड्राइवर का नंबर गलत है", "9829041235", "हाँ");
  assert.match(replies[2].say, /ड्राइवर का मोबाइल नंबर फिर से/);
  assert.equal(d.plate, "MH10CD5678");
  assert.match(replies[3].say, /कन्फ़र्म कर लेती हूँ/);
  assert.equal(last.result?.driverPhone, "9829041235");
});

test("a corrected number said straight away at the read-back is taken", () => {
  const { last, d } = play("MH10CD5678", "9829041234", "नहीं, 98290 41299");
  assert.equal(d.phone, "9829041299");
  assert.match(last.say, /चार एक दो नौ नौ/);
});

test("a vague 'no' at the read-back asks which detail is wrong", () => {
  assert.match(play("MH10CD5678", "9829041234", "नहीं").last.say, /क्या ग़लत है/);
});

test("after three misses the detail is flagged for a person and the call moves on", () => {
  // One nod is free; the next three replies with nothing in them count.
  const { d, last } = play("ठीक", "हम्म", "हम्म", "अच्छा");
  assert.equal(d.gaveUp.vehicle, true);
  assert.equal(d.stage, "phone");
  assert.match(last.say, /ऑफ़िस से कन्फ़र्म कर लेंगे/);
});

test("an owner who doesn't know the driver's number skips it, flagged", () => {
  const { last } = play("MH10CD5678", "पता नहीं", "हाँ");
  assert.equal(last.end, true);
  assert.equal(last.result?.toCheck, true);
  assert.equal(last.result?.vehicle, "MH 10 CD 5678");
});

test("the read-back never books without a clear yes", () => {
  const { d, last } = play("MH10CD5678", "9829041234", "अच्छा", "उम");
  assert.equal(d.stage, "confirm");
  assert.equal(last.end, undefined);
  assert.match(last.say, /हाँ या ना/);
});

test("the fourth real call, replayed: no miss for the accept line, 'ये बी' is AB, a restarted last four", () => {
  const { d, replies } = play("35,000 कन्फर्म कीजिए।", "एम एच 12।", "ये। बी।", "1।", "1 2 3 4।");
  assert.doesNotMatch(replies[0].say, /नहीं बैठा/);
  assert.equal(d.misses.vehicle, 0);
  assert.equal(d.plate, "MH12AB1234");
  assert.equal(d.stage, "phone");
  assert.match(replies[4].say, /गाड़ी नंबर एम एच बारह, ए बी, एक दो तीन चार/);
});

test("'ये' isn't A outside the series", () => {
  assert.equal(hearCharacters("ये एम एच 12", { yeIsA: false }), "MH12");
  assert.equal(play("ये एम एच 12").d.plate, "MH12");
});

test("the fifth real call, replayed: overlapping pieces from the transcriber are joined once", () => {
  // What the agent passed on: every fragment, each repeating the end of the last.
  const { d, replies } = play("एम एच 12।", "ए। बी।", "1। 1, 2। 2, 3, 4।", "97695 ।", "8। 8 1। 1177।", "सब सही है।");
  assert.equal(d.misses.vehicle, 0);
  assert.match(replies[2].say, /गाड़ी नंबर एम एच बारह, ए बी, एक दो तीन चार/);
  assert.equal(d.phone, "9769581177");
  assert.equal(d.stage, "done");
  assert.equal(dropEchoes("12234", 4), "1234");
  assert.equal(dropEchoes("98290412345", 10), null);
});

test("the sixth real call, replayed: pieces overlapping by two digits, and a nod mid-number", () => {
  const { d, replies } = play("एम एच 12।", "ए। बी।", "1। 1, 2, 3। 2, 3, 4।");
  assert.equal(d.plate, "MH12AB1234");
  assert.equal(d.misses.vehicle, 0);
  assert.match(replies[2].say, /ड्राइवर का मोबाइल नंबर बताइए/);
  const nod = hearDetail(d, "ठीक है।", ctx);
  assert.match(nod.say, /^ड्राइवर का मोबाइल नंबर बताइए/);
  assert.equal(d.misses.phone, 0);
  hearDetail(d, "97695।", ctx);
  hearDetail(d, "8। 8 1। 1, 1, 7, 7।", ctx);
  assert.equal(d.phone, "9769581177");
  assert.equal(mergeOverlaps("", ["1", "12", "234"]), "1234");
});
