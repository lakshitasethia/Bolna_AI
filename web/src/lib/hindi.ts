// Hindi words for the numbers and letters Bhaada reads out on a call, so the
// voice never has to turn digits into speech itself, and owners hear a vehicle
// or phone number back exactly as the server holds it.

const UNITS = [
  "शून्य", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ",
  "दस", "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह", "सोलह", "सत्रह", "अठारह", "उन्नीस",
  "बीस", "इक्कीस", "बाईस", "तेईस", "चौबीस", "पच्चीस", "छब्बीस", "सत्ताईस", "अट्ठाईस", "उनतीस",
  "तीस", "इकतीस", "बत्तीस", "तैंतीस", "चौंतीस", "पैंतीस", "छत्तीस", "सैंतीस", "अड़तीस", "उनतालीस",
  "चालीस", "इकतालीस", "बयालीस", "तैंतालीस", "चवालीस", "पैंतालीस", "छियालीस", "सैंतालीस", "अड़तालीस", "उनचास",
  "पचास", "इक्यावन", "बावन", "तिरपन", "चौवन", "पचपन", "छप्पन", "सत्तावन", "अट्ठावन", "उनसठ",
  "साठ", "इकसठ", "बासठ", "तिरसठ", "चौंसठ", "पैंसठ", "छियासठ", "सड़सठ", "अड़सठ", "उनहत्तर",
  "सत्तर", "इकहत्तर", "बहत्तर", "तिहत्तर", "चौहत्तर", "पचहत्तर", "छिहत्तर", "सतहत्तर", "अठहत्तर", "उनासी",
  "अस्सी", "इक्यासी", "बयासी", "तिरासी", "चौरासी", "पचासी", "छियासी", "सत्तासी", "अट्ठासी", "नवासी",
  "नब्बे", "इक्यानवे", "बानवे", "तिरानवे", "चौरानवे", "पचानवे", "छियानवे", "सत्तानवे", "अट्ठानवे", "निन्यानवे",
];

/** 0–99 as one Hindi word: 12 -> "बारह". */
export function hindiNumber(n: number): string {
  return UNITS[n] ?? String(n);
}

/** A rupee amount in words: 35500 -> "पैंतीस हज़ार पाँच सौ". */
export function rupeesInWords(amount: number): string {
  const n = Math.round(amount);
  if (n === 0) return UNITS[0];
  const parts: string[] = [];
  const lakh = Math.floor(n / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const hundred = Math.floor((n % 1000) / 100);
  const rest = n % 100;
  if (lakh) parts.push(`${hindiNumber(lakh)} लाख`);
  if (thousand) parts.push(`${hindiNumber(thousand)} हज़ार`);
  if (hundred) parts.push(`${hindiNumber(hundred)} सौ`);
  if (rest) parts.push(hindiNumber(rest));
  return parts.join(" ");
}

/** Each digit as its own word: "5678" -> "पाँच छह सात आठ". */
export function digitsInWords(digits: string): string {
  return [...digits].map((d) => UNITS[Number(d)] ?? d).join(" ");
}

// How an Indian caller says each English letter, in Devanagari.
export const LETTER_NAMES: Record<string, string> = {
  A: "ए", B: "बी", C: "सी", D: "डी", E: "ई", F: "एफ", G: "जी", H: "एच", I: "आई",
  J: "जे", K: "के", L: "एल", M: "एम", N: "एन", O: "ओ", P: "पी", Q: "क्यू", R: "आर",
  S: "एस", T: "टी", U: "यू", V: "वी", W: "डब्ल्यू", X: "एक्स", Y: "वाई", Z: "ज़ेड",
};

/** "CD" -> "सी डी". */
export function lettersInWords(letters: string): string {
  return [...letters].map((l) => LETTER_NAMES[l] ?? l).join(" ");
}

/** A mobile number read in two groups of five: "नौ आठ दो नौ शून्य, चार एक दो तीन चार". */
export function mobileInWords(digits: string): string {
  if (digits.length !== 10) return digitsInWords(digits);
  return `${digitsInWords(digits.slice(0, 5))}, ${digitsInWords(digits.slice(5))}`;
}
