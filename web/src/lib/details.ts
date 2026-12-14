// Once a rate is agreed, the server, not the voice model, collects the truck's
// registration number and the driver's mobile. The agent passes on each reply
// exactly as the owner said it; the server joins the pieces, says back what it
// has, asks only for what's missing, reads everything back once and books only
// after the owner says it's right.
//
// Real calls showed why: the transcriber splits one number across several
// turns ("एम एच 10", "सीडी", "35678"), and the model lost pieces, sent digits to
// the price tool, and gave up without reading anything back.
import { digitsInWords, hindiNumber, LETTER_NAMES, lettersInWords, mobileInWords, rupeesInWords } from "./hindi.ts";
import type { Call } from "./types.ts";

export const MAX_MISSES = 3;

export interface Details {
  stage: "vehicle" | "phone" | "confirm" | "done";
  plate: string; // letters and digits heard so far, e.g. "MH10CD"
  pendingNum?: string; // four digits said before the series letters
  phone: string; // digits heard so far
  misses: { vehicle: number; phone: number; confirm: number };
  // Set once the owner has been asked for the vehicle number and answered.
  asked?: boolean;
  nodded?: { vehicle?: boolean; phone?: boolean };
  gaveUp: { vehicle?: boolean; phone?: boolean };
}

export interface DetailResult {
  vehicle: string;
  driverPhone: string;
  toCheck: boolean; // a person should confirm a number we never got right
}

export interface DetailReply {
  say: string;
  end?: boolean; // the details are confirmed: say goodbye and end the call
  result?: DetailResult;
}

export interface Context {
  rate: number;
  pickup: string;
  name: string; // the owner's first name
}

export const startDetails = (): Details => ({ stage: "vehicle", plate: "", phone: "", misses: { vehicle: 0, phone: 0, confirm: 0 }, gaveUp: {} });

// ---------------------------------------------------------------- hearing

// Folds spelling variants together: nukta dropped, chandrabindu as anusvara.
const fold = (s: string) => s.normalize("NFC").replace(/़/g, "").replace(/ँ/g, "ं");

const NUMBER_WORDS = new Map<string, string>();
for (let n = 0; n < 100; n++) NUMBER_WORDS.set(fold(hindiNumber(n)), String(n));
for (const [w, d] of Object.entries({
  जीरो: "0", ज़ीरो: "0", zero: "0", छः: "6", छे: "6", छै: "6", नो: "9",
  वन: "1", टू: "2", थ्री: "3", फोर: "4", फ़ोर: "4", फाइव: "5", सिक्स: "6", सेवन: "7", एट: "8", नाइन: "9",
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
})) NUMBER_WORDS.set(fold(w), d);

const LETTER_WORDS = new Map<string, string>();
for (const [l, w] of Object.entries(LETTER_NAMES)) LETTER_WORDS.set(fold(w), l);
for (const [w, l] of Object.entries({ ऐच: "H", एज: "H", डबल्यू: "W", डबलू: "W", जेड: "Z", जैड: "Z", क्यु: "Q", वाय: "Y", ऐ: "A" })) {
  LETTER_WORDS.set(fold(w), l);
}
const LETTER_KEYS = [...LETTER_WORDS.keys()].sort((a, b) => b.length - a.length);

// "जी" and "के" are also everyday words ("राजू जी", "गाड़ी के"); they only
// count as G and K right next to another letter.
const AMBIGUOUS = new Map([
  [fold("जी"), "G"],
  [fold("के"), "K"],
]);
// "ये बी": the transcriber writes the letter A as "ये" ("this"). Only taken
// when the series letters are what's being asked for.
const YE = fold("ये");
const REPEAT: Record<string, number> = { [fold("डबल")]: 2, double: 2, [fold("ट्रिपल")]: 3, triple: 3 };
// "बता दो", "एक सेकंड": number words that aren't numbers.
const VERBS = new Set(["बता", "लिख", "कर", "दे", "ले", "लिखो", "बताओ"].map(fold));
const TIME_WORDS = new Set(["सेकंड", "सेकेंड", "मिनट", "मिनिट"].map(fold));
const DEVANAGARI_DIGITS = "०१२३४५६७८९";

// Splits a word like "सीडी" or "एमएच" into letter names, if it is made only of them.
function spellLetters(word: string): string | null {
  const best: (string | null)[] = Array(word.length + 1).fill(null);
  best[0] = "";
  for (let i = 0; i < word.length; i++) {
    if (best[i] === null) continue;
    for (const key of LETTER_KEYS) {
      if (word.startsWith(key, i) && best[i + key.length] === null) best[i + key.length] = best[i] + LETTER_WORDS.get(key)!;
    }
  }
  return best[word.length];
}

type Token = { kind: "letters" | "digits"; value: string } | { kind: "maybe"; value: string };

/**
 * The letters and digits in what an owner said, in order:
 * "एम एच 10" -> "MH10", "सीडी। 35678" -> "CD35678", "नौ आठ डबल सात" -> "9877".
 */
export function hearCharacters(heard: string, { keepLeadingJi = false, yeIsA = false } = {}): string {
  const words = fold(heard)
    .replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)))
    .replace(/[।|,.!?;:()"'“”‘’\-–—/]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const tokens: Token[] = [];
  let repeat = 1;
  for (let i = 0; i < words.length; i++) {
    const raw = words[i];
    const lower = raw.toLowerCase();
    const prev = words[i - 1];
    const next = words[i + 1];
    if (REPEAT[lower]) {
      repeat = REPEAT[lower];
      continue;
    }
    let token: Token | null = null;
    if (/^[0-9]+$/.test(raw)) token = { kind: "digits", value: raw };
    else if (/^[A-Z0-9]+$/.test(raw)) token = { kind: /^[0-9]+$/.test(raw) ? "digits" : "letters", value: raw };
    else if (/[0-9]/.test(raw) && /^[A-Za-z0-9]+$/.test(raw)) token = { kind: "letters", value: raw.toUpperCase() };
    else if (NUMBER_WORDS.has(lower)) {
      const verbBefore = prev !== undefined && VERBS.has(prev);
      const timeAfter = next !== undefined && TIME_WORDS.has(next);
      if (!verbBefore && !timeAfter) token = { kind: "digits", value: NUMBER_WORDS.get(lower)! };
    } else if (AMBIGUOUS.has(raw)) token = { kind: "maybe", value: AMBIGUOUS.get(raw)! };
    else if (yeIsA && raw === YE) token = { kind: "maybe", value: "A" };
    else {
      const spelled = spellLetters(raw);
      if (spelled) token = { kind: "letters", value: spelled };
    }
    if (!token) {
      repeat = 1;
      continue;
    }
    if (repeat > 1 && token.value.length === 1) token = { ...token, value: token.value.repeat(repeat) };
    repeat = 1;
    tokens.push(token);
  }

  const onlyMaybes = tokens.length >= 2 && tokens.every((t) => t.kind === "maybe");
  return tokens
    .filter((t, i) => {
      if (t.kind !== "maybe" || onlyMaybes) return true;
      // "जी, एम एच 10": a leading जी is "yes", not G.
      if (i === 0 && t.value === "G" && !keepLeadingJi) return false;
      return [tokens[i - 1], tokens[i + 1]].some((n) => n && n.kind !== "digits");
    })
    .map((t) => t.value)
    .join("");
}

const NO = /(नहीं|नही|गलत|nahi|nahin|\bno\b|galat|wrong|गड़बड़)/i;
const YES = /(हां|हाँ|\bहा\b|सही|ठीक|बिल्कुल|बिलकुल|हम्म|हांजी|\bहो\b|correct|\byes\b|haan|\bha\b|\bok\b|okay|ओके|theek|sahi|पक्का)/i;
const DONT_KNOW = /(पता नहीं|पता नही|मालूम नहीं|नहीं पता|याद नहीं|बाद में|pata nahi|baad mein)/i;
const ABOUT_VEHICLE = /(गाड़ी|गाडी|गाड़ी|वाहन|प्लेट|gaadi|gadi|vehicle|truck|ट्रक)/i;
const ABOUT_PHONE = /(ड्राइवर|ड्रायवर|मोबाइल|फोन|फ़ोन|driver|mobile|phone)/i;
const ABOUT_RATE = /(रेट|पैसा|पैसे|हज़ार|हजार|rate|rupe)/i;

// ---------------------------------------------------------------- plates

const PLATE = /^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{4})$/;
const PLATE_PREFIX = /^(?:[A-Z]{0,2}|[A-Z]{2}\d{1,2}|[A-Z]{2}\d{1,2}[A-Z]{1,3}|[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{1,3})$/;
const TOO_MANY_DIGITS = /^([A-Z]{2}\d{1,2}[A-Z]{1,3})(\d{5,})$/;

function plateParts(plate: string) {
  const m = plate.match(/^([A-Z]{0,2})(\d{0,2})([A-Z]{0,3})(\d{0,4})$/);
  return { state: m?.[1] ?? "", rto: m?.[2] ?? "", series: m?.[3] ?? "", num: m?.[4] ?? "" };
}

const rtoInWords = (rto: string) => (rto.startsWith("0") ? digitsInWords(rto) : hindiNumber(Number(rto)));

/** "MH10CD5678" -> "एम एच दस, सी डी, पाँच छह सात आठ". */
export function plateInWords(plate: string): string {
  const { state, rto, series, num } = plateParts(plate);
  return [
    [state && lettersInWords(state), rto && rtoInWords(rto)].filter(Boolean).join(" "),
    series && lettersInWords(series),
    num && digitsInWords(num),
  ]
    .filter(Boolean)
    .join(", ");
}

export const formatPlate = (plate: string) => {
  const m = plate.match(PLATE);
  return m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]}` : plate;
};

function vehicleQuestion(d: Details): string {
  const { state, rto, series, num } = plateParts(d.plate);
  const have = d.plate ? `${plateInWords(d.plate)} मिला। ` : "";
  if (!state) return "गाड़ी का नंबर बताइए। पहले स्टेट और आरटीओ कोड, जैसे एम एच बारह।";
  if (state.length < 2) return `${have}स्टेट के दोनों अक्षर बताइए, जैसे एम एच।`;
  if (!rto) return `${have}अब आरटीओ का नंबर बताइए।`;
  if (!series) return `${have}अब सीरीज़ के अक्षर बताइए, जैसे ए बी।`;
  if (!num) return `${have}अब आख़िरी चार अंक बताइए।`;
  return `${have}बाकी ${hindiNumber(4 - num.length)} अंक बताइए।`;
}

function phoneQuestion(d: Details): string {
  if (!d.phone) return "ड्राइवर का मोबाइल नंबर बताइए, पाँच-पाँच अंक करके।";
  return `${digitsInWords(d.phone)} मिला। बाकी ${hindiNumber(10 - d.phone.length)} अंक बताइए।`;
}

/** What to ask the owner next. */
export function detailQuestion(d: Details, ctx: Context): string {
  if (d.stage === "vehicle") return vehicleQuestion(d);
  if (d.stage === "phone") return phoneQuestion(d);
  return readBack(d, ctx);
}

function readBack(d: Details, ctx: Context): string {
  const vehicle = d.gaveUp.vehicle ? "गाड़ी नंबर ऑफ़िस से कन्फ़र्म होगा" : `गाड़ी नंबर ${plateInWords(d.plate)}`;
  const phone = d.gaveUp.phone ? "ड्राइवर का नंबर ऑफ़िस से कन्फ़र्म होगा" : `ड्राइवर का नंबर ${mobileInWords(d.phone)}`;
  return `कन्फ़र्म कर लेती हूँ। ${vehicle}। ${phone}। रेट ${rupeesInWords(ctx.rate)} रुपये, ${ctx.pickup}। सब सही है?`;
}

// Moves on once a detail is complete (or given up on), to whatever is still missing.
function advance(d: Details) {
  const vehicleDone = d.gaveUp.vehicle || PLATE.test(d.plate);
  const phoneDone = d.gaveUp.phone || /^[6-9]\d{9}$/.test(d.phone);
  d.stage = !vehicleDone ? "vehicle" : !phoneDone ? "phone" : "confirm";
}

function miss(d: Details, field: "vehicle" | "phone", sorry: string, ctx: Context): DetailReply {
  d.misses[field] += 1;
  if (d.misses[field] >= MAX_MISSES) {
    d.gaveUp[field] = true;
    advance(d);
    const which = field === "vehicle" ? "गाड़ी नंबर" : "ड्राइवर का नंबर";
    return { say: `कोई बात नहीं, ${which} ऑफ़िस से कन्फ़र्म कर लेंगे। ${detailQuestion(d, ctx)}` };
  }
  return { say: `${sorry}${detailQuestion(d, ctx)}` };
}

// The transcriber sends overlapping pieces: "1 2 3 4" said slowly arrives as
// "1", "1, 2", "2, 3, 4". When there are too many digits, drop repeated digits
// (earliest first) until the count is right. The read-back catches a wrong guess.
export function dropEchoes(digits: string, want: number): string | null {
  let extra = digits.length - want;
  if (extra <= 0) return null;
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    if (extra > 0 && i > 0 && digits[i] === digits[i - 1]) {
      extra--;
      continue;
    }
    out += digits[i];
  }
  return extra === 0 ? out : null;
}

// The same pieces, kept apart: "1। 1, 2, 3। 2, 3, 4।" -> ["1", "123", "234"].
const digitGroups = (heard: string) =>
  heard
    .split(/[।|.]/)
    .map((piece) => hearCharacters(piece).replace(/\D/g, ""))
    .filter(Boolean);

// Joins pieces that repeat the end of the one before: "1" + "123" + "234" -> "1234".
export function mergeOverlaps(start: string, groups: string[]): string {
  let out = start;
  for (const g of groups) {
    let k = Math.min(out.length, g.length);
    while (k > 0 && !out.endsWith(g.slice(0, k))) k--;
    out += g.slice(k);
  }
  return out;
}

// Too many digits: first undo overlapping pieces, then repeated digits.
function trimTo(start: string, heard: string, want: number): string | null {
  const merged = mergeOverlaps(start, digitGroups(heard));
  if (merged.length === want) return merged;
  return dropEchoes(start + digitGroups(heard).join(""), want);
}

// Indian state and union territory codes, old ones included (OR, UA, DD, DN).
const STATE_CODES = new Set(
  "AN AP AR AS BR CH CG DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS UK UA UP WB".split(" "),
);
export const knownState = (plate: string) => plate.length < 2 || STATE_CODES.has(plate.slice(0, 2));

const fits = (plate: string, chars: string) =>
  PLATE.test(chars) || PLATE_PREFIX.test(plate + chars) || PLATE.test(plate + chars) || TOO_MANY_DIGITS.test(plate + chars);

function hearVehicle(d: Details, heard: string, ctx: Context): DetailReply {
  // A leading "जी" is usually "yes", but it can be the G of a series ("जी बी").
  // Take it as a letter only when that still makes a valid plate.
  const yeIsA = /^[A-Z]{2}\d{1,2}$/.test(d.plate);
  const withJi = hearCharacters(heard, { keepLeadingJi: true, yeIsA });
  const plain = hearCharacters(heard, { yeIsA });
  const chars = withJi !== plain && fits(d.plate, withJi) ? withJi : plain;

  // The first time round the model often passes the line that agreed the rate
  // ("35,000 कन्फर्म कीजिए") before the owner has heard the question. Ask it,
  // without counting it as a wrong answer.
  const first = !d.asked;
  d.asked = true;
  if (first && !d.plate && !fits("", chars)) return { say: vehicleQuestion(d) };
  if (!chars) return miss(d, "vehicle", "माफ़ कीजिए, सुनाई नहीं दिया। ", ctx);

  // A whole number said again from the start replaces what we had.
  const restart = PLATE.test(chars) || (/^[A-Z]{2}\d/.test(chars) && PLATE_PREFIX.test(chars));
  const joined = restart && !PLATE_PREFIX.test(d.plate + chars) ? chars : d.plate + chars;

  const over = joined.match(TOO_MANY_DIGITS);
  // "एक" ... "1 2 3 4": the owner started the last four and then said all four.
  if (over && /^\d{4}$/.test(chars)) {
    d.plate = over[1] + chars;
    advance(d);
    return { say: `गाड़ी नंबर ${plateInWords(d.plate)}। ${detailQuestion(d, ctx)}` };
  }
  const before = d.plate.match(/^[A-Z]{2}\d{1,2}[A-Z]{1,3}(\d*)$/)?.[1] ?? "";
  const unechoed = over && /^\d+$/.test(chars) && trimTo(before, heard, 4);
  if (over && unechoed) {
    d.plate = over[1] + unechoed;
    advance(d);
    return { say: `गाड़ी नंबर ${plateInWords(d.plate)}। ${detailQuestion(d, ctx)}` };
  }
  if (over) {
    d.plate = over[1];
    return miss(d, "vehicle", `मैंने ${digitsInWords(over[2])} सुना, यह ${hindiNumber(over[2].length)} अंक हैं। आख़िरी नंबर चार अंकों का होता है। `, ctx);
  }
  if ((PLATE.test(joined) || PLATE_PREFIX.test(joined)) && !knownState(joined)) {
    const state = joined.slice(0, 2);
    d.plate = "";
    return miss(d, "vehicle", `मैंने ${lettersInWords(state)} सुना, यह किसी राज्य का कोड नहीं है। `, ctx);
  }
  if (PLATE.test(joined) || PLATE_PREFIX.test(joined)) {
    d.plate = joined;
    // Four digits said before the series letters wait for the letters.
    if (d.pendingNum && /^[A-Z]{2}\d{1,2}[A-Z]{1,3}$/.test(d.plate)) {
      d.plate += d.pendingNum;
      d.pendingNum = undefined;
    }
    advance(d);
    if (d.stage !== "vehicle") return { say: `गाड़ी नंबर ${plateInWords(d.plate)}। ${detailQuestion(d, ctx)}` };
    return { say: vehicleQuestion(d) };
  }
  // The last four digits before the series: keep them for when the series comes.
  if (/^\d{4}$/.test(chars) && /^[A-Z]{2}\d{1,2}$/.test(d.plate)) {
    d.pendingNum = chars;
    return { say: `${digitsInWords(chars)} लिख लिया। अब सीरीज़ के अक्षर बताइए, जैसे ए बी।` };
  }
  return miss(d, "vehicle", "यह गाड़ी नंबर में नहीं बैठा। ", ctx);
}

function hearPhone(d: Details, heard: string, ctx: Context): DetailReply {
  const chars = hearCharacters(heard);
  const digits = chars.replace(/O/g, "0").replace(/\D/g, "");
  if (!digits) return miss(d, "phone", "माफ़ कीजिए, सुनाई नहीं दिया। ", ctx);

  let joined = d.phone + digits;
  // A whole number said again replaces the pieces.
  if (/^(?:91|0)?[6-9]\d{9}$/.test(digits)) joined = digits;
  joined = joined.replace(/^(?:91|0)(?=[6-9]\d{9}$)/, "");
  if (joined.length > 10) joined = trimTo(d.phone, heard, 10) ?? joined;

  if (joined.length < 10) {
    d.phone = joined;
    if (!/^[6-9]/.test(joined)) {
      d.phone = "";
      return miss(d, "phone", `मैंने ${digitsInWords(joined)} सुना। मोबाइल नंबर छह, सात, आठ या नौ से शुरू होता है। `, ctx);
    }
    return { say: phoneQuestion(d) };
  }
  if (joined.length === 10 && /^[6-9]/.test(joined)) {
    d.phone = joined;
    advance(d);
    return { say: `ड्राइवर का नंबर ${mobileInWords(d.phone)}। ${detailQuestion(d, ctx)}` };
  }
  d.phone = "";
  const reason =
    joined.length > 10
      ? `मैंने ${hindiNumber(Math.min(joined.length, 99))} अंक सुने, मोबाइल नंबर दस अंकों का होता है। `
      : "मोबाइल नंबर छह, सात, आठ या नौ से शुरू होता है। ";
  return miss(d, "phone", reason, ctx);
}

function finish(d: Details, ctx: Context): DetailReply {
  d.stage = "done";
  return {
    end: true,
    say: `धन्यवाद ${ctx.name} जी, गाड़ी पक्की है। दस मिनट में फ़ाइनल कन्फ़र्मेशन भेजती हूँ। नमस्ते।`,
    result: resultOf(d),
  };
}

export function resultOf(d: Details): DetailResult {
  const plateOk = PLATE.test(d.plate);
  const phoneOk = /^[6-9]\d{9}$/.test(d.phone);
  return {
    vehicle: plateOk ? formatPlate(d.plate) : d.plate,
    driverPhone: d.phone,
    toCheck: !plateOk || !phoneOk,
  };
}

function hearConfirm(d: Details, heard: string, ctx: Context): DetailReply {
  const text = fold(heard);
  const chars = hearCharacters(heard);
  // A corrected number said straight away.
  if (PLATE.test(chars)) {
    d.plate = chars;
    d.gaveUp.vehicle = false;
    return { say: readBack(d, ctx) };
  }
  const mobile = chars.replace(/^(?:91|0)(?=[6-9]\d{9}$)/, "");
  if (/^[6-9]\d{9}$/.test(mobile)) {
    d.phone = mobile;
    d.gaveUp.phone = false;
    return { say: readBack(d, ctx) };
  }

  if (NO.test(text)) {
    if (ABOUT_VEHICLE.test(text) && !ABOUT_PHONE.test(text)) {
      d.plate = "";
      d.gaveUp.vehicle = false;
      d.misses.vehicle = 0;
      d.stage = "vehicle";
      return { say: "ठीक है, गाड़ी का नंबर फिर से बताइए। पहले स्टेट और आरटीओ कोड।" };
    }
    if (ABOUT_PHONE.test(text) && !ABOUT_VEHICLE.test(text)) {
      d.phone = "";
      d.gaveUp.phone = false;
      d.misses.phone = 0;
      d.stage = "phone";
      return { say: "ठीक है, ड्राइवर का मोबाइल नंबर फिर से बताइए, पाँच-पाँच अंक करके।" };
    }
    if (ABOUT_RATE.test(text)) return { say: `रेट ${rupeesInWords(ctx.rate)} रुपये तय हुआ है। बाकी सब सही है?` };
    return { say: "क्या ग़लत है, गाड़ी का नंबर या ड्राइवर का नंबर?" };
  }
  if (YES.test(text)) return finish(d, ctx);

  d.misses.confirm += 1;
  if (d.misses.confirm >= MAX_MISSES) return finish(d, ctx);
  return { say: "सब सही है? हाँ या ना बताइए।" };
}

/** Takes one reply from the owner and returns what the agent says next. */
export function hearDetail(d: Details, heard: string, ctx: Context): DetailReply {
  if (d.stage === "done") return { say: "धन्यवाद! नमस्ते।", end: true, result: resultOf(d) };
  if (d.stage === "confirm") return hearConfirm(d, heard, ctx);

  const field = d.stage;
  if (DONT_KNOW.test(fold(heard))) {
    d.gaveUp[field] = true;
    advance(d);
    const which = field === "vehicle" ? "गाड़ी नंबर" : "ड्राइवर का नंबर";
    return { say: `कोई बात नहीं, ${which} ऑफ़िस से कन्फ़र्म कर लेंगे। ${detailQuestion(d, ctx)}` };
  }
  // "ठीक है", "जी": a nod, not an answer. Ask again without counting a miss.
  // Only the first nod is free, so an owner who only ever says "हाँ" still moves on.
  if (d.asked && !d.nodded?.[field] && !hearCharacters(heard) && YES.test(heard) && !NO.test(heard)) {
    d.nodded = { ...d.nodded, [field]: true };
    return { say: detailQuestion(d, ctx) };
  }
  return field === "vehicle" ? hearVehicle(d, heard, ctx) : hearPhone(d, heard, ctx);
}

/** The context for one call's read-back and goodbye. */
export const contextFor = (call: Call, pickup: string): Context => ({
  rate: call.agreedRate ?? 0,
  pickup,
  name: call.contact.name.split(" ")[0],
});
