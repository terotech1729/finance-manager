import type { Card, AnnualMilestone, MonthlyMilestone } from "./types";
import { withOverlay } from "./cardOverlay";

/**
 * BOBCARD Eterna's unlimited domestic lounge access is gated on the PRECEDING calendar
 * quarter's spend, so the quarter you're in decides the next one (Jul–Sep 2026 spend
 * buys Oct–Dec 2026 access). BOBCARD raised the bar from ₹40,000 to ₹75,000 with effect
 * from 1 Oct 2026, which is why the gate is resolved per access-quarter rather than held
 * as a single number.
 */
export const BOB_LOUNGE_GATE_INR = 75000;
export const BOB_LOUNGE_GATE_PREV_INR = 40000;
export const BOB_LOUNGE_GATE_RAISED_FROM = "2026-10-01";
/** Worth of a quarter of unlimited domestic lounge access, used to score progress. */
export const BOB_LOUNGE_QUARTER_VALUE_INR = 2500;

/** The spend gate that governs lounge access during the quarter containing `d`. */
export function bobLoungeGateFor(d: Date): number {
  return d >= new Date(`${BOB_LOUNGE_GATE_RAISED_FROM}T00:00:00`)
    ? BOB_LOUNGE_GATE_INR
    : BOB_LOUNGE_GATE_PREV_INR;
}

/** Start of the calendar quarter containing `d`. */
export function quarterStart(d: Date): Date {
  return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
}

/** Start of the quarter after the one containing `d`. */
export function nextQuarterStart(d: Date): Date {
  const q = quarterStart(d);
  return new Date(q.getFullYear(), q.getMonth() + 3, 1);
}

/** e.g. "2026-Q3" — used to detect quarter rollover for the BOB lounge counter. */
export function calQuarterKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`;
}

/** Label for the quarter containing `d`, e.g. "Jul–Sep 2026". */
export function quarterLabel(d: Date = new Date()): string {
  const qi = Math.floor(d.getMonth() / 3);
  const starts = ["Jan", "Apr", "Jul", "Oct"];
  const ends = ["Mar", "Jun", "Sep", "Dec"];
  return `${starts[qi]}–${ends[qi]} ${d.getFullYear()}`;
}

/** Label for the quarter AFTER `d` — the one this quarter's spend buys lounge access in. */
export function nextQuarterLabel(d: Date = new Date()): string {
  return quarterLabel(nextQuarterStart(d));
}

export const CARDS: readonly Card[] = [
  {
    id: "amex_gold",
    name: "American Express Gold Charge Card",
    short: "Amex Gold",
    network: "Amex",
    issuer: "American Express",
    creditLimit: 0,
    annualFee: 5310,
    feeWaivable: false,
    forexPct: 3.5,
    loungeRule: "—",
    status: "active",
    pointValue: 0.58,
    baseRatePct: 0.78,
    bestRatePct: 5.8,
    statementDay: 28,
    notes: "Renewal fee ₹4,500+GST (₹5,310) posted on the 28 Nov 2026 statement and paid; no spend-based waiver on Gold, next fee ~28 Nov 2027. 1 MR/₹50 incl. utilities (none on fuel since 12 Jun 2025, insurance, cash). Monthly: 1,000 MR for 6 txns ≥₹1,000 — from 15 Nov 2026 counted by posting date. MR balance is per card from 15 Nov 2026, so Gold Collection redemptions (e.g. 24,000 MR Taj) need the points on Gold itself. Reward Multiplier closed 30 Sep 2026; ShopWise e-voucher bonus continues (capped 25,000 bonus MR/month).",
  },
  {
    id: "amex_plat_travel",
    name: "American Express Platinum Travel",
    short: "Amex PT",
    network: "Amex",
    issuer: "American Express",
    creditLimit: 1020000,
    annualFee: 5900,
    feeWaivable: false,
    forexPct: 3.5,
    loungeRule: "8/yr domestic (needs ₹1L prior qtr) + Priority Pass",
    // Closed 7 Oct 2026 after the 10 Sept devaluation: ₹4L milestone collected,
    // ₹7L Taj voucher not chased, shut before the ~3 Dec renewal fee. The full
    // ₹10.2L limit was reassigned to Amex MRCC on closure — the figure above is
    // retained as history only, and every limit aggregate filters to active cards.
    // Kept in the catalogue so past PT transactions still resolve a name.
    status: "closed",
    // September 2026 was the last statement; it appears on Bills through that month
    // so the final payment can be recorded, then drops out by itself in October.
    finalBillMonth: "2026-09",
    pointValue: 0.5,
    baseRatePct: 1.0,
    // Post-nerf ceiling at ₹7L: 14,000 base MR + 10,000 milestone MR + ₹20k Taj ≈ 4.6%.
    bestRatePct: 4.6,
    cycleEnd: "2026-12-03",
    statementDay: 28,
  },
  {
    id: "amex_mrcc",
    name: "American Express Membership Rewards",
    short: "Amex MRCC",
    network: "Amex",
    issuer: "American Express",
    // Was ₹4.8L; Amex moved Platinum Travel's full ₹10.2L here when PT closed (7 Oct 2026).
    creditLimit: 1020000,
    annualFee: 5310,
    feeWaivable: true,
    feeWaiverAt: 150000,
    forexPct: 3.5,
    loungeRule: "—",
    status: "active",
    pointValue: 0.58,
    baseRatePct: 0.78,
    bestRatePct: 4.7,
    // Renewal fee posted 28 Nov 2026 and paid; the ₹1.5L waiver year runs to the next fee.
    cycleEnd: "2027-11-27",
    statementDay: 28,
    notes: "Renewal fee ₹4,500+GST (₹5,310) posted on the 28 Nov 2026 statement and paid — the 2025-26 waiver was missed. New waiver year 28 Nov 2026 → 27 Nov 2027: 100% waived at ₹1.5L; the 50% tier at ₹90K ended 15 Nov 2026. 1 MR/₹50 (1.16% at ₹0.58); none on fuel, insurance, utilities, cash. Monthly: 1,000 MR for 4 txns ≥₹1.5K and 1,000 MR for ₹20K (enrolled) — from 15 Nov 2026 counted by posting date, credited at month-end. MR balances are per card from 15 Nov 2026 (no pooling with Gold). Reward Multiplier closed 30 Sep 2026; ShopWise e-voucher bonus continues. Points pause if a statement is generated while a payment is overdue.",
  },
  {
    id: "scapia",
    name: "Scapia Federal",
    short: "Scapia",
    network: "Visa Signature",
    issuer: "Federal Bank",
    creditLimit: 404000,
    annualFee: 0,
    feeWaivable: false,
    forexPct: 0,
    loungeRule: "Unlimited (₹20K/billing cycle)",
    status: "active",
    pointValue: 0.2,
    baseRatePct: 2.0,
    bestRatePct: 4.0,
    statementDay: 24,
    notes: "LTF, Visa variant (you don't hold the RuPay one). 10% coins (=2% value) on all eligible spends; 20% coins (=4%) on Scapia-app travel. 5 coins = ₹1, redeemable ONLY for travel on Scapia app/store (not cashable). 0% forex. Lounge/airport privileges: ₹20k spend per billing cycle (statement day 24 → window 25…24); privileges activate on next statement. Excludes from coins: rent, forex, insurance, utility, wallet, education, gift cards, EMI, cash, government, fuel.",
  },
  {
    id: "idfc_indigo",
    name: "IndiGo IDFC FIRST Dual",
    short: "IDFC Indigo",
    network: "Mastercard + RuPay",
    issuer: "IDFC FIRST Bank",
    creditLimit: 220000,
    annualFee: 5900,
    feeWaivable: false,
    // Zero forex markup on all IDFC FIRST credit cards from 9 Sep 2026 (was 1.49%).
    forexPct: 0,
    loungeRule: "Golf 12 rounds/yr",
    status: "active",
    pointValue: 0.45,
    baseRatePct: 1.35,
    bestRatePct: 9.9,
    statementDay: 22,
    notes: "Dual: Mastercard + RuPay (UPI). ZERO forex markup on all international spends from 9 Sep 2026 (was 1.49%) — now a genuine travel card, not just a low-fee backup. BluChips/₹100: up to 22 on IndiGo flights via IndiGo site/app (6 card + up to 16 IndiGo tier); 3 on other spends; 0.5 on UPI; 0.5 on insurance/utilities/fuel/rent/wallet, and since 22 Jul 2026 on FASTag, railways, government and education. None on cash/EMI. International earn 1 BluChip/₹100 since 26 Oct 2026 (was 3) — the trade-off for the removed markup. BluChips earn only on spend up to the credit limit per cycle (18 Jun 2026) and are forfeited for a cycle if the minimum due is missed (Jul 2026). BluChip value dynamic ₹0.40–0.60 (≈₹0.45), redeemable only on IndiGo one-way flights (base fare+fuel), min 500, 24-mo validity. Milestone bonus BluChip vouchers on spends.",
  },
  {
    id: "bob_eterna",
    name: "BOBCARD Eterna",
    short: "BOB Eterna",
    network: "Visa Infinite",
    issuer: "Bank of Baroda",
    creditLimit: 200000,
    annualFee: 0,
    feeWaivable: false,
    forexPct: 2.0,
    loungeRule: "Unlimited (₹75K prior qtr)",
    status: "active",
    pointValue: 0.25,
    baseRatePct: 0.75,
    bestRatePct: 3.75,
    statementDay: 13,
    notes: "LTF — you pay ₹0 joining & ₹0 annual. 5X (15 RP/₹100 = 3.75%) on dining, travel, online shopping & international; base 3 RP/₹100 (0.75%); 5X cap 5,000 RP/cycle (~₹33K). Welcome: 10,000 RP @ ₹50K/60d + FITPASS Pro (activate ≈60d; 6–12 mo by cohort). Lounge: ₹75K prior-qtr spend (raised mid-2026 from ₹40K). Annual: 20,000 RP @ ₹5L per anniversary year, raised to ₹8L from 5 Jan 2027. From 5 Jan 2027: points only on whole ₹100s of each txn, ₹99+GST per cashback redemption (min 2,000 RP), no points on EMI conversions, 2%+GST fee on rupee payments abroad / to foreign-registered merchants. Lounge list cut to 32 domestic lounges from 2 Nov 2026. RP never expire. Telecom (4814) earns base RP from 1 Apr 2026, utility (4900) from 1 Jul 2025. No RP on fuel. District BOGO ₹250/mo.",
  },
  {
    id: "yes_kiwi",
    name: "YES Bank Kiwi Neon",
    short: "YES Bank Neon",
    network: "RuPay",
    issuer: "YES Bank",
    creditLimit: 750000,
    annualFee: 1179,
    feeWaivable: false,
    forexPct: 3.5,
    loungeRule: "Up to 3/yr (Neon milestones)",
    status: "active",
    pointValue: 1.0,
    baseRatePct: 0.25,
    bestRatePct: 5.0,
    notes: "Neon cycle Apr 1 → Mar 31. Scan & pay 2%, online UPI 0.5%; Neon tops up to 3% / 4% / 5% of eligible spend at ₹50K / ₹1L / ₹1.5L (unchanged in 2026). Monthly Kiwis capped at 1% of the credit limit. Since 15 Jun 2026: no rewards on insurance, education, railways, tolls or jewellery; forex 3.5%.",
    statementDay: 16,
  },
  {
    id: "sbi_simplyclick",
    name: "SBI SimplyCLICK",
    short: "SBI SimplyCLICK",
    network: "Visa Platinum",
    issuer: "SBI Card",
    creditLimit: 242000,
    annualFee: 589,
    feeWaivable: true,
    feeWaiverAt: 100000,
    forexPct: 3.5,
    loungeRule: "—",
    status: "active",
    pointValue: 0.2,
    baseRatePct: 0.25,
    bestRatePct: 2.5,
    statementDay: 21,
    cycleEnd: "2026-10-21",
    notes: "Fee anniversary ~21 Oct (waiver year = day after fee → next fee). ONLINE voucher milestones (₹1L/₹2L Cleartrip/Yatra) track a separate year — statement reset ~22 May 2026. Tax/rent usually excluded from fee waiver; vouchers need online spend. Since 1 Apr 2026 statement-credit redemption only in multiples of 4,000 RP (max 60,000/month). From 1 Dec 2026: 1% fee on any single transport payment over ₹30,000 and on fuel beyond ₹50,000 a cycle.",
  },
  {
    id: "amazon_pay_icici",
    name: "Amazon Pay ICICI Bank",
    short: "Amazon Pay ICICI",
    network: "Visa Platinum",
    issuer: "ICICI Bank",
    creditLimit: 120000,
    annualFee: 0,
    feeWaivable: false,
    forexPct: 1.99,
    loungeRule: "—",
    status: "active",
    pointValue: 1.0,
    baseRatePct: 1.0,
    bestRatePct: 5.0,
    notes: "LTF. 5% Prime / 3% non-Prime on Amazon.in shopping + flights & hotels via Amazon; ~2% on bills/recharges and Amazon bus/train; 2% Login & Pay partners; 1% else. Cashback as Amazon Pay balance.",
  },
  {
    id: "hsbc_live_plus",
    name: "HSBC Live+",
    short: "HSBC Live+",
    network: "Visa Infinite",
    issuer: "HSBC",
    creditLimit: 714000,
    annualFee: 1179, // ₹999 + GST approx
    feeWaivable: true,
    feeWaiverAt: 200000,
    forexPct: 1.99,
    loungeRule: "2 domestic/yr (1 per 6 months) + 1 international/yr",
    status: "active",
    pointValue: 1.0,
    baseRatePct: 1.5,
    bestRatePct: 10.0,
    statementDay: 1,
    notes: "Visa Infinite. 10% statement CB (auto ~45d) on dining, food delivery, grocery, shopping & utilities — shared cap ₹1,200/mo; Amazon/Flipkart = 1.5% only; Myntra 10% promo till 31 Oct 2026 then 1.5%. 0% (no CB at all, not even 1.5%) on: jewellery/antiques 5094/5932/5937/5944, fuel, rent, wallets, insurance, education & govt, tolls, hospitals 8062, local transport 4111, gambling, wholesale, B2B, quasi-cash — and on ALL international spends since 26 Jul 2026 (traded for the 1.99% markup). Welcome: ₹1k CB @ ₹25k/30d + app login; activate ≥₹300 → ₹750 Amazon/Zomato/Swiggy voucher; online+VKYC → ₹250 Amazon. Live+ Reserve (DineWithTimesPrime) from 1 Aug 2026. Perks: District + BookMyShow BOGO, District Play sports, Sephora 10%, Times Prime lifestyle, 2 domestic + 1 intl lounge/yr, ₹250/qtr contactless fuel CB (≥₹10k spend), ITC/Avis/IHG/Agoda/Meet&Greet via Infinite. Forex 1.99%. Fee ₹999+GST, waived at ₹2L/yr.",
  },
  {
    id: "hdfc_regalia_gold",
    name: "HDFC Bank Regalia Gold",
    short: "Regalia Gold",
    network: "Mastercard World",
    issuer: "HDFC Bank",
    creditLimit: 300000,
    annualFee: 2950, // ₹2,500 + GST
    feeWaivable: true,
    feeWaiverAt: 400000,
    forexPct: 2.0,
    loungeRule: "6 intl/yr Priority Pass (no spend) + 3 domestic/qtr (₹60K prior qtr)",
    status: "active",
    // SmartBuy flights/hotels value. Gold Catalogue ≈ ₹0.65, Accor 2:1 ≈ ₹1.
    pointValue: 0.5,
    baseRatePct: 1.25,
    bestRatePct: 12.5,
    statementDay: 23,
    notes: "Mastercard World. Issued 12 Dec 2026, ₹3L limit, statement on the 23rd. 5 RP/₹200 retail (1.25% at ₹0.50). 5X (6.25%) at Myntra, Nykaa, Reliance Digital, M&S — online or POS, paid directly (not via wallet), bonus capped 5,000 RP/month (~₹50k). SmartBuy: hotels 10X (12.5%), flights/bus/Gyftr vouchers/Apple/Myntra 5X (6.25%), trains 3X; bonus cap 4,000 RP/month (3,000 from vouchers), credited within 90 working days. No RP on fuel, cash, EMI, fees. Insurance & grocery max 2,000 RP/month each; 50,000 RP/statement cap. RP expire in 2 years. Redeem: Accor 2:1 (~₹1/RP) > Gold Catalogue ₹0.65 > SmartBuy travel ₹0.50 (≤70% of booking) > vouchers ₹0.35. Milestones: one ₹1,500 voucher per ₹1.5L calendar quarter — pick Marriott Experience (Club Marriott South Asia app certificate), Myntra, Nykaa, M&S or Reliance Digital; unlocks within 48h, download within 60 days of quarter-end. ₹5k flight voucher at ₹5L and ₹7.5L per card year. Welcome: Swiggy One + MMT Black Gold at ₹1L in 90 days (by 12 Mar 2027). Mastercard World golf: Regalia BINs get 2 games + 2 lessons a month (standard World: 4 games + 12 lessons a year) via 1800-102-6263. Lounge: Priority Pass 6 intl/yr with no spend; 3 domestic/qtr on ₹60K prior-quarter spend (EMI excluded) — card opened in Dec so Jan–Mar 2027 is exempt. Boarding Edge (DreamFolks via SmartBuy): any 2 per calendar quarter in total from spa / buffet / base-room upgrade (1 night, taxes extra) / ₹750 Uber code (one ride to or from the airport, valid 6 months) — only at the boarding pass's destination city in India, one active voucher at a time; upload the pass 3 days before to 6 days after the flight. Activation ₹250 (first txn within 37 days) arrives as a gift voucher, or HDFC Digital Rupee if you hold an HDFC savings account, within 90 days of the offer end. Forex 2%. Fee ₹2,500+GST, waived at ₹4L/yr.",
  },
];

/** Regalia Gold milestones run per card year from the issue date, not per calendar year. */
export const REGALIA_ISSUE_DATE = "2026-12-12";
/** Regalia Gold 5X brands: bonus 20 RP/₹200 stops at 5,000 RP a month ≈ this much spend. */
export const REGALIA_5X_CAP_SPEND_INR = 50000;
/** SmartBuy accelerated bonus cap per calendar month (base points continue past it). */
export const REGALIA_SMARTBUY_BONUS_CAP_RP = 4000;
export const REGALIA_QUARTER_MILESTONE_INR = 150000;
export const REGALIA_QUARTER_VOUCHER_INR = 1500;
export const REGALIA_LOUNGE_GATE_INR = 60000;
/** Three domestic visits a quarter, discounted because BOB and Scapia already cover most airports. */
export const REGALIA_LOUNGE_QUARTER_VALUE_INR = 1000;
export const REGALIA_WELCOME_SPEND_INR = 100000;
export const REGALIA_WELCOME_DAYS = 90;
/** Swiggy One + MMT Black Gold — valued conservatively since both overlap perks you already have. */
export const REGALIA_WELCOME_VALUE_INR = 1000;
/** One-off offer: ₹250 for the first Regalia Gold transaction made by this date. */
export const REGALIA_FIRST_TXN_BONUS_INR = 250;
export const REGALIA_FIRST_TXN_DEADLINE = "2027-01-15";

export const ANNUAL_MILESTONES: readonly AnnualMilestone[] = [
  // Amex PT milestones removed with the card (₹4L collected; ₹7L Taj not being chased).
  // Amex withdraws the intermediate 50% band on 15 Nov 2026; after that a ₹90,000–₹1,49,999
  // spender pays the full renewal and only the ₹1.5L full waiver is worth chasing.
  { cardId: "amex_mrcc", threshold: 90000, reward: "50% renewal-fee waiver", rewardValueInr: 2655, hit: false, endsOn: "2026-11-15", notes: "Withdrawn from 15 Nov 2026 — only the ₹1.5L full waiver survives." },
  { cardId: "amex_mrcc", threshold: 150000, reward: "100% renewal-fee waiver", rewardValueInr: 5310, hit: false },
  { cardId: "sbi_simplyclick", threshold: 100000, reward: "₹2K Cleartrip/Yatra e-voucher (online)", rewardValueInr: 2000, hit: false, notes: "SMS code ~within 30 days of hitting; ~6 months validity. Separate from fee waiver." },
  { cardId: "sbi_simplyclick", threshold: 200000, reward: "Additional ₹2K Cleartrip/Yatra e-voucher (online)", rewardValueInr: 2000, hit: false },
  // 5,000 BluChips × ~₹0.45 IndiGo wallet ≈ ₹2,250 (not the old ₹650 under-value).
  { cardId: "idfc_indigo", threshold: 200000, reward: "5,000 BluChips voucher", rewardValueInr: 2250, hit: true },
  { cardId: "idfc_indigo", threshold: 500000, reward: "5,000 BluChips voucher", rewardValueInr: 2250, hit: true },
  { cardId: "idfc_indigo", threshold: 800000, reward: "5,000 BluChips voucher", rewardValueInr: 2250, hit: false },
  { cardId: "idfc_indigo", threshold: 1000000, reward: "5,000 BluChips voucher", rewardValueInr: 2250, hit: false },
  { cardId: "idfc_indigo", threshold: 1200000, reward: "5,000 BluChips voucher", rewardValueInr: 2250, hit: false },
  { cardId: "bob_eterna", threshold: 50000, reward: "10,000 RP (welcome, 60-day)", rewardValueInr: 2500, hit: false },
  // BOBCARD raises the anniversary bonus to ₹8L from 5 Jan 2027 and adds a ₹99+GST fee per
  // cashback redemption, so the 20,000 RP nets ~₹4,883 from then.
  { cardId: "bob_eterna", threshold: 500000, reward: "20,000 RP (annual)", rewardValueInr: 5000, hit: false, endsOn: "2027-01-05", notes: "Replaced by the ₹8L threshold from 5 Jan 2027." },
  { cardId: "bob_eterna", threshold: 800000, reward: "20,000 RP (annual, from 5 Jan 2027)", rewardValueInr: 4883, hit: false },
  { cardId: "hsbc_live_plus", threshold: 25000, reward: "₹1,000 welcome cashback (₹25k/30d + app login)", rewardValueInr: 1000, hit: false },
  { cardId: "hsbc_live_plus", threshold: 200000, reward: "Annual fee waived (₹999+GST)", rewardValueInr: 1179, hit: false },
  { cardId: "hdfc_regalia_gold", threshold: 400000, reward: "Annual fee waived (₹2,500+GST)", rewardValueInr: 2950, hit: false },
  { cardId: "hdfc_regalia_gold", threshold: 500000, reward: "₹5,000 flight voucher", rewardValueInr: 5000, hit: false, notes: "Claim on SmartBuy within 60 days of unlocking." },
  { cardId: "hdfc_regalia_gold", threshold: 750000, reward: "Another ₹5,000 flight voucher", rewardValueInr: 5000, hit: false },
];

/**
 * Annual milestones still worth chasing on the given date — i.e. with any `endsOn`
 * withdrawal date still in the future. Ranking and the briefing should use this rather
 * than the raw array, so a milestone the issuer has already withdrawn can't be scored
 * as marginal value and pull spend toward a reward that no longer exists.
 */
export function liveAnnualMilestones(today?: string | Date): readonly AnnualMilestone[] {
  const now = today ? new Date(today) : new Date();
  if (!Number.isFinite(now.getTime())) return ANNUAL_MILESTONES;
  return ANNUAL_MILESTONES.filter((m) => !m.endsOn || new Date(m.endsOn) > now);
}

export const MONTHLY_MILESTONES: readonly MonthlyMilestone[] = [
  { cardId: "amex_gold", rule: "6 transactions ≥₹1,000 in calendar month", rewardMr: 1000, rewardInr: 580, minSpend: 6000 },
  { cardId: "amex_mrcc", rule: "4 transactions ≥₹1,500 in calendar month", rewardMr: 1000, rewardInr: 580, minSpend: 6000 },
  { cardId: "amex_mrcc", rule: "₹20,000 total in calendar month (enrolled)", rewardMr: 1000, rewardInr: 580, minSpend: 20000 },
  { cardId: "scapia", rule: "≥₹20,000 combined V+R per billing cycle (25→24) for lounge / airport privileges (next statement)", rewardMr: 0, rewardInr: 1000, minSpend: 20000 },
  { cardId: "bob_eterna", rule: "≥₹75,000 in the preceding calendar quarter → unlimited domestic lounge next quarter (was ₹40,000 until 1 Oct 2026)", rewardMr: 0, rewardInr: BOB_LOUNGE_QUARTER_VALUE_INR, minSpend: BOB_LOUNGE_GATE_INR },
  { cardId: "hsbc_live_plus", rule: "Shared 10% accel cap ₹1,200/mo (~₹12k dining/food/grocery/utility/shopping)", rewardMr: 0, rewardInr: 1200, minSpend: 12000 },
  { cardId: "hdfc_regalia_gold", rule: "₹1.5L in a calendar quarter → ₹1,500 voucher (Marriott / Myntra / MMT Hotels / M&S / Reliance Digital)", rewardMr: 0, rewardInr: 1500, minSpend: 150000 },
  { cardId: "hdfc_regalia_gold", rule: "≥₹60,000 in the calendar quarter → 3 domestic lounge visits next quarter (EMI excluded)", rewardMr: 0, rewardInr: 1000, minSpend: 60000 },
];

/**
 * The catalogue as it currently stands, with any accepted runtime patches applied.
 *
 * Prefer this over the raw `CARDS` export anywhere a live term matters — rates, fees,
 * limits, lounge rules. `CARDS` remains the compiled baseline and is still correct when
 * no overlay is hydrated (tests, cold server render), but it won't reflect an issuer
 * change you accepted since the last deploy.
 */
export function effectiveCards(): readonly Card[] {
  return CARDS.map(withOverlay);
}

export function getCardById(id: string): Card | undefined {
  const base = CARDS.find((c) => c.id === id);
  return base ? withOverlay(base) : undefined;
}

/**
 * Can this route still be recommended? Non-card route ids ("upi", "giftcard",
 * "amazon_pay_balance"…) always pass. A known card must be in hand: "closed" is gone and
 * "applied"/"future" aren't here yet, so neither can be ranked, shown as an alternative,
 * trigger a tip, or raise a benefit-claim reminder.
 */
export function isRoutableCard(cardId: string): boolean {
  const card = getCardById(cardId);
  return !card || card.status === "active";
}

/**
 * Cards that can carry a bill for a given statement month (YYYY-MM).
 *
 * Closing a card doesn't settle its last statement, so a closed card stays billable
 * through its `finalBillMonth` and disappears by itself the month after — no cleanup
 * edit needed once the final payment is recorded.
 */
export function billableCardsFor(month: string, cards: readonly Card[] = effectiveCards()): Card[] {
  return cards.filter((c) => {
    if (c.status === "active") return true;
    return c.status === "closed" && !!c.finalBillMonth && month <= c.finalBillMonth;
  });
}

/** Sum of preset limits on active cards. Charge cards with creditLimit 0 (e.g. Amex Gold) are excluded. */
export function netCreditLimit(cards: readonly Card[] = effectiveCards()): number {
  return cards
    .filter((c) => c.status === "active" && c.creditLimit > 0)
    .reduce((sum, c) => sum + c.creditLimit, 0);
}
