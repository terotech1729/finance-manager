/**
 * HDFC Regalia Gold earn rules shared by the recommender and the spend counters,
 * so a logged transaction advances the same cap the recommender scored it against.
 *
 * Base: 5 RP / ₹200. Accelerated rates are quoted as the TOTAL multiple (5X = 25 RP/₹200),
 * so the bonus slice that counts toward a cap is (multiple − 1) × 5 RP per ₹200.
 */

export const REGALIA_BASE_RP_PER_200 = 5;

const FIVE_X_BRANDS: { re: RegExp; label: string }[] = [
  { re: /myntra/, label: "Myntra" },
  { re: /nykaa/, label: "Nykaa" },
  { re: /reliance\s*digital|resq/, label: "Reliance Digital" },
  { re: /marks\s*(&|and)?\s*spencer|\bm\s*&\s*s\b/, label: "Marks & Spencer" },
];

/** 5X brand (direct payment, online or POS), or null. */
export function regalia5xBrand(merchant: string, category = ""): string | null {
  const t = `${merchant} ${category}`.toLowerCase();
  if (/wallet|gold|silver|jewel/.test(t)) return null;
  return FIVE_X_BRANDS.find((b) => b.re.test(t))?.label ?? null;
}

export type SmartBuyKind = {
  kind: "hotel" | "flight" | "bus" | "train" | "apple" | "gift" | "voucher" | "myntra" | "holiday";
  label: string;
  multiple: number;
};

/**
 * What SmartBuy pays for this kind of spend. Returns null when SmartBuy has no
 * accelerated rate for it. Gyftr vouchers are deliberately not offered as a route:
 * the brand list rotates and the voucher slice of the cap is only 3,000 RP.
 */
export function regaliaSmartBuyKind(merchant: string, category = ""): SmartBuyKind | null {
  const t = `${merchant} ${category}`.toLowerCase();
  if (/\btrain|irctc|rail|confirmtkt/.test(t)) return { kind: "train", label: "trains", multiple: 3 };
  if (/\bbus\b|redbus|abhibus/.test(t)) return { kind: "bus", label: "buses", multiple: 5 };
  if (/\bhotel|resort|\bstay\b|agoda|booking\.com|oyo|lodging/.test(t) && !/buffet|dining|restaurant|food/.test(t)) {
    return { kind: "hotel", label: "hotels", multiple: 10 };
  }
  if (/flight|airline|airfare|indigo|air\s*india|akasa|spicejet|vistara/.test(t)) return { kind: "flight", label: "flights", multiple: 5 };
  if (/holiday\s*package|mmt\s*holiday/.test(t)) return { kind: "holiday", label: "MakeMyTrip holidays", multiple: 5 };
  if (/\bapple\b|iphone|macbook|ipad|imagine\s*store|tresor/.test(t)) return { kind: "apple", label: "Apple (Imagine / Tresor)", multiple: 5 };
  if (/\bigp\b|ferns\s*n\s*petals|\bfnp\b|jockey|pharmeasy/.test(t)) return { kind: "gift", label: "IGP / FNP / Jockey / PharmEasy", multiple: 10 };
  return null;
}

/** Was this spend actually booked through SmartBuy? (for the monthly bonus counter) */
export function isSmartBuySpend(merchant: string, category = "", path = ""): boolean {
  return /smart\s*buy/.test(`${merchant} ${category} ${path}`.toLowerCase());
}

/** Bonus RP (above base) this spend earns on SmartBuy, before the monthly cap. */
export function smartBuyBonusRp(amt: number, multiple: number): number {
  return Math.floor(amt / 200) * REGALIA_BASE_RP_PER_200 * (multiple - 1);
}

/** Spends that earn no Regalia Gold points at all. */
export function regaliaNoPoints(category: string, merchant = ""): string | null {
  const t = `${category} ${merchant}`.toLowerCase();
  if (/fuel|petrol|diesel|hpcl|bpcl|iocl/.test(t)) return "fuel";
  if (/\bemi\b/.test(t)) return "EMI";
  if (/wallet/.test(t)) return "wallet loads";
  if (/cash\s*advance|atm/.test(t)) return "cash";
  if (/\brent\b|landlord|nobroker/.test(t)) return "rent (HDFC also charges a 1% fee)";
  if (/\btax\b|govt|government/.test(t)) return "tax / government";
  return null;
}
