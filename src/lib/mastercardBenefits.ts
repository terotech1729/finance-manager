/**
 * Mastercard network-tier perks (India) — benefits that come with the plastic's
 * Mastercard tier, separate from the issuer's rewards and lounge rules.
 *
 * Eligibility is decided by BIN, so Priceless Specials / the golf concierge are the
 * final word; treat everything here as "verify before booking".
 */

import type { VisaPerk } from "./visaBenefits";

export type MastercardTier = "world";

export type MastercardTierGuide = {
  tier: MastercardTier;
  label: string;
  short: string;
  accent: string;
  heldCardIds: string[];
  perks: VisaPerk[];
};

export const HELD_MASTERCARD_BY_CARD: Record<string, MastercardTier> = {
  hdfc_regalia_gold: "world",
  idfc_indigo: "world",
};

export const MASTERCARD_TIER_GUIDES: MastercardTierGuide[] = [
  {
    tier: "world",
    label: "Mastercard World",
    short: "Golf + dining",
    accent: "from-orange-600/40 via-red-700/20 to-bg-elevated",
    heldCardIds: ["hdfc_regalia_gold", "idfc_indigo"],
    perks: [
      {
        id: "mc-golf-regalia",
        title: "Golf — Regalia allowance",
        blurb: "2 games + 2 lessons every month",
        summary:
          "Mastercard's India golf programme names HDFC Regalia cardholders for an enhanced allowance: 2 complimentary games and 2 complimentary lessons each calendar month (unused ones don't carry over). After that, extra rounds are 50% off up to ₹1,800 a round.",
        howToClaim:
          "Call 1800-102-6263 or email mastercardindiagolf@apexlynx.net with the first 6–9 digits of the Regalia Gold card, last 4 digits, mobile, email, club, date and time. Book at most 10 days ahead; one booking per day.",
        eligibility:
          "Regalia BIN confirmed by the golf concierge. Current terms run 1 Jan–31 Dec 2026 — check the 2027 renewal before booking in January.",
        valueHint: "₹3k–6k a round",
        link: "https://specials.priceless.com/en-in/offers/Mastercard_World_Card_India_Golf_Program?Oid=201902180041",
        recommendHint: "Pay any extra-round balance with the same Regalia Gold card — it has to be the eligible Mastercard.",
      },
      {
        id: "mc-golf-world",
        title: "Golf — standard World",
        blurb: "4 games + 12 lessons a year",
        summary:
          "Every Mastercard World card gets 4 complimentary rounds a year (max 1 a month) and 1 lesson a month, then 50% off up to ₹1,800 per extra round. Each World card from a different bank counts separately — so IDFC Indigo adds its own allowance on top of Regalia's.",
        howToClaim:
          "Same concierge: 1800-102-6263 / mastercardindiagolf@apexlynx.net, quoting the BIN of the card you want to use.",
        eligibility: "Any India-issued Mastercard World / World Select BIN.",
        valueHint: "4 rounds / yr",
        link: "https://specials.priceless.com/en-in/offers/Mastercard_World_Card_India_Golf_Program?Oid=201902180041",
      },
      {
        id: "mc-dining-10",
        title: "Mastercard Collection dining",
        blurb: "10% off at 7 fine-dining spots",
        summary:
          "10% off the food and drink subtotal, no minimum, at AABBCC, Jamavar, Le Cirque and Megu in Delhi, and Jamavar, Le Cirque Signature and ZLB23 in Bengaluru. Runs to 1 Sep 2027. The bigger ₹6,300-off offer is World Elite only, so these cards don't get it.",
        howToClaim:
          "Book through Mastercard's dining site at least 24 hours ahead and pick the 10% offer at booking. Pay by tap or insert with the same card — UPI / QR doesn't count.",
        eligibility: "Any World-tier Mastercard. Walk-ins and direct restaurant bookings don't qualify.",
        valueHint: "10% off",
        link: "https://specials.priceless.com/en-in/homepage",
        recommendHint: "10% off the pre-tax subtotal plus Regalia's 1.25% ≈ 9.8% of the final bill — about level with HSBC Live+'s 10% dining cashback, so use Regalia here once Live+'s ₹1,200 monthly cap is used up.",
      },
      {
        id: "mc-priceless",
        title: "Priceless Specials",
        blurb: "Rotating travel, hotel & shopping deals",
        summary:
          "Mastercard's India offer portal. Offers are BIN-gated — some (like the ITC complimentary second night) are World Elite / World Select only, so check with the card number before planning around one.",
        howToClaim: "specials.priceless.com/en-in → select your card → browse offers that show as eligible.",
        link: "https://specials.priceless.com/en-in/homepage",
      },
    ],
  },
];

/** Restaurants where any World-tier Mastercard gets 10% off food & drink (Mastercard Collection, to 1 Sep 2027). */
const MC_WORLD_DINING: readonly [RegExp, string][] = [
  [/aabbcc/, "AABBCC"],
  [/jamavar/, "Jamavar"],
  [/le\s*cirque/, "Le Cirque"],
  [/\bmegu\b/, "Megu"],
  [/zlb\s*23/, "ZLB23"],
];

/** Offer applies to the pre-tax subtotal; GST + service charge make the final bill ≈ 1.15×. */
export const MC_WORLD_DINING_PCT_OF_BILL = 10 / 1.15;

export function mastercardWorldDiningVenue(merchant: string): string | null {
  const m = merchant.toLowerCase();
  return MC_WORLD_DINING.find(([re]) => re.test(m))?.[1] ?? null;
}

export function mastercardTierForCard(cardId: string): MastercardTier | null {
  return HELD_MASTERCARD_BY_CARD[cardId] ?? null;
}
