/**
 * Visa Power Travel (visapowertravel.com), run by Visa on top of the bank's own rewards.
 * 20 Apr 2026 → 31 Jan 2027, or until Visa's reward stock runs out.
 *  - 0.5% on international spends (the portal counts online forex spends as qualifying too)
 *  - +10% on in-person taps abroad via Google Pay / Samsung Pay / Apple Pay / CRED / PhonePe
 *  - Jetsetter: one-time ₹10,000 per card at 20 qualifying txns and ₹1L on that same card
 *    (ATM withdrawals don't count toward it)
 *  - ₹50,000 rewards cap per card; up to 5 registered cards per person
 */
import { getCardById } from "./cards";
import type { Transaction } from "./types";

export const VISA_PT_START = "2026-04-20";
export const VISA_PT_END = "2027-01-31";
export const VISA_PT_BASE_PCT = 0.5;
export const VISA_PT_TAP_PCT = 10;
export const VISA_PT_JETSETTER_INR = 10000;
export const VISA_PT_JETSETTER_TXNS = 20;
export const VISA_PT_JETSETTER_SPEND = 100000;

/** Portal readings: progress up to and including `asOf`; logged foreign spends after it are added. */
export const VISA_PT_SEED: Record<string, { asOf: string; txns: number; spend: number }> = {
  scapia: { asOf: "2026-12-28", txns: 3, spend: 25957 },
};

export type VisaPtProgress = { cardId: string; txns: number; spend: number; counted: Transaction[]; met: boolean };

export function isVisaCard(cardId: string): boolean {
  return /visa/i.test(getCardById(cardId)?.network ?? "");
}

export function visaPtActive(today: string): boolean {
  return today >= VISA_PT_START && today <= VISA_PT_END;
}

/** Jetsetter progress for every Visa card that has any. */
export function visaPtProgress(txns: Transaction[], today: string): VisaPtProgress[] {
  const end = today < VISA_PT_END ? today : VISA_PT_END;
  const by = new Map<string, VisaPtProgress>();
  for (const [cardId, s] of Object.entries(VISA_PT_SEED)) {
    by.set(cardId, { cardId, txns: s.txns, spend: s.spend, counted: [], met: false });
  }
  for (const t of txns) {
    const day = (t.date || "").slice(0, 10);
    if (t.channel !== "foreign" || !(t.amount > 0) || !isVisaCard(t.cardId)) continue;
    if (day > end || day < (VISA_PT_SEED[t.cardId]?.asOf ?? VISA_PT_START)) continue;
    if (VISA_PT_SEED[t.cardId] && day === VISA_PT_SEED[t.cardId].asOf) continue;
    if (/refund|reversal|atm|cash\s*withdraw/i.test(`${t.merchant} ${t.category} ${t.notes ?? ""}`)) continue;
    const p = by.get(t.cardId) ?? { cardId: t.cardId, txns: 0, spend: 0, counted: [], met: false };
    p.txns += 1;
    p.spend += t.amount;
    p.counted.push(t);
    by.set(t.cardId, p);
  }
  return Array.from(by.values()).map((p) => ({
    ...p,
    met: p.txns >= VISA_PT_JETSETTER_TXNS && p.spend >= VISA_PT_JETSETTER_SPEND,
  }));
}
