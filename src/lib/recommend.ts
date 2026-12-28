import {
  CARDS,
  getCardById,
  isRoutableCard,
  liveAnnualMilestones,
  BOB_LOUNGE_QUARTER_VALUE_INR,
  bobLoungeGateFor,
  nextQuarterStart,
  nextQuarterLabel,
  quarterLabel,
  quarterStart,
  REGALIA_ISSUE_DATE,
  REGALIA_5X_CAP_SPEND_INR,
  REGALIA_SMARTBUY_BONUS_CAP_RP,
  REGALIA_QUARTER_MILESTONE_INR,
  REGALIA_QUARTER_VOUCHER_INR,
  REGALIA_LOUNGE_GATE_INR,
  REGALIA_LOUNGE_QUARTER_VALUE_INR,
  REGALIA_WELCOME_SPEND_INR,
  REGALIA_WELCOME_DAYS,
  REGALIA_WELCOME_VALUE_INR,
  REGALIA_FIRST_TXN_BONUS_INR,
  REGALIA_FIRST_TXN_DEADLINE,
} from "./cards";
import {
  REGALIA_BASE_RP_PER_200,
  regalia5xBrand,
  regaliaNoPoints,
  regaliaSmartBuyKind,
  smartBuyBonusRp,
  smartBuyVoucherBrand,
} from "./regalia";
import { MC_WORLD_DINING_PCT_OF_BILL, mastercardWorldDiningVenue } from "./mastercardBenefits";
import { findCashkaro } from "./cashkaro";
import { findBrandGcDeals, findGiftCardDeals, findWelcomeOffer, rankingGiftCardPct, isUnknownGiftCardBrand, type GiftCardDeal } from "./stacking";
import { findRedemption } from "./redemptions";
import { VISA_TIER_GUIDES } from "./visaBenefits";
import { isBenefitClaimed } from "./benefitClaims";
import { sbiFeeWaiverEligible } from "./spendTracking";
import {
  catalogOffersForTheatre,
  rankMovieOffers,
  type MovieGiftCardOffer,
} from "./movieGiftCards";
import type { Card, RecommendationResult, RouteOption } from "./types";
import { todayLocal } from "./utils";
import {
  VISA_PT_BASE_PCT,
  VISA_PT_END,
  VISA_PT_JETSETTER_INR,
  VISA_PT_JETSETTER_SPEND,
  VISA_PT_JETSETTER_TXNS,
  VISA_PT_START,
  VISA_PT_TAP_PCT,
  isVisaCard,
  visaPtActive,
} from "./visaPowerTravel";

/** Scapia combined V+R lounge unlock — ₹20k per billing cycle (statement day 24 → 25…24). */
const SCAPIA_LOUNGE_MONTH_INR = 20000;
/** Soft ₹ value of a cycle's Scapia lounge / airport privileges — discounted because BOB and Regalia lounges overlap. */
const SCAPIA_LOUNGE_UNLOCK_VALUE_INR = 1000;
/**
 * Amex PT milestone structure nerf / post-by deadline (user letter).
 * Hit ₹4L eligible spend before this date; Cleartrip-style stacks must not outrank that push.
 */
const AMEX_PT_4L_DEADLINE = "2026-09-10";
const AMEX_PT_4L_THRESHOLD = 400000;
const AMEX_PT_4L_REWARD_INR = 5000;

/**
 * IDFC went zero-forex on 9 Sep 2026 and pays for it by cutting the international
 * earn from 3 BluChips/₹100 to 1 from 26 Oct 2026. Until that date a foreign spend
 * yields the full 3 chips with no markup, which is the best window the card will
 * ever have abroad — so the rate has to be date-aware, not a single constant.
 */
const IDFC_INTL_EARN_CUT_DATE = "2026-10-26";

/** BOB Eterna's 5× accelerator stops after 5,000 RP/cycle ≈ this much spend; the rest earns 1×. */
const BOB_5X_CAP_SPEND_INR = 33000;

/** From this date BOBCARD earns points only on whole ₹100s of each transaction. */
const BOB_ROUND_DOWN_FROM = "2027-01-05";

/** BOB 5× rate on this spend, blended down to 0.75% for the part beyond the cycle's 5× allowance. */
function bob5xPct(input: { bobCycleSpend5x?: number; today?: string }, amt: number): number {
  if (amt <= 0) return 3.75;
  const at5x = Math.min(amt, Math.max(0, BOB_5X_CAP_SPEND_INR - (input.bobCycleSpend5x ?? 0)));
  const pct = (at5x * 3.75 + (amt - at5x) * 0.75) / amt;
  const rounds = (input.today ?? new Date().toISOString().slice(0, 10)) >= BOB_ROUND_DOWN_FROM;
  return rounds ? (pct * Math.floor(amt / 100) * 100) / amt : pct;
}

/**
 * e-Pay Tax (income-tax e-Filing portal) Payment Gateway charges. Credit card is 0.85%
 * of the tax plus 18% GST on the fee, levied over and above the tax itself. UPI (BHIM-UPI),
 * UPI QR and RuPay debit are explicitly NIL, and direct net banking through an authorised
 * bank carries no fee (via the gateway it's a flat ₹5–12).
 */
const TAX_GATEWAY_CC_FEE_PCT = 0.85 * 1.18; // ≈1.003%
const TAX_GATEWAY_NETBANKING_FEE_INR = 12;

/** The tax portal's gateways settle Visa / Mastercard / RuPay only — Amex isn't accepted. */
const TAX_PORTAL_ACCEPTS_AMEX = false;


function idfcIntlChipsPer100(input: RecommendInput): number {
  return parseToday(input) >= new Date(`${IDFC_INTL_EARN_CUT_DATE}T00:00:00`) ? 1 : 3;
}

/** IDFC's international return as a % of spend (no markup to net off since 9 Sep 2026). */
function idfcIntlPct(input: RecommendInput): number {
  return idfcIntlChipsPer100(input) * (getCardById("idfc_indigo")?.pointValue ?? 0.45);
}

function visaInfiniteOffer(id: string): { title: string; link?: string; howToClaim?: string } | null {
  const perk = VISA_TIER_GUIDES.find((g) => g.tier === "infinite")?.perks.find((p) => p.id === id);
  return perk ? { title: perk.title, link: perk.link, howToClaim: perk.howToClaim } : null;
}

/**
 * How liquid/usable a route's reward is:
 *  - "cash"     → cashback, statement credit, gift-card discount, Cashkaro, Kiwi, BOB/SBI RP
 *  - "flexible" → Amex MR (good but needs redemption/transfer)
 *  - "locked"   → travel-locked coins you must accumulate & redeem on travel (Scapia, BluChips)
 * Used to weight ranking so locked currencies don't out-rank equal-nominal liquid cash.
 */
function liquidityOf(cardId: string, label: string): "cash" | "flexible" | "locked" {
  const l = label.toLowerCase();
  if (cardId === "scapia") return l.includes("forex") ? "cash" : "locked"; // 0% forex saving is real cash; coins are locked
  if (cardId === "idfc_indigo") return l.includes("forex") ? "cash" : "locked"; // BluChips travel-locked
  if (cardId === "amex_gold" || cardId === "amex_plat_travel" || cardId === "amex_mrcc" || cardId === "hdfc_regalia_gold") return "flexible";
  return "cash"; // kiwi (cashable), bob/sbi RP (statement credit), amazon cashback, gift cards, cashkaro, etc.
}

/**
 * Redemption-value range for a points-based route. The reward scales linearly with
 * the point value (₹/point), while any fixed ShopWise fee stays constant.
 */
// Only these cards earn genuinely variable-value POINTS (everything else is cashback/discount/fixed).
const VARIABLE_POINTS_CARDS = new Set(["amex_gold", "amex_plat_travel", "amex_mrcc", "idfc_indigo", "sbi_simplyclick", "hdfc_regalia_gold"]);

function pointsRange(cardId: string, label: string, totalRewardInr: number, effectivePct: number, amt: number):
  { worstPct: number; typicalPct: number; bestPct: number; currency: string } | null {
  if (!VARIABLE_POINTS_CARDS.has(cardId)) return null; // BOGO/cashback/discount routes aren't points
  // A discount/cashback/coupon route on a points card (rare) isn't earning that card's points:
  if (/bogo|cashback|gift card|discount|district/i.test(label)) return null;
  const r = findRedemption(cardId);
  if (!r || amt <= 0 || totalRewardInr <= 0) return null;
  if (r.worst === r.best) return null; // fixed-value currency → no range
  const feeInr =
    /shopwise/i.test(label) && /amazon/i.test(label) ? amt * 0.0177 : 0; // Amazon Pay GC only; Swiggy ShopWise has no fee
  const gross = totalRewardInr + feeInr; // reward value at typical, before fee
  const netAt = (v: number) => Math.max(0, gross * (v / r.typical) - feeInr);
  return {
    worstPct: (netAt(r.worst) / amt) * 100,
    typicalPct: effectivePct,
    bestPct: (netAt(r.best) / amt) * 100,
    currency: r.currency,
  };
}

/** Build a complete RouteOption from a partial, filling sensible defaults. */
function mkOption(amt: number, o: Partial<RouteOption> & { cardId: string; label: string; effectivePct: number; rationale: string }): RouteOption {
  const base = o.baseRewardInr ?? amt * (o.effectivePct / 100);
  const bonus = o.bonusRewardInr ?? 0;
  return {
    cardId: o.cardId, label: o.label, effectivePct: o.effectivePct,
    baseRewardInr: base, bonusRewardInr: bonus, totalRewardInr: base + bonus,
    feasible: o.feasible ?? true, feasibilityNote: o.feasibilityNote,
    pros: (o.pros ?? []).filter(Boolean), cons: (o.cons ?? []).filter(Boolean),
    cashkaroSuggested: o.cashkaroSuggested ?? false,
    worstCasePct: o.worstCasePct ?? o.effectivePct, bestCasePct: o.bestCasePct ?? o.effectivePct,
    steps: o.steps ?? [], rationale: o.rationale,
    ifCardNotAllowed: o.ifCardNotAllowed,
  };
}

/**
 * What to do when the recommended credit card is declined / not accepted.
 * Stalls often take UPI QR even when they refuse cards — Kiwi is the usual backup.
 */
function cardDeclinedFallbackFor(
  input: RecommendInput,
  amt: number,
  primaryCardId: string
): RouteOption["ifCardNotAllowed"] {
  if (primaryCardId === "upi" || primaryCardId === "cash" || primaryCardId === "amazon_pay_balance") {
    return {
      label: "If this also fails → cash / debit",
      cardId: "cash",
      effectivePct: 0,
      steps: ["Pay cash or debit", "No card rewards"],
      rationale: "Last resort when even UPI / balance rails fail.",
    };
  }
  if (input.channel === "foreign" || input.isForeign) {
    return {
      label: "If card not allowed → local cash / another 0% forex card",
      cardId: "cash",
      effectivePct: 0,
      steps: [
        "Try the other 0% forex card first — IDFC Indigo (Mastercard) or Scapia (Visa)",
        "Otherwise local currency cash / debit",
      ],
      rationale: "Abroad: prefer another 0% forex card before cash.",
    };
  }

  const kiwiBlocked = kiwiExcluded(input.category || "", input.merchant || "").excluded;
  const canKiwi =
    primaryCardId !== "yes_kiwi" &&
    !kiwiBlocked &&
    amt >= 500 &&
    input.channel !== "upi_normal";

  const offlineLike =
    input.channel === "offline_pos" ||
    input.channel === "upi" ||
    /dining|restaurant|stall|grocery|kirana|salon|pharmacy|chemist|parking|offline|pos/i.test(
      `${input.merchant} ${input.category}`
    );

  if (canKiwi && offlineLike) {
    return {
      label: "If card not allowed → Kiwi UPI scan & pay (~2%)",
      cardId: "yes_kiwi",
      effectivePct: 2,
      steps: [
        "Ask for the UPI QR (stalls often refuse cards but accept UPI)",
        "Open Kiwi → Scan & pay (not PhonePe)",
        `Pay ${inr(amt)} via Kiwi CC-UPI → ~2% cashable`,
      ],
      rationale:
        "Most small restaurants / stalls block credit cards on POS but still show a UPI QR. Kiwi turns that scan into ~2% cashback.",
    };
  }

  if (primaryCardId === "yes_kiwi" || !canKiwi) {
    return {
      label: "If card / Kiwi not allowed → PhonePe / GPay UPI (0%) or cash",
      cardId: "upi",
      effectivePct: 0,
      steps: [`Pay ${inr(amt)} via PhonePe / GPay UPI`, "Or cash / debit — 0% rewards"],
      rationale: "When credit cards and Kiwi aren't options, normal UPI or cash is the fallback.",
    };
  }

  // Online / app checkout declined this card — try UPI if the merchant offers it.
  return {
    label: "If this card not allowed → another ranked card, or UPI at checkout",
    cardId: "upi",
    effectivePct: 0,
    steps: [
      "Pick the next card in the ranked list below",
      "Or pay via UPI if the checkout / merchant offers it (0% unless Kiwi QR)",
    ],
    rationale: "Online declines are usually card-specific — try the next-best ranked route before giving up rewards.",
  };
}

export type RecommendInput = {
  merchant: string;
  category: string;
  amount: number;
  channel: "online" | "offline_pos" | "upi" | "upi_normal" | "merchant_app" | "foreign";
  isForeign?: boolean;
  ptccEligibleSpend?: number;
  mrccCycleSpend?: number;
  bobYtdSpend?: number;
  bobCycleSpend5x?: number;
  /** BOB spend this calendar quarter — decides next quarter's unlimited domestic lounge. */
  bobQuarterSpend?: number;
  /** BOB spend last calendar quarter — decides whether lounge is active right now. */
  bobPriorQuarterSpend?: number;
  sbiYtdSpend?: number;
  /** SBI SimplyCLICK fee-waiver eligible spend (anniversary year) — separate from online voucher YTD. */
  sbiFeeWaiverSpend?: number;
  idfcYtdSpend?: number;
  blckYtdSpend?: number; // legacy unused
  hsbcLivePlusYtdSpend?: number;
  livePlusAccelCashbackUsedThisMonth?: number;
  /** Regalia Gold card-year spend (from issue date). */
  regaliaYtdSpend?: number;
  regaliaHasTxn?: boolean;
  /** Visa Power Travel Jetsetter progress per Visa card. */
  visaPt?: Record<string, { txns: number; spend: number }>;
  /** Regalia Gold spend this calendar quarter. */
  regaliaQuarterSpend?: number;
  regalia5xMonthSpend?: number;
  regaliaSmartBuyBonusRp?: number;
  regaliaIssueDate?: string;
  goldThisMonthTxnsAt1k?: number;
  mrccThisCycleTxnsAt1500?: number;
  mrccThisCycleAmount?: number;
  goldShopwiseUsedThisMonth?: number;
  /** Idle Swiggy Money from prior ShopWise ₹1k coupons. */
  swiggyMoneyBalance?: number;
  bobBogoUsedThisMonth?: boolean;
  /** HSBC Live+ District / BookMyShow cinema BOGO already used this calendar month. */
  livePlusBogoUsedThisMonth?: boolean;
  scapiaMonthlySpend?: number;
  kiwiNeonCycleSpend?: number;
  swiggyBlckIssued?: boolean; // legacy — always treat as false (card not obtained)
  amazonPayIciciIssued?: boolean;
  primeMember?: boolean;
  amazonPayBalance?: number;
  amazonWelcomeClaimed?: string[];
  giftCardRateOverrides?: Record<string, number>;
  cashkaroPctOverride?: number; // live Cashkaro % you see (e.g. a limited-time sale) — overrides defaults
  amazonOrderCashbackInr?: number; // order-level Amazon offer cashback you see at checkout (e.g. ₹200 on orders > ₹1398)
  /** IndiGo BluChip voucher ₹ you will apply at IndiGo checkout (e.g. 5,000 from IDFC milestone). */
  indigoBluChipVoucherInr?: number;
  /** Live CRED gift-card discount % (shopping / BMS if still listed — not PVR/Cinepolis). */
  credGiftCardPctOverride?: number;
  /** Cinema chain for movie bookings — drives GC merchant label / ranking. */
  movieTheatre?: "pvr" | "cinepolis" | "inox" | "bms" | "district" | "other";
  /** Live movie GC offers from /api/movie-gift-cards (preferred over catalog). */
  movieGiftCardOffers?: MovieGiftCardOffer[];
  bobEternaIssueDate?: string;
  bobWelcomeUnlocked?: boolean;
  hsbcLivePlusIssueDate?: string;
  hsbcWelcomeClaimed?: boolean;
  /** Live+ spend inside the 30-day welcome window (from txn log). Falls back to YTD if unset. */
  hsbcLivePlusWelcomeSpend?: number;
  /** Hit milestones as `${cardId}:${threshold}` — skip already-unlocked annual rewards. */
  milestonesHit?: string[];
  /** /claims checklist — same source of truth as portal Benefit claims page. */
  benefitClaims?: Record<string, boolean>;
  hdfcDebitWelcomeGyftrClaimed?: boolean;
  gyftrBalance?: number;
  gyftrVouchers?: { id: string; redeemed?: boolean; valueInr?: number }[];
  /**
   * Amex MRCC ₹20k/mo bonus: true = confirmed enrolled on /claims;
   * false = marked not enrolled; undefined = unknown (still count toward amount with a tip).
   */
  mrcc20kEnrolled?: boolean;
  ptccLoungesUsed?: number;
  ptccLoungesUsedThisQuarter?: number;
  today?: string; // ISO; used for calendar-month milestone feasibility
  // legacy aliases
  goldMonthlyTxnsDone?: number;
  mrccMonthlyTxnsDone?: number;
  mrccMonthlyAmount?: number;
};

/**
 * ShopWise e-vouchers (Reward Multiplier brand links closed 30 Sep 2026; ShopWise bonus
 * continues, capped at 25,000 bonus MR a month):
 *  - 5× MR ≈ 5.8% gross @ ₹0.58/MR
 *  - Amazon Pay vouchers: +1.5%+GST convenience fee → ~4.03% net
 *  - Swiggy vouchers: no convenience fee → full ~5.8%
 */
const SHOPWISE_GROSS_PCT = 5.8;
const SHOPWISE_FEE_PCT = 1.5 * 1.18; // 1.77% — Amazon Pay GC only
const SHOPWISE_NET_PCT = +(SHOPWISE_GROSS_PCT - SHOPWISE_FEE_PCT).toFixed(2); // ≈ 4.03% Amazon Pay
const SHOPWISE_SWIGGY_PCT = SHOPWISE_GROSS_PCT; // no fee on Swiggy vouchers

/** HSBC Live+ Visa Infinite reval (26 Jul 2026): shared accelerated cashback cap. */
const LIVE_PLUS_ACCEL_PCT = 10;
const LIVE_PLUS_ACCEL_CAP_INR = 1200; // ≈ ₹12k eligible accelerated spend / month
const LIVE_PLUS_BASE_PCT = 1.5;
/** Welcome refreshed Jul 2026: ₹1k CB when app login + ₹25k spend in first 30 days. */
const LIVE_PLUS_WELCOME_SPEND = 25000;
/** Temporary: Live+ earns 10% on Myntra shopping until this date (then marketplace 1.5%). */
const LIVE_PLUS_MYNTRA_PROMO_END = new Date("2026-10-31T23:59:59");

function livePlusMyntraPromoActive(today?: string): boolean {
  const d = today ? new Date(today) : new Date();
  return Number.isFinite(d.getTime()) && d <= LIVE_PLUS_MYNTRA_PROMO_END;
}

/** Amazon / Flipkart always 1.5%; Myntra excluded after promo ends 31 Oct 2026. */
function isLivePlusMarketplaceExcluded(merchant: string, category: string, today?: string): boolean {
  const t = `${merchant} ${category}`.toLowerCase();
  if (/\bamazon\b|\bamzn\b|flipkart|\bfkrt\b/.test(t)) return true;
  if (/\bmyntra\b/.test(t)) return !livePlusMyntraPromoActive(today);
  return false;
}

/**
 * Live+ 10% buckets (post-reval): dining, food delivery, groceries, utilities, shopping
 * (shopping excludes Amazon/Flipkart; Myntra allowed only during promo). Returns null if base 1.5%.
 */
function livePlusAccelBucket(merchant: string, category: string, today?: string):
  "food" | "dining" | "grocery" | "utility" | "shopping" | null {
  if (isLivePlusMarketplaceExcluded(merchant, category, today)) return null;
  // A 0%-cashback MCC can't reach the 10% band either. Checked before the bucket
  // keywords because several excluded categories ("shopping" at a jeweller, a utility
  // paid to a government biller) would otherwise match a bucket and claim 10%.
  if (livePlusExcluded(category, merchant).excluded) return null;
  const c = category.toLowerCase();
  const m = merchant.toLowerCase();
  if (/\bmyntra\b/.test(`${m} ${c}`) && livePlusMyntraPromoActive(today)) return "shopping";
  if (
    m.includes("swiggy") || c === "swiggy" ||
    m.includes("zomato") || c.includes("zomato") ||
    c.includes("food delivery")
  ) return "food";
  if (c.includes("dining") || c.includes("restaurant")) return "dining";
  if (
    c.includes("grocery") || c.includes("instamart") || c.includes("kirana") ||
    m.includes("instamart") || m.includes("blinkit") || m.includes("zepto") ||
    m.includes("bigbasket") || m.includes("big basket") || m.includes("kirana")
  ) return "grocery";
  if (
    c.includes("utility") || c.includes("electric") || c.includes("mobile") ||
    c.includes("recharge") || c.includes("broadband") || c.includes("dth") ||
    (c.includes("tv") && !c.includes("movie")) || c.includes("gas") || c.includes("water") ||
    m.includes("utility") || m.includes("electric") || m.includes("recharge") ||
    m.includes("broadband") || m.includes("dth") || m.includes("bbps") ||
    /\b(gas|water)\s*bill\b/.test(m)
  ) return "utility";
  if (
    c.includes("shopping") || c.includes("fashion") || c.includes("electronics") ||
    c.includes("online") || c.includes("apparel") || c.includes("myntra")
  ) return "shopping";
  return null;
}

/**
 * MCCs that earn NO Live+ cashback — not the 10%, and not the 1.5% base either.
 * Straight from the HSBC Live+ Services Guide MCC table ("0% Cashback" column).
 *
 * This matters most on jewellery: a big-ticket ring is exactly the spend where Live+
 * looks like the right answer on headline rate and actually pays nothing.
 */
function livePlusExcluded(cat: string, merchant: string): { excluded: boolean; reason?: string } {
  const c = `${cat} ${merchant}`.toLowerCase();
  if (/jewel|antique|gold\s*coin|tanishq|kalyan|malabar|senco|bluestone|caratlane/.test(c))
    return { excluded: true, reason: "jewellery & antiques (5094/5932/5937/5944)" };
  if (/fuel|petrol|diesel|hpcl|bpcl|iocl|indian\s*oil/.test(c))
    return { excluded: true, reason: "fuel MCCs (5013/5172/5541/5542/5552/5983)" };
  if (/\brent\b|landlord|nobroker|redgirraffe|real estate/.test(c))
    return { excluded: true, reason: "rent & property (6513/7012/7349)" };
  if (/wallet|gift\s*card|gyftr/.test(c))
    return { excluded: true, reason: "e-wallets (6540)" };
  if (/insurance/.test(c))
    return { excluded: true, reason: "insurance (5960/6300)" };
  if (/education|tuition|school|college|university|\btax\b|govt|government/.test(c))
    return { excluded: true, reason: "education & government (8211–8299, 9211–9950)" };
  if (/\btoll\b|fastag|bridge fee/.test(c))
    return { excluded: true, reason: "tolls & bridge fees (4784)" };
  if (/hospital|nursing home/.test(c))
    return { excluded: true, reason: "hospitals (8062)" };
  if (/local bus|bus ticket|metro|subway/.test(c))
    return { excluded: true, reason: "local transport (4111)" };
  if (/gambling|betting|casino/.test(c))
    return { excluded: true, reason: "gambling (7995)" };
  if (/investment|trading|stocks|mutual fund|crypto|money transfer/.test(c))
    return { excluded: true, reason: "financial institutions & quasi-cash (6010–6211/4829)" };
  if (/wholesale|\bmetro cash\b/.test(c))
    return { excluded: true, reason: "wholesale clubs (5300)" };
  return { excluded: false };
}

/**
 * Live+ earns nothing abroad. From 26 Jul 2026 HSBC cut the forex markup to 1.99% and
 * removed the 1.5% on international spends in the same stroke, so a foreign swipe is a
 * pure 1.99% cost with no offsetting cashback.
 */
function livePlusEarnsNothing(input: RecommendInput): { nothing: boolean; reason?: string } {
  if (input.isForeign || input.channel === "foreign") {
    return { nothing: true, reason: "international spends earn no cashback from 26 Jul 2026" };
  }
  const ex = livePlusExcluded(input.category || "", input.merchant || "");
  return ex.excluded ? { nothing: true, reason: `excluded MCC — ${ex.reason}` } : { nothing: false };
}

function livePlusCashOnTxn(
  amt: number,
  input: RecommendInput,
  accel: boolean
): { inr: number; pct: number; headroom: number; cappedAccelInr: number } {
  const used = input.livePlusAccelCashbackUsedThisMonth ?? 0;
  const headroom = Math.max(0, LIVE_PLUS_ACCEL_CAP_INR - used);
  if (livePlusEarnsNothing(input).nothing) {
    return { inr: 0, pct: 0, headroom, cappedAccelInr: 0 };
  }
  if (!accel || amt < 1) {
    const inr = amt * (LIVE_PLUS_BASE_PCT / 100);
    return { inr, pct: LIVE_PLUS_BASE_PCT, headroom, cappedAccelInr: 0 };
  }
  const uncappedBase = amt * (LIVE_PLUS_ACCEL_PCT / 100);
  const cappedBase = Math.min(uncappedBase, headroom);
  const overflow = Math.max(0, uncappedBase - cappedBase);
  const overflowAtBase = overflow > 0 ? (overflow / LIVE_PLUS_ACCEL_PCT) * LIVE_PLUS_BASE_PCT : 0;
  const inr = cappedBase + overflowAtBase;
  return { inr, pct: (inr / amt) * 100, headroom, cappedAccelInr: cappedBase };
}

function buildLivePlusOption(
  amt: number,
  bucket: "food" | "dining" | "grocery" | "utility" | "shopping",
  input: RecommendInput,
  opts?: { cashkaroInr?: number; cashkaroNote?: string }
): RouteOption {
  const ckInr = opts?.cashkaroInr ?? 0;
  const used = input.livePlusAccelCashbackUsedThisMonth ?? 0;
  const headroom = Math.max(0, LIVE_PLUS_ACCEL_CAP_INR - used);
  const uncappedBase = amt * (LIVE_PLUS_ACCEL_PCT / 100);
  const cappedBase = Math.min(uncappedBase, headroom);
  const overflow = Math.max(0, uncappedBase - cappedBase);
  const overflowAtBase = overflow > 0 ? (overflow / LIVE_PLUS_ACCEL_PCT) * LIVE_PLUS_BASE_PCT : 0; // remainder earns 1.5%
  const liveCash = cappedBase + overflowAtBase;
  const welcome = livePlusWelcomeBonus(input, amt);
  const welcomeInr = welcome?.inr ?? 0;
  const bucketLabel: Record<typeof bucket, string> = {
    food: "dining / food delivery",
    dining: "dining",
    grocery: "groceries",
    utility: "utilities (pay biller direct — not via Amazon)",
    shopping: "shopping (not Amazon / Flipkart; Myntra 10% till 31 Oct 2026)",
  };
  const capFull = headroom < 1;
  const effPct = ((liveCash + ckInr + welcomeInr) / amt) * 100;
  const offlinePos = input.channel === "offline_pos" || /offline|pos|swipe/i.test(input.category || "");
  const payStep =
    bucket === "utility"
      ? "Open BBPS / Google Pay / the biller app (not Amazon Pay bills)"
      : offlinePos && (bucket === "dining" || bucket === "grocery" || bucket === "shopping")
        ? `Swipe / tap HSBC Live+ at the ${bucket === "dining" ? "restaurant" : "store"} POS`
        : "Open the merchant app / site";
  return mkOption(amt, {
    cardId: "hsbc_live_plus",
    label: capFull
      ? `HSBC Live+ (accel cap full → ~${LIVE_PLUS_BASE_PCT}% base on this txn)`
      : ckInr > 0
        ? `Cashkaro → HSBC Live+ 10% (${bucketLabel[bucket]})`
        : `HSBC Live+ 10% on ${bucketLabel[bucket]}`,
    effectivePct: effPct,
    baseRewardInr: liveCash + ckInr,
    bonusRewardInr: welcomeInr,
    cashkaroSuggested: ckInr > 0,
    worstCasePct: capFull ? LIVE_PLUS_BASE_PCT : LIVE_PLUS_ACCEL_PCT,
    bestCasePct: effPct,
    feasible: true,
    feasibilityNote: capFull
      ? `₹${LIVE_PLUS_ACCEL_CAP_INR.toLocaleString("en-IN")}/mo 10% cap already used this month — this txn earns ${LIVE_PLUS_BASE_PCT}% base only`
      : headroom < uncappedBase
        ? `Only ~₹${Math.round(headroom)} of 10% headroom left this month; rest at ${LIVE_PLUS_BASE_PCT}%`
        : undefined,
    pros: [
      capFull
        ? `Accelerated cap already used — ${LIVE_PLUS_BASE_PCT}% statement cashback (auto ~45 days)`
        : `10% statement cashback (Visa Infinite) — liquid, auto-credited`,
      bucket === "dining"
        ? offlinePos
          ? "Offline restaurant POS swipe counts when MCC is dining (not only Swiggy/Zomato)"
          : "Dining MCC — restaurants / cafes (online or offline)"
        : "",
      `Shared accel cap ₹${LIVE_PLUS_ACCEL_CAP_INR.toLocaleString("en-IN")}/mo (~₹${Math.round(used)} used this month)`,
      "Also: Live+ Reserve dining (from 1 Aug 2026), District + BMS BOGO, 2 domestic + 1 intl lounge/yr",
      welcome?.note ?? "",
      opts?.cashkaroNote ?? "",
    ],
    cons: [
      "Amazon / Flipkart earn only 1.5% — use Amazon Pay ICICI for Amazon; Myntra 10% only till 31 Oct 2026",
      bucket === "utility" ? "Pay BBPS / GPay / biller app — not Amazon bill-pay (codes as Amazon 1.5%)" : "",
      bucket === "dining" ? "Rare wrong MCC (e.g. coded as retail) → falls to 1.5% — check statement" : "",
      "International spends earn 0% cashback post-deval — use Scapia abroad",
      "Fee ₹999+GST waived at ₹2L/yr",
    ],
    rationale: capFull
      ? `Live+ 10% monthly cap is exhausted. This ${bucket} spend earns ${LIVE_PLUS_BASE_PCT}% base until next calendar month.${ckInr > 0 ? ` Cashkaro still adds ${inr(ckInr)}.` : ""}`
      : `Live+ is your primary ${bucket} card at 10% (statement credit)${bucket === "dining" && offlinePos ? " — including normal restaurant POS swipes (dining MCC)" : ""}. Cap ₹${LIVE_PLUS_ACCEL_CAP_INR.toLocaleString("en-IN")}/mo across dining/food/grocery/utilities/shopping${ckInr > 0 ? `; Cashkaro adds ${inr(ckInr)}` : ""}.${welcome ? ` ${welcome.note}` : ""}`,
    steps: [
      ckInr > 0 ? "Open Cashkaro → click through to the merchant first" : "",
      payStep,
      `Pay ${inr(amt)} with HSBC Live+`,
      capFull
        ? `Expect ~${LIVE_PLUS_BASE_PCT}% (${inr(liveCash)}) — 10% cap already used`
        : `Expect ~${LIVE_PLUS_ACCEL_PCT}% on eligible portion (${inr(cappedBase)} toward ₹${LIVE_PLUS_ACCEL_CAP_INR.toLocaleString("en-IN")}/mo cap)`,
    ].filter(Boolean),
  });
}

/** Welcome: ₹1,000 cashback when HSBC app login + ₹25k spend within 30 days of issue. */
function livePlusWelcomeBonus(input: RecommendInput, amt: number): { inr: number; note: string } | null {
  if (input.hsbcWelcomeClaimed || claimed(input, "hsbc_welcome_1k")) return null;
  const issue = input.hsbcLivePlusIssueDate;
  if (!issue) return null;
  const today = input.today ? new Date(input.today) : new Date();
  const issued = new Date(issue);
  const days = Math.floor((today.getTime() - issued.getTime()) / (1000 * 60 * 60 * 24));
  if (days < 0 || days > 30) return null;
  // Prefer spend actually logged inside the 30-day window; fall back to YTD only if unset.
  const spent = input.hsbcLivePlusWelcomeSpend ?? input.hsbcLivePlusYtdSpend ?? 0;
  if (spent >= LIVE_PLUS_WELCOME_SPEND) return null;
  const remaining = LIVE_PLUS_WELCOME_SPEND - spent;
  const share = thresholdShare(spent, amt, LIVE_PLUS_WELCOME_SPEND, 1000, issued, new Date(issued.getTime() + 30 * 86400_000), today);
  const spentLabel = inr(spent + Math.min(amt, remaining));
  return {
    inr: share.inr,
    note: share.completes
      ? `Completes ₹25k/30-day welcome → unlocks full ₹1,000 cashback (also need HSBC app login)`
      : share.reachable
        ? `Builds welcome ₹25k/30d (${spentLabel}/₹25k) → +${inr(share.inr)} share of the ₹1k bonus`
        : `Welcome ₹25k/30d off pace (${spentLabel}/₹25k) — not counted`,
  };
}

/** Post-reval: hospital + local transport (bus/metro) earn 0% — not even 1.5% base. */
function livePlusZeroBase(merchant: string, category: string): boolean {
  const t = `${merchant} ${category}`.toLowerCase();
  // Only hospitals (MCC 8062) are excluded; clinics (8011/8099) and pharmacies (5912) still earn 1.5%.
  if (/hospital|healthcare/.test(t)) return true;
  return livePlusExcluded(category, merchant).excluded;
}

/**
 * Headline identity for a winning route. Non-card rails (UPI, cash, a gift card, Amazon
 * Pay balance) are legitimate winners on dead categories like tax and rent, so they need
 * their own identity — falling back to CARDS[0] silently captioned those wins as
 * "Amex Gold", contradicting the route directly underneath.
 */
function pickCard(id: string): Card {
  const real = getCardById(id);
  if (real) return real;
  return NON_CARD_RAILS[id] ?? NON_CARD_RAILS.other;
}

function railCard(id: string, name: string, short: string): Card {
  return {
    id,
    name,
    short,
    network: "—",
    issuer: "—",
    creditLimit: 0,
    annualFee: 0,
    feeWaivable: false,
    forexPct: 0,
    status: "active",
    pointValue: 0,
    baseRatePct: 0,
    bestRatePct: 0,
  };
}

const NON_CARD_RAILS: Record<string, Card> = {
  upi: railCard("upi", "UPI / bank transfer", "UPI"),
  cash: railCard("cash", "Cash or debit card", "Cash / debit"),
  giftcard: railCard("giftcard", "Gift card / voucher route", "Gift card"),
  amazon_pay_balance: railCard("amazon_pay_balance", "Amazon Pay balance", "Amazon Pay bal."),
  other: railCard("other", "Other payment method", "Other"),
};

function inr(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function daysSince(iso?: string, todayIso?: string): number {
  if (!iso) return 9999;
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return 9999;
  const now = todayIso ? new Date(todayIso).getTime() : Date.now();
  if (!Number.isFinite(now)) return 9999;
  return Math.floor((now - then) / (1000 * 60 * 60 * 24));
}

function claimStateOf(input: RecommendInput) {
  return {
    benefitClaims: input.benefitClaims,
    bobWelcomeUnlocked: input.bobWelcomeUnlocked,
    hsbcWelcomeClaimed: input.hsbcWelcomeClaimed,
    hdfcDebitWelcomeGyftrClaimed: input.hdfcDebitWelcomeGyftrClaimed,
    amazonWelcomeClaimed: input.amazonWelcomeClaimed,
    gyftrVouchers: input.gyftrVouchers,
    gyftrBalance: input.gyftrBalance,
  };
}

function claimed(input: RecommendInput, id: string): boolean {
  return isBenefitClaimed(id, claimStateOf(input));
}

/** Open claim / activate nudges tied to this recommendation (portal /claims). */
function buildClaimTips(input: RecommendInput, best: RouteOption, ranked: RouteOption[]): string[] {
  const tips: string[] = [];
  const has = (id: string) => ranked.some((o) => o.cardId === id) || best.cardId === id;

  if (has("hsbc_live_plus") && !claimed(input, "hsbc_welcome_1k") && !input.hsbcWelcomeClaimed) {
    const days = daysSince(input.hsbcLivePlusIssueDate, input.today);
    if (days >= 0 && days <= 30) {
      tips.push("Live+ welcome still open: ₹25k/30d + HSBC app login → ₹1,000 (mark on Benefit claims when credited).");
    }
  }
  if (has("hsbc_live_plus") && !claimed(input, "hsbc_activate_750")) {
    tips.push("Confirm Live+ ₹750 activate voucher (≥₹300 txn) — claim via SMS/email if not marked on Benefit claims.");
  }
  if (has("hsbc_live_plus") && !claimed(input, "hsbc_vkyc_250")) {
    tips.push("If you applied Live+ online with VKYC, confirm ₹250 Amazon e-gift (Benefit claims).");
  }
  if (has("hsbc_live_plus") && !claimed(input, "hsbc_times_prime")) {
    tips.push("Activate Times Prime / Live+ Reserve when dining — see Benefit claims + Network perks.");
  }
  if (has("bob_eterna") && !claimed(input, "bob_fitpass")) {
    tips.push("BOB FITPASS Pro: activate within ~60 days of issuance if still open (Benefit claims).");
  }
  // Surfaced regardless of which card wins this spend: the quarter gate is a deadline, so
  // knowing the gap matters even when BOB isn't the right card for the purchase in hand.
  {
    const spent = input.bobQuarterSpend ?? 0;
    const gate = bobLoungeGateFor(nextQuarterStart(parseToday(input)));
    const left = gate - spent;
    if (left > 0 && spent > 0) {
      tips.push(
        `BOB lounge gate: ${inr(left)} more on BOB Eterna before ${quarterLabel(parseToday(input))} ends keeps unlimited domestic lounge for ${nextQuarterLabel(parseToday(input))} (${inr(spent)} / ${inr(gate)} done). Tax, rent and insurance earn no points but still count toward the gate.`
      );
    }
  }
  if (has("amex_plat_travel")) {
    const pt = input.ptccEligibleSpend ?? 0;
    if (pt < AMEX_PT_4L_THRESHOLD) {
      const today = parseToday(input);
      const deadline = new Date(`${AMEX_PT_4L_DEADLINE}T23:59:59`);
      if (today.getTime() <= deadline.getTime()) {
        const left = AMEX_PT_4L_THRESHOLD - pt;
        tips.push(
          `Amex PT ₹4L deadline: ${inr(left)} left before ${AMEX_PT_4L_DEADLINE} milestone nerf — route big swipes here first (SBI Cleartrip can wait).`
        );
      }
    }
  }
  if (has("amex_plat_travel") && !claimed(input, "amex_pt_priority_pass")) {
    tips.push("Amex PT: enroll Priority Pass once if not done — intl visits are usually paid (Benefit claims).");
  }
  if (has("amex_mrcc") && input.mrcc20kEnrolled !== true && !claimed(input, "amex_mrcc_20k_enroll")) {
    tips.push("Confirm Amex MRCC ₹20k/mo bonus is still enrolled in the Amex app (tick Benefit claims when verified).");
  }
  if (has("scapia")) {
    const spent = input.scapiaMonthlySpend ?? 0;
    if (spent < SCAPIA_LOUNGE_MONTH_INR) {
      tips.push(
        `Scapia lounge / airport privileges: ${inr(spent)} / ${inr(SCAPIA_LOUNGE_MONTH_INR)} this billing cycle (25→24; unlocks on next statement).`
      );
    } else {
      tips.push(
        "Scapia ₹20k billing-cycle gate hit — privileges activate on next statement; pick lounge OR airport dining/shop/spa in the Scapia app."
      );
    }
  }
  if ((input.idfcYtdSpend ?? 0) >= 200000 && !claimed(input, "idfc_bluchip_2l")) {
    tips.push("IDFC ₹2L BluChip milestone voucher — redeem in IndiGo wallet before expiry (Benefit claims).");
  }
  if ((input.idfcYtdSpend ?? 0) >= 500000 && !claimed(input, "idfc_bluchip_5l")) {
    tips.push("IDFC ₹5L BluChip milestone voucher — redeem before expiry (Benefit claims).");
  }
  if (!claimed(input, "hdfc_gyftr_spent") && (claimed(input, "hdfc_gyftr_received") || (input.gyftrBalance ?? 0) > 0)) {
    tips.push(`GyFTR ~${inr(input.gyftrBalance && input.gyftrBalance > 0 ? input.gyftrBalance : 750)} still to spend — redeem before expiry (Debit & Benefit claims).`);
  }
  if (has("yes_kiwi")) {
    const k = input.kiwiNeonCycleSpend ?? 0;
    if (k < 50000 && !claimed(input, "kiwi_lounge_50k")) {
      tips.push(`Kiwi Neon: ${inr(k)} toward ₹50k lounge unlock this cycle.`);
    }
  }

  // Checkout layers the engine can't auto-price — nudge manual compare.
  const merchCat = `${input.merchant} ${input.category}`.toLowerCase();
  if (/amazon|flipkart|myntra|ajio|reliance|croma|vijay|electronics|flight|hotel/.test(merchCat)) {
    tips.push("Also check bank Instant Discount / EMI offers at checkout (and GoPaisa vs Cashkaro if the brand is listed) — not auto-scored.");
  }
  if (/dining|restaurant|offline|pos|swiggy|zomato/.test(merchCat) && input.channel !== "online") {
    tips.push("Offline: magicpin / Club Corra receipt cashback can stack after card pay — confirm live % before assuming.");
  }

  // Dedupe / cap
  return tips.slice(0, 6);
}

/** Days remaining in the current calendar month (Amex Gold/MRCC milestones reset on the 1st). */
function daysLeftInMonth(iso?: string): number {
  const d = iso ? new Date(iso) : new Date();
  if (!Number.isFinite(d.getTime())) return 30;
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return lastDay - d.getDate();
}

/**
 * Whether a spend threshold is still reachable this period at the current pace.
 * Too early in the period to judge a pace (first week) counts as reachable.
 */
function onPace(progress: number, amt: number, threshold: number, periodStart: Date, periodEnd: Date, today: Date): { reachable: boolean; projected: number } {
  if (progress + amt >= threshold) return { reachable: true, projected: progress + amt };
  const day = 86400_000;
  const elapsed = Math.max(1, Math.floor((today.getTime() - periodStart.getTime()) / day) + 1);
  const left = Math.max(0, Math.ceil((periodEnd.getTime() - today.getTime()) / day));
  const projected = progress + amt + (progress / elapsed) * left;
  return { reachable: elapsed <= 7 || projected >= threshold, projected };
}

/**
 * The share of a threshold bonus this spend earns: the bonus is spread evenly over the
 * spend still needed to reach the threshold (so every rupee you must route there carries
 * the same value), and is zero when the current pace won't get there this period.
 * Every spend-threshold milestone uses this, so cards compete on the same footing.
 */
function thresholdShare(
  progress: number,
  amt: number,
  threshold: number,
  bonusInr: number,
  periodStart: Date,
  periodEnd: Date,
  today: Date
): { inr: number; completes: boolean; reachable: boolean; projected: number } {
  if (progress >= threshold || amt <= 0) return { inr: 0, completes: false, reachable: true, projected: progress };
  const gap = threshold - progress;
  const pace = onPace(progress, amt, threshold, periodStart, periodEnd, today);
  const completes = amt >= gap;
  const inr = pace.reachable ? bonusInr * (Math.min(amt, gap) / gap) : 0;
  return { inr, completes, reachable: pace.reachable, projected: pace.projected };
}

function monthBounds(today: Date): [Date, Date] {
  return [
    new Date(today.getFullYear(), today.getMonth(), 1),
    new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59),
  ];
}

/**
 * Marginal value (in ₹) of pushing this spend toward an unfinished milestone.
 * Returns an extra reward amount attributable to THIS transaction.
 */
function bobWelcomeBonus(input: RecommendInput, amt: number): { inr: number; completes: boolean; left: number; note: string } | null {
  if (input.bobWelcomeUnlocked || claimed(input, "bob_welcome_50k")) return null;
  const within60 = daysSince(input.bobEternaIssueDate, input.today) <= 60;
  if (!within60) return null;
  const ytd = input.bobYtdSpend ?? 0;
  const target = 50000;
  if (ytd >= target) return null;
  const remaining = target - ytd;
  const fillsGap = Math.min(amt, remaining);
  const daysLeft = 60 - daysSince(input.bobEternaIssueDate, input.today);
  const today = parseToday(input);
  const issue = new Date(`${input.bobEternaIssueDate}T12:00:00`);
  const share = thresholdShare(ytd, amt, target, 2500, issue, new Date(issue.getTime() + 60 * 86400_000), today);
  return {
    inr: share.inr,
    completes: share.completes,
    left: remaining,
    note: share.completes
      ? `Completes ₹50K BOB welcome → unlocks full ₹2,500 (10k RP); ~${daysLeft}d left in window`
      : share.reachable
        ? `Fills ${inr(fillsGap)} of the ₹50K BOB welcome (${inr(remaining)} left, ~${daysLeft}d remaining) → +${inr(share.inr)} share`
        : `₹50K BOB welcome off pace (${inr(remaining)} left, ~${daysLeft}d remaining) — not counted`,
  };
}

/** Amex Gold 6×₹1K calendar-month milestone marginal value (feasibility-gated by days left). */
function goldMilestoneBonus(input: RecommendInput, amt: number): { inr: number; note: string } | null {
  if (amt < 1000) return null; // only ≥₹1K txns count
  const done = input.goldThisMonthTxnsAt1k ?? input.goldMonthlyTxnsDone ?? 0;
  if (done >= 6) return null; // already hit this calendar month
  const remainingTxns = 6 - done;
  const daysLeft = daysLeftInMonth(input.today);
  // If you can't realistically fit the remaining ≥₹1K txns before the month resets,
  // the milestone won't complete — so this txn carries ~no milestone value.
  if (remainingTxns > daysLeft + 1) {
    return {
      inr: 0,
      note: `Milestone unreachable: ${remainingTxns} more ₹1K+ txns needed but only ${daysLeft} day(s) left this calendar month — no milestone value. Use a ShopWise/other route instead.`,
    };
  }
  const completing = done === 5;
  // Completing the 6th unlocks 1,000 MR ≈ ₹580 @ ₹0.58; earlier txns pro-rata.
  const perTxn = completing ? 580 : 580 / remainingTxns;
  return {
    inr: perTxn,
    note:
      (completing
        ? `Completes the 6-txn Amex Gold milestone → +₹580 (1,000 MR). ${daysLeft}d left.`
        : `Counts as txn ${done + 1}/6 of Amex Gold milestone (${daysLeft}d left) → +${inr(perTxn)} marginal`) +
      amexPostingRisk(daysLeft),
  };
}

/** Amex MRCC milestone marginal value (4×₹1.5K + ₹20K calendar month). */
function mrccMilestoneBonus(input: RecommendInput, amt: number): { inr: number; note: string; label: string } | null {
  const txnsDone = input.mrccThisCycleTxnsAt1500 ?? input.mrccMonthlyTxnsDone ?? 0;
  const amtDone = input.mrccThisCycleAmount ?? input.mrccMonthlyAmount ?? 0;
  const daysLeft = daysLeftInMonth(input.today);
  let bonus = 0;
  const notes: string[] = [];
  const txnOpen = amt >= 1500 && txnsDone < 4;
  // ₹20k amount bonus needs enrollment — false = not enrolled; undefined/true = count it.
  const enrolledOk = input.mrcc20kEnrolled !== false;
  const amtOpen = enrolledOk && amtDone < 20000;

  if (txnOpen) {
    const remaining = 4 - txnsDone;
    if (remaining > daysLeft + 1) {
      notes.push(`4-txn part unreachable (${remaining} more ≥₹1.5K needed, ${daysLeft}d left)`);
    } else {
      bonus += remaining === 1 ? 580 : 580 / remaining;
      notes.push(remaining === 1 ? `completes 4-txn part (+₹580)` : `txn ${txnsDone + 1}/4 (≥₹1.5K)`);
    }
  }
  if (amtOpen) {
    const today = parseToday(input);
    const [ms, me] = monthBounds(today);
    const share = thresholdShare(amtDone, amt, 20000, 580, ms, me, today);
    bonus += share.inr;
    notes.push(
      share.completes
        ? "completes ₹20K amount part"
        : share.reachable
          ? `${inr(amtDone + amt)} / ₹20K amount part`
          : `₹20K amount part off pace (≈${inr(share.projected)} by month-end at this rate) — not counted`
    );
  } else if (input.mrcc20kEnrolled === false && amtDone < 20000) {
    notes.push("₹20K amount bonus skipped — mark enrollment on Benefit claims if still active");
  } else if (txnOpen) {
    notes.push("₹20K amount already hit — a big prior spend only counted as 1 txn");
  }
  if (bonus <= 0) return null;

  let label = "Amex MRCC (fills monthly milestone)";
  if (!amtOpen && txnOpen) {
    label = `Amex MRCC (still need ${4 - txnsDone} more ≥₹1.5k txns)`;
  } else if (amtOpen && !txnOpen) {
    label = txnsDone >= 4
      ? "Amex MRCC (still need ₹20k amount — 4-txn done)"
      : "Amex MRCC (under ₹1.5k — builds the ₹20k amount only)";
  } else if (txnOpen && txnsDone === 3) {
    label = "Amex MRCC (completes 4-txn monthly)";
  }

  return {
    inr: bonus,
    note: `MRCC: ${notes.join("; ")} → +${inr(bonus)} marginal${amexPostingRisk(daysLeft)}`,
    label,
  };
}

/** Amex monthly bonuses go by posting date; swipes in the last few days can post next month. */
function amexPostingRisk(daysLeft: number): string {
  return daysLeft <= 3 ? " — month-end: confirm it posts this month (online/POS usually 1–3 days)" : "";
}

function ckRange(merchant: string, category: string): { mid: number; min: number; max: number; zone: string; flatInr?: number } | null {
  const m = findCashkaro(merchant, category);
  if (!m) return null;
  if (m.flatInr != null && m.flatInr > 0) {
    return { mid: 0, min: 0, max: 0, zone: m.zone, flatInr: m.flatInr };
  }
  return { mid: (m.minRate + m.maxRate) / 2, min: m.minRate, max: m.maxRate, zone: m.zone };
}

/** Cashkaro ₹ for a named OTA (supports flat ₹ rates like Agoda 7% or MMT ₹140). */
function ckInrForStore(
  store: string,
  category: string,
  amt: number,
  overridePct?: number
): { inr: number; note: string; zone: string } | null {
  if (overridePct != null && overridePct > 0) {
    return { inr: amt * (overridePct / 100), note: `Cashkaro live ${overridePct}% (you entered)`, zone: "reliable" };
  }
  const r = ckRange(store, category);
  if (!r || r.zone === "na") return null;
  if (r.flatInr != null && r.flatInr > 0) {
    return { inr: r.flatInr, note: `Cashkaro flat ${inr(r.flatInr)} on ${store}`, zone: r.zone };
  }
  if (r.mid <= 0) return null;
  // Fixed published rates (Agoda flat 7%, etc.) must match Visa portal apples-to-apples —
  // do not apply the variable-rate tracking haircut. Try-zone still haircuts.
  const fixedPct = r.min === r.max && r.mid > 0;
  const haircut = r.zone === "try" ? 0.7 : fixedPct ? 1.0 : 0.85;
  return {
    inr: amt * (r.mid / 100) * haircut,
    note: `Cashkaro ~${r.mid}% on ${store}${r.zone === "try" ? " (tracking try-zone)" : fixedPct ? " (flat published rate)" : ""}`,
    zone: r.zone,
  };
}

type TravelKind = "hotel" | "flight" | "bus" | "train";

function travelKindOf(cat: string, merchant: string): TravelKind | null {
  const t = `${cat} ${merchant}`.toLowerCase();
  // Hotel restaurant / buffet meal is dining — not an OTA hotel booking.
  if (/dining|restaurant|buffet|\bfood\b|\blunch\b|\bdinner\b|\bbreakfast\b|\bmeal\b|\bcafe\b/.test(t) && !/hotel booking|hotel direct|agoda|booking\.com|makemytrip hotels|cleartrip hotels|amazon travel hotel/.test(t)) {
    return null;
  }
  // Front-desk / offline checkout is POS lodging — not Agoda/MMT online booking stacks.
  if (/hotel checkout|checkout \(offline\)|front\s*desk|room\s*bill|folio/.test(t)) {
    return null;
  }
  if (/amazon travel hotel|cleartrip hotels|agoda|booking\.com|makemytrip hotels|hotel direct|hotel booking|\bhotel\b|ihg|intercontinental|holiday\s*inn|six\s*senses|\bitc\b/.test(t) && !/flight/.test(t)) {
    return "hotel";
  }
  if (/indigo|cleartrip flights|makemytrip flights|flight booking|amazon travel flight|airline|\bflight\b|air india|spicejet|akasa|vistara/.test(t)) {
    return "flight";
  }
  if (/bus booking|amazon travel bus|\bbus\b|redbus|abhibus/.test(t)) return "bus";
  if (/train booking|amazon travel train|irctc|\btrain\b/.test(t) && !/metro/.test(t)) return "train";
  if (/travel booking|amazon travel/.test(t)) return null; // needs clarification
  return null;
}

/**
 * Amazon Pay ICICI earn on Amazon.in travel (per Amazon help / Oct 2025 partner refresh):
 * flights & hotels → 5% Prime / 3% non-Prime; bus & train → treat as digitally-fulfilled-style ~2%.
 * Enter any first-booking / checkout promo via amazonOrderCashbackInr.
 */
function amazonTravelCardPct(kind: TravelKind, prime: boolean): number {
  if (kind === "flight" || kind === "hotel") return prime ? 5 : 3;
  return 2; // bus / train on Amazon
}

type AddFn = (o: Partial<RouteOption> & { cardId: string; label: string; effectivePct: number }) => void;

/** Prefer BOB for travel MCC earn; Live+ hotel/flight is only 1.5% (0% abroad). */
function infinitePayCard(input: RecommendInput, travelMcc: boolean, amt: number): {
  cardId: "bob_eterna" | "hsbc_live_plus";
  earnPct: number;
  earnNote: string;
} {
  const bobHeadroom = Math.max(0, BOB_5X_CAP_SPEND_INR - (input.bobCycleSpend5x ?? 0));
  const bob5xOk = travelMcc && bobHeadroom >= 1000;
  if (bob5xOk) {
    const pct = +bob5xPct(input, amt).toFixed(2);
    return { cardId: "bob_eterna", earnPct: pct, earnNote: `BOB 5× travel MCC (${pct}%) — redeem RP later @ ₹0.25` };
  }
  if (travelMcc) {
    return { cardId: "bob_eterna", earnPct: 0.75, earnNote: "BOB base 0.75% (5× headroom low) — still Infinite for Visa portal" };
  }
  return { cardId: "hsbc_live_plus", earnPct: 1.5, earnNote: "Live+ 1.5% base (Visa Infinite portal)" };
}

/**
 * Visa Infinite portal discounts from HSBC Live+ Know-more offers.
 * Fare/checkout discounts (not Live+ 10% cashback) — open Visa offer → Redeem Now.
 */
function addVisaInfiniteBenefitRoutes(
  kind: TravelKind | "dining" | "shopping" | "car" | "spa" | "sports",
  input: RecommendInput,
  amt: number,
  add: AddFn,
  merchCat: string
): void {
  const t = merchCat.toLowerCase();
  const payTravel = infinitePayCard(input, kind === "hotel" || kind === "flight" || kind === "car", amt);

  if (kind === "hotel" || kind === "flight") {
    const offer = visaInfiniteOffer("inf-agoda");
    const discPct = 7;
    const discInr = amt * (discPct / 100);
    const earnInr = amt * (payTravel.earnPct / 100);
    add({
      cardId: payTravel.cardId,
      label: `Visa Infinite → Agoda ${kind} (~${discPct}% portal) + ${payTravel.cardId === "bob_eterna" ? "BOB" : "Live+"}`,
      effectivePct: ((discInr + earnInr) / amt) * 100,
      baseRewardInr: earnInr,
      bonusRewardInr: discInr,
      worstCasePct: payTravel.earnPct,
      bestCasePct: discPct + payTravel.earnPct,
      pros: [
        `Visa Infinite Agoda portal discount up to ~${discPct}% (${kind === "hotel" ? "hotels" : "flights / activities via portal"})`,
        payTravel.earnNote,
        "Same Infinite plastic: Live+ or BOB Eterna",
      ],
      cons: [
        "Must open Visa Agoda offer → Redeem Now (not plain Agoda app)",
        kind === "hotel"
          ? "Usually does NOT stack with Cashkaro Agoda — pick portal OR Cashkaro, not both"
          : "Cashkaro Agoda flat 7% is hotels only — it does not apply to flights",
        kind === "hotel"
          ? "Compare all-in fare vs Cashkaro Agoda 7% + BOB / Amazon 5%"
          : "Compare all-in vs Amazon 5% / Cleartrip / airline direct — not Cashkaro Agoda",
      ],
      rationale:
        kind === "hotel"
          ? `Visa Infinite × Agoda portal (~${discPct}% off) + card earn. Alternative to Cashkaro→Agoda when the Visa rate wins or Cashkaro tracking fails.`
          : `Visa Infinite × Agoda portal (~${discPct}% off) for flights/activities + card earn. Cashkaro Agoda 7% is hotels-only — do not stack or compare against it for flights.`,
      steps: [
        offer?.link ? `Open ${offer.link}` : "Open Network perks → Agoda Visa offer",
        "Tap Redeem Now → continue on Agoda",
        `Book ${kind}`,
        `Pay with ${payTravel.cardId === "bob_eterna" ? "BOB Eterna" : "HSBC Live+"} (Infinite)`,
      ],
    });
  }

  if (kind === "hotel") {
    const isIhg = /ihg|intercontinental|holiday\s*inn|six\s*senses|crowne\s*plaza|kimpton|voco/.test(t);
    const isItc = /\bitc\b/.test(t);
    {
      const offer = visaInfiniteOffer("inf-ihg");
      const discPct = 20;
      const discInr = amt * (discPct / 100);
      const earnInr = amt * (payTravel.earnPct / 100);
      add({
        cardId: payTravel.cardId,
        label: `Visa Infinite → IHG hotels (~${discPct}% flexible rates) + ${payTravel.cardId === "bob_eterna" ? "BOB" : "Live+"}`,
        effectivePct: ((discInr + earnInr) / amt) * 100,
        baseRewardInr: earnInr,
        bonusRewardInr: discInr,
        worstCasePct: payTravel.earnPct,
        bestCasePct: discPct + payTravel.earnPct,
        feasible: isIhg || !/(agoda|makemytrip|cleartrip|booking|amazon|marriott|hyatt|hilton|taj|oberai)/.test(t),
        feasibilityNote: isIhg
          ? undefined
          : "Only if the stay is at a participating IHG property (InterContinental / Holiday Inn / Six Senses / etc.)",
        pros: [
          "Visa Infinite IHG portal — ~20% on flexible rates at participating hotels",
          payTravel.earnNote,
        ],
        cons: [
          "Must book via Visa IHG offer → Redeem Now",
          "Flexible-rate base can still beat prepaid OTAs — compare all-in",
        ],
        rationale: "IHG via Visa Infinite portal is often the best route for InterContinental / Holiday Inn / Six Senses when the property participates.",
        steps: [
          offer?.link ? `Open ${offer.link}` : "Network perks → IHG",
          "Redeem Now → book on IHG",
          `Pay with ${payTravel.cardId === "bob_eterna" ? "BOB Eterna" : "HSBC Live+"}`,
        ],
      });
    }
    {
      const offer = visaInfiniteOffer("inf-itc");
      const discPct = 25;
      const discInr = amt * (discPct / 100);
      const earnInr = amt * (payTravel.earnPct / 100);
      add({
        cardId: payTravel.cardId,
        label: `Visa Infinite → ITC Hotels (3rd night free / 50% off 2nd) + ${payTravel.cardId === "bob_eterna" ? "BOB" : "Live+"}`,
        effectivePct: ((discInr + earnInr) / amt) * 100,
        baseRewardInr: earnInr,
        bonusRewardInr: discInr,
        worstCasePct: payTravel.earnPct,
        bestCasePct: 33 + payTravel.earnPct,
        feasible: isItc || !/(agoda|makemytrip|cleartrip|booking|amazon|marriott|hyatt|hilton|taj|ihg|holiday)/.test(t),
        feasibilityNote: isItc ? undefined : "Only for participating ITC Hotels stays — book via Visa ITC offer",
        pros: [
          "Complimentary 3rd night (2 paid) or 50% off 2nd night — modelled ~25% of stay value",
          payTravel.earnNote,
          "Redeem online on Visa ITC offer page",
        ],
        cons: [
          "Must open Visa ITC offer → Redeem Now (online)",
          "Participating hotels / stay length T&Cs apply — verify before booking",
        ],
        rationale: "ITC via Visa Infinite portal often beats OTA % when the free-night / 2nd-night deal applies.",
        steps: [
          offer?.link ? `Open ${offer.link}` : "Network perks → ITC Hotels",
          "Redeem Now → complete ITC booking online",
          `Pay with ${payTravel.cardId === "bob_eterna" ? "BOB Eterna" : "HSBC Live+"}`,
        ],
      });
    }
  }

  if (kind === "car" || /avis|\bcar\s*rental\b/.test(t)) {
    const offer = visaInfiniteOffer("inf-avis");
    const discPct = 35;
    const discInr = amt * (discPct / 100);
    const earnInr = amt * (payTravel.earnPct / 100);
    add({
      cardId: payTravel.cardId,
      label: `Visa Infinite → Avis (up to ${discPct}% + President’s Club)`,
      effectivePct: ((discInr + earnInr) / amt) * 100,
      baseRewardInr: earnInr,
      bonusRewardInr: discInr,
      worstCasePct: payTravel.earnPct,
      bestCasePct: discPct + payTravel.earnPct,
      pros: ["Up to 35% off standard Avis rates", "Complimentary Avis President’s Club", payTravel.earnNote],
      cons: ["Must book via Visa Avis offer → Redeem Now", "Confirm discount % on the live offer"],
      rationale: "Avis is a Visa Infinite portal play — large % off dwarfs card earn.",
      steps: [
        offer?.link ? `Open ${offer.link}` : "Network perks → Avis",
        "Redeem Now → book Avis",
        `Pay with ${payTravel.cardId === "bob_eterna" ? "BOB Eterna" : "HSBC Live+"}`,
      ],
    });
  }

  if (kind === "dining") {
    // Only for explicit premium / listed dining — not every offline restaurant swipe.
    const premiumDining =
      /dine\s*with\s*visa|live\+?\s*reserve|times\s*prime|infinite\s*dining|dinewithtimesprime|visa\s*infinite\s*dining|premium\s*dining\s*(list|portal|program)/i.test(
        t
      );
    if (!premiumDining) return;

    const reserve = visaInfiniteOffer("inf-liveplus-reserve");
    add({
      cardId: "hsbc_live_plus",
      label: "Live+ Reserve (DineWithTimesPrime) + Live+ 10% dining",
      effectivePct: livePlusCashOnTxn(amt, input, true).pct,
      pros: [
        "Curated fine dining from 1 Aug 2026 (chef menus + comps)",
        "Still earns Live+ 10% dining toward ₹1,200/mo cap",
      ],
      cons: ["Live+ only — not BOB", "Restaurant list / comps are T&C bound"],
      rationale: "For premium dining, book via Live+ Reserve then pay Live+ for 10% cashback.",
      steps: [
        reserve?.link ? `Open ${reserve.link}` : "Open dinewithtimesprime.com/hsbcliveplus",
        "Book participating restaurant",
        "Pay with HSBC Live+",
      ],
    });
    const dine = visaInfiniteOffer("inf-dine-visa");
    add({
      cardId: "hsbc_live_plus",
      label: "Visa Infinite Premium Dining (Dine with Visa) + Live+ 10%",
      effectivePct: livePlusCashOnTxn(amt, input, true).pct,
      pros: ["Visa exclusive dining program", "Live+ 10% dining cashback"],
      cons: ["Must use Visa dining offer flow", "Shared ₹1,200/mo 10% cap", "Only if this restaurant is on the exclusive list"],
      rationale: "Dine with Visa portal + Live+ 10% when the restaurant is on the exclusive list — not for a normal POS meal.",
      steps: [
        dine?.link ? `Open ${dine.link}` : "Network perks → Dine with Visa",
        "Redeem / book",
        "Pay with HSBC Live+",
      ],
    });
  }

  if (kind === "shopping" || /sephora|ajio/.test(t)) {
    // Only attach Sephora portal when the merchant is actually Sephora —
    // kind==="shopping" alone used to inject an infeasible Sephora row that
    // stole the Live+ cardId slot from Ajio / other shopping (bestByCard).
    if (/sephora/.test(t)) {
      const offer = visaInfiniteOffer("inf-sephora");
      const discPct = 10;
      const discInr = amt * (discPct / 100);
      const liveCash = livePlusCashOnTxn(amt, input, true).inr;
      add({
        cardId: "hsbc_live_plus",
        label: "Visa Infinite → Sephora (10% portal) + Live+ shopping",
        effectivePct: ((discInr + liveCash) / amt) * 100,
        baseRewardInr: liveCash,
        bonusRewardInr: discInr,
        feasible: true,
        pros: ["Visa Infinite Sephora 10% portal discount", "Live+ shopping 10% (shared monthly cap)"],
        cons: ["Open Visa Sephora offer → Redeem Now", "Don't double-count if portal price already includes the 10%"],
        rationale: "Sephora: Visa portal 10% off + Live+ shopping earn when eligible.",
        steps: [
          offer?.link ? `Open ${offer.link}` : "Network perks → Sephora",
          "Redeem Now → shop Sephora",
          "Pay with HSBC Live+",
        ],
      });
    }
    if (/ajio/.test(t)) {
      const offer = visaInfiniteOffer("inf-ajio-luxe");
      const discInr = Math.min(amt * 0.08, 4500);
      const need = amt >= 10000;
      const liveCash = livePlusCashOnTxn(amt, input, true).inr;
      add({
        cardId: "hsbc_live_plus",
        label: need
          ? "Visa Infinite → Ajio Luxe (8% up to ₹4,500) + Live+ shopping"
          : "HSBC Live+ 10% shopping on Ajio (Visa Luxe needs ≥₹10k)",
        effectivePct: need ? ((discInr + liveCash) / amt) * 100 : (liveCash / amt) * 100,
        baseRewardInr: liveCash,
        bonusRewardInr: need ? discInr : 0,
        feasible: true,
        feasibilityNote: need
          ? undefined
          : "Visa Ajio Luxe portal discount needs ≥₹10k — below that, Live+ shopping 10% still applies",
        pros: need
          ? ["Instant discount up to ₹4,500 at ₹10k+", "Live+ shopping 10% (shared monthly cap)"]
          : ["Live+ shopping 10% on Ajio without needing Visa Luxe gate", "Still open Visa Luxe if basket hits ₹10k"],
        cons: ["Confirm Live+ shopping MCC / accel headroom", "Ajio Luxe Visa offer only when ≥₹10k"],
        rationale: need
          ? "Ajio Luxe Visa portal + Live+ shopping earn when basket ≥₹10k."
          : "Under ₹10k, skip Visa Luxe and use Live+ shopping 10% (plus Cashkaro if available).",
        steps: need
          ? [
              offer?.link ? `Open ${offer.link}` : "Network perks → Ajio Luxe",
              "Redeem Now → shop Ajio Luxe ≥₹10k",
              "Pay with HSBC Live+",
            ]
          : ["Open Ajio", `Pay ${inr(amt)} with HSBC Live+ for ~10% shopping cashback`],
      });
    }
  }

  if (kind === "spa" || /tattva/.test(t)) {
    const offer = visaInfiniteOffer("inf-tattva");
    const discPct = 20;
    add({
      cardId: "hsbc_live_plus",
      label: `Visa Infinite → Tattva Spa (${discPct}% off select massages)`,
      effectivePct: discPct + 1.5,
      baseRewardInr: amt * 0.015,
      bonusRewardInr: amt * (discPct / 100),
      pros: ["Flat 20% off deep tissue / Abhyanga / Swedish"],
      cons: ["Visa Tattva offer → Redeem Now"],
      rationale: "Tattva Spa is a Visa Infinite portal discount.",
      steps: [
        offer?.link ? `Open ${offer.link}` : "Network perks → Tattva Spa",
        "Redeem / book",
        "Pay with HSBC Live+ or BOB Eterna",
      ],
    });
  }

  if (kind === "sports" || /district\s*play|pickleball|padel/.test(t)) {
    const offer = visaInfiniteOffer("inf-district-play");
    const discInr = Math.min(amt * 0.5, 300);
    add({
      cardId: "hsbc_live_plus",
      label: "Visa Infinite → District Play (up to 50% / ₹300, first 3 bookings)",
      effectivePct: (discInr / amt) * 100,
      bonusRewardInr: discInr,
      pros: ["Up to 50% off (max ₹300) on first 3 pickleball/padel/football/tennis bookings"],
      cons: ["First 3 bookings only", "Visa District offer → Redeem Now"],
      rationale: "District Play sports discount via Visa Infinite.",
      steps: [
        offer?.link ? `Open ${offer.link}` : "Network perks → District Play",
        "Redeem Now → book in District Play",
        "Pay with HSBC Live+",
      ],
    });
  }
}


/** Exhaust OTA + Amazon + Scapia routes for hotel / flight / bus / train. */
function addExhaustiveTravelRoutes(
  kind: TravelKind,
  input: RecommendInput,
  amt: number,
  add: AddFn,
  ckOverride?: number
): void {
  const prime = input.primeMember !== false;
  const apPct = amazonTravelCardPct(kind, prime);
  const extra = input.amazonOrderCashbackInr && input.amazonOrderCashbackInr > 0 ? input.amazonOrderCashbackInr : 0;
  const bobHeadroom = Math.max(0, BOB_5X_CAP_SPEND_INR - (input.bobCycleSpend5x ?? 0));
  const bob5xOk = bobHeadroom >= Math.min(amt, 1000);

  // --- Amazon.in travel + Amazon Pay ICICI ---
  {
    const cardInr = amt * (apPct / 100);
    const total = cardInr + extra;
    add({
      cardId: "amazon_pay_icici",
      label: extra > 0
        ? `Amazon.in ${kind} → Amazon Pay ICICI (${apPct}% + ${inr(extra)} checkout offer)`
        : `Amazon.in ${kind} → Amazon Pay ICICI (${apPct}%${prime && (kind === "flight" || kind === "hotel") ? " Prime" : ""})`,
      effectivePct: (total / amt) * 100,
      baseRewardInr: cardInr,
      bonusRewardInr: extra,
      worstCasePct: apPct,
      bestCasePct: (total / amt) * 100,
      pros: [
        kind === "flight" || kind === "hotel"
          ? `${apPct}% uncapped on Amazon.in flights & hotels (${prime ? "Prime" : "non-Prime"})`
          : `${apPct}% on Amazon bus/train-style bookings (digitally fulfilled / bills tier)`,
        extra > 0 ? `+ ${inr(extra)} Amazon checkout / first-booking offer you entered` : "Add any Amazon first-booking / wallet cashback ₹ in the widget if shown",
        "Liquid as Amazon Pay balance",
      ],
      cons: [
        "Compare Amazon's fare vs Agoda/MMT/Cleartrip before locking — fare can wipe the % win",
        kind === "bus" || kind === "train" ? "Confirm category posts as expected (2%); exclusions can apply" : "",
      ].filter(Boolean),
      rationale: `Always price-check Amazon vs OTAs. Card earn: ${apPct}% via Amazon Pay ICICI on Amazon.in ${kind}${extra > 0 ? ` plus ${inr(extra)} order offer` : ""}.`,
      steps: [
        `Open Amazon.in → Travel → ${kind}`,
        "Compare total payable vs Agoda / MMT / Cleartrip / airline site",
        `Pay with Amazon Pay ICICI card (${apPct}%) — not AP balance`,
        extra > 0 ? `Expect ~${inr(total)} total (card + checkout offer)` : `Expect ~${apPct}% (${inr(cardInr)})`,
      ],
    });
  }

  // --- Hotels: Agoda 7% Cashkaro + BOB 5× (MCC auto-accel — not a separate portal earn) ---
  if (kind === "hotel") {
    const agoda = ckInrForStore("Agoda", "Hotels", amt, ckOverride);
    if (agoda) {
      const bobInr = amt * (bob5xOk ? bob5xPct(input, amt) : 0.75) / 100;
      const bobPct = bob5xOk ? +bob5xPct(input, amt).toFixed(2) : 0.75;
      add({
        cardId: "bob_eterna",
        label: `Cashkaro → Agoda + BOB ${bobPct}% travel 5× (MCC auto)`,
        effectivePct: ((agoda.inr + bobInr) / amt) * 100,
        baseRewardInr: agoda.inr + bobInr,
        cashkaroSuggested: true,
        worstCasePct: bobPct,
        bestCasePct: ((agoda.inr + bobInr) / amt) * 100,
        pros: [
          agoda.note,
          `BOB 5× travel is automatic on travel MCC (15 RP/₹100 = 3.75%) — no special portal to open`,
          "Redeem RP later at portal.bobcard.co.in @ ₹0.25/RP statement credit",
          "Often beats Amazon 5% when Agoda fare is similar",
        ],
        cons: [
          !bob5xOk ? "BOB 5× cycle headroom low — base 0.75% only on card side" : "5× bonus capped at 5,000 RP/cycle (~₹33k accelerated spend)",
          "Taj / Amex voucher stays need IHCL direct — not Agoda",
        ],
        rationale: `Agoda via Cashkaro (often flat 7%) + BOB travel 5× MCC earn. BOBCARD portal/app is for redeeming points (statement credit / SmartDeal), not for earning the 5×.`,
        steps: ["Open Cashkaro → Agoda", "Book hotel", "Pay with BOB Eterna", "Redeem RP later: portal.bobcard.co.in → statement credit (min 1,000 RP)"],
      });
    }
    const booking = ckInrForStore("Booking.com", "Hotels", amt, ckOverride);
    if (booking) {
      const bobInr = amt * (bob5xOk ? bob5xPct(input, amt) : 0.75) / 100;
      add({
        cardId: "bob_eterna",
        label: `Cashkaro → Booking.com + BOB ${bob5xOk ? "5×" : "base"}`,
        effectivePct: ((booking.inr + bobInr) / amt) * 100,
        baseRewardInr: booking.inr + bobInr,
        cashkaroSuggested: true,
        pros: [booking.note, "BOB travel earn"],
        cons: ["Usually behind Agoda's flat 7% when both list the hotel"],
        rationale: "Booking.com Cashkaro stack — backup if Agoda inventory/price is worse.",
        steps: ["Cashkaro → Booking.com", "Pay with BOB Eterna"],
      });
    }
    const mmtH = ckInrForStore("MakeMyTrip", "Hotels", amt, ckOverride);
    if (mmtH) {
      const bobInr = amt * (bob5xOk ? bob5xPct(input, amt) : 0.75) / 100;
      add({
        cardId: "bob_eterna",
        label: `Cashkaro → MMT hotels (${mmtH.note}) + BOB`,
        effectivePct: ((mmtH.inr + bobInr) / amt) * 100,
        baseRewardInr: mmtH.inr + bobInr,
        cashkaroSuggested: true,
        pros: [mmtH.note, "Good when MMT has exclusive inventory"],
        cons: ["Flat Cashkaro ₹ is weak on large hotel bills vs Agoda 7%"],
        rationale: "MMT domestic hotels: flat Cashkaro ₹ + BOB. Prefer Agoda % on bigger stays.",
        steps: ["Cashkaro → MakeMyTrip Hotels", "Pay with BOB Eterna"],
      });
    }
    const ctH = ckInrForStore("Cleartrip", "Hotels", amt, ckOverride);
    if (ctH) {
      const bobInr = amt * (bob5xOk ? bob5xPct(input, amt) : 0.75) / 100;
      add({
        cardId: "bob_eterna",
        label: `Cashkaro → Cleartrip hotels + BOB 5×`,
        effectivePct: ((ctH.inr + bobInr) / amt) * 100,
        baseRewardInr: ctH.inr + bobInr,
        cashkaroSuggested: true,
        pros: [ctH.note, "BOB 5× travel"],
        cons: ["Flat CK ₹ — weak vs Agoda 7% on large bookings"],
        rationale: "Cleartrip hotels via Cashkaro + BOB.",
        steps: ["Cashkaro → Cleartrip", "Book hotel", "Pay with BOB Eterna"],
      });
    }
    // Scapia-app travel 4%
    add({
      cardId: "scapia",
      label: "Scapia app travel (20% coins = 4% value)",
      effectivePct: 4.0,
      worstCasePct: 2.0,
      bestCasePct: 4.0,
      pros: ["4% when booked inside Scapia app/store", "Coins redeemable only for Scapia travel"],
      cons: ["Need Scapia inventory; coins travel-locked", `Maintain ₹${(SCAPIA_LOUNGE_MONTH_INR / 1000)}k/mo for lounge / airport dining-spa if you care`],
      rationale: "If the hotel is on Scapia travel, 4% locked coins can beat Amazon 5% only when you will burn Scapia coins — otherwise Amazon/Agoda cash stacks win.",
      steps: ["Open Scapia → Travel", "Book hotel if listed", "Pay with Scapia"],
    });
    // Amex PT milestone / direct hotel
    {
      const mb = annualMilestoneBonus("amex_plat_travel", input, amt);
      const base = amt * 0.01;
      add({
        cardId: "amex_plat_travel",
        label: mb ? `Hotel direct / OTA → Amex PT (1% + milestone)` : "Hotel direct → Amex PT (1% / MR)",
        effectivePct: ((base + (mb?.inr ?? 0)) / amt) * 100,
        baseRewardInr: base,
        bonusRewardInr: mb?.inr ?? 0,
        pros: [
          "Needed for Taj / Amex voucher stays (book IHCL direct)",
          mb?.note ?? "Counts toward PT ₹4L / ₹7L",
        ],
        cons: ["Yield below Agoda 7% + BOB or Amazon 5% unless voucher / milestone matters"],
        rationale: "Use Amex PT when burning Taj vouchers (direct IHCL only) or pushing annual milestones — not for pure OTA yield.",
        steps: [
          "For Taj voucher: book on tajhotels.com (public rate), apply voucher, pay remainder Amex",
          "Else compare vs Amazon / Agoda stacks first",
        ],
      });
    }
  }

  // --- Flights: Cleartrip / MMT Cashkaro + BOB; airline direct ---
  if (kind === "flight") {
    const ctF = ckInrForStore("Cleartrip", "Flights", amt, ckOverride);
    if (ctF) {
      const bobInr = amt * (bob5xOk ? bob5xPct(input, amt) : 0.75) / 100;
      add({
        cardId: "bob_eterna",
        label: `Cashkaro → Cleartrip flights + BOB ${bob5xOk ? "5×" : "base"}`,
        effectivePct: ((ctF.inr + bobInr) / amt) * 100,
        baseRewardInr: ctF.inr + bobInr,
        cashkaroSuggested: true,
        pros: [ctF.note, "BOB 5× travel"],
        cons: ["Flight Cashkaro often flat ₹ — Amazon 5% usually wins on large fares if fare matches"],
        rationale: "Cleartrip + Cashkaro + BOB. Always fare-match vs Amazon and airline direct.",
        steps: ["Cashkaro → Cleartrip", "Book flight", "Pay with BOB Eterna"],
      });
    }
    const mmtF = ckInrForStore("MakeMyTrip", "Flights", amt, ckOverride);
    if (mmtF) {
      const bobInr = amt * (bob5xOk ? bob5xPct(input, amt) : 0.75) / 100;
      add({
        cardId: "bob_eterna",
        label: `Cashkaro → MMT flights + BOB`,
        effectivePct: ((mmtF.inr + bobInr) / amt) * 100,
        baseRewardInr: mmtF.inr + bobInr,
        cashkaroSuggested: true,
        pros: [mmtF.note],
        cons: ["Flat CK weak on expensive tickets vs Amazon 5%"],
        rationale: "MMT flights via Cashkaro — compare fare + Amazon 5%.",
        steps: ["Cashkaro → MakeMyTrip", "Pay with BOB Eterna"],
      });
    }
    if (sbiSimplyClickPartner("cleartrip", "flights")) {
      add({
        cardId: "sbi_simplyclick",
        label: "Cashkaro → Cleartrip → SBI SimplyCLICK 10× (~2.5%)",
        effectivePct: 2.5 + (ctF ? (ctF.inr / amt) * 100 : 0),
        cashkaroSuggested: !!ctF,
        pros: ["10× partner"],
        cons: ["Usually behind BOB 5× and Amazon 5%"],
        rationale: "SBI Cleartrip backup if BOB 5× is exhausted.",
        steps: ["Cashkaro → Cleartrip", "Pay with SBI SimplyCLICK"],
      });
    }
    add({
      cardId: "scapia",
      label: "Scapia app flights (20% coins = 4%)",
      effectivePct: 4.0,
      pros: ["4% travel-locked coins in Scapia app"],
      cons: ["Only if you will redeem Scapia coins on travel"],
      rationale: "Scapia-app flight when inventory exists and you burn coins.",
      steps: ["Scapia → Travel → Flights", "Pay with Scapia"],
    });
    {
      const voucher = Math.max(0, input.indigoBluChipVoucherInr ?? 0);
      const voucherApplied = Math.min(voucher, amt);
      const bluchipInr = amt * 0.099;
      add({
        cardId: "idfc_indigo",
        label:
          voucherApplied > 0
            ? `IndiGo direct → IDFC Indigo (BluChips + ${inr(voucherApplied)} voucher)`
            : "IndiGo direct → IDFC Indigo (up to 22 BluChips/₹100)",
        effectivePct: ((bluchipInr + voucherApplied) / amt) * 100,
        baseRewardInr: bluchipInr,
        bonusRewardInr: voucherApplied,
        bestCasePct: ((bluchipInr + voucherApplied) / amt) * 100,
        worstCasePct: 6 * 0.45,
        pros: [
          "Up to ~9.9% BluChip value on IndiGo app",
          voucherApplied > 0 ? `Voucher −${inr(voucherApplied)} off payable` : "Enter BluChip voucher ₹ if you will redeem one",
        ],
        cons: ["IndiGo inventory / fare must beat Amazon/OTA all-in after voucher"],
        rationale: "Airline direct with IDFC — strongest when BluChip voucher applies or IndiGo fare matches OTAs.",
        steps: [
          "Open IndiGo app/site",
          voucherApplied > 0 ? `Apply BluChip voucher (~${inr(voucherApplied)})` : "Apply BluChip voucher if available",
          "Pay with IDFC Indigo",
        ],
      });
    }
  }

  // --- Bus ---
  if (kind === "bus") {
    const rb = ckInrForStore("RedBus", "Bus", amt, ckOverride);
    if (rb) {
      const bobInr = amt * (bob5xOk ? bob5xPct(input, amt) : 0.75) / 100;
      add({
        cardId: "bob_eterna",
        label: `Cashkaro → RedBus + BOB`,
        effectivePct: ((rb.inr + bobInr) / amt) * 100,
        baseRewardInr: rb.inr + bobInr,
        cashkaroSuggested: true,
        pros: [rb.note],
        cons: ["Amazon bus at 2% may be simpler if fare is equal"],
        rationale: "RedBus via Cashkaro vs Amazon 2% — pick higher all-in.",
        steps: ["Cashkaro → RedBus (if listed)", "Or Amazon Travel → Bus", "Pay accordingly"],
      });
    }
    add({
      cardId: "scapia",
      label: "Scapia travel bus (4% if in-app)",
      effectivePct: 4.0,
      pros: ["4% when booked in Scapia"],
      cons: ["Coins travel-locked"],
      rationale: "Scapia bus if available in-app.",
      steps: ["Scapia → Travel → Bus"],
    });
  }
  // Visa Infinite portal discounts (Agoda/IHG/ITC/Avis) from Live+ Know-more links
  addVisaInfiniteBenefitRoutes(kind, input, amt, add, `${input.merchant || ""} ${input.category || ""}`);

}

function isMovieExpense(merchant: string, category: string): boolean {
  return /bookmyshow|\bbms\b|district|pvr|inox|cinepolis|cinema|movie|event/.test(
    `${merchant} ${category}`.toLowerCase()
  );
}

/** Ticket count from clarification category (defaults to 2 for legacy "2+" labels). */
function movieTicketCount(category: string): number {
  const c = category.toLowerCase();
  if (/1 ticket/.test(c)) return 1;
  if (/·\s*2 tickets/.test(c) || /\b2 tickets\b/.test(c)) return 2;
  if (/3\+|3 or more|·\s*3/.test(c)) return 3;
  if (/2\+\s*tickets/.test(c)) return 2;
  return 2;
}

function theatreFromInput(input: RecommendInput, merchant: string, cat: string): RecommendInput["movieTheatre"] {
  if (input.movieTheatre) return input.movieTheatre;
  const t = `${merchant} ${cat}`;
  // Premium hall brands → operator (not the screen format)
  if (/\binsignia\b|\bdirector'?s\s*cut\b|\bluxe\b|\bp\[?xl\]?\b|\bplayhouse\b/i.test(t)) return "pvr";
  if (/\bcinepolis\b|\bmacro\s*xe\b/i.test(t)) return "cinepolis";
  if (/\bpvr\b/i.test(t)) return "pvr";
  if (/\binox\b/i.test(t)) return "inox";
  if (/\bdistrict\b/i.test(t)) return "district";
  if (/bookmyshow|\bbms\b/i.test(t)) return "bms";
  // IMAX / 4DX / ScreenX are formats on PVR, Cinepolis, Miraj, etc. — do NOT guess the chain
  return undefined;
}

function theatreLabelOf(theatre: RecommendInput["movieTheatre"] | undefined): string {
  if (theatre === "cinepolis") return "Cinepolis";
  if (theatre === "pvr") return "PVR";
  if (theatre === "inox") return "INOX";
  if (theatre === "district") return "District";
  if (theatre === "bms") return "BookMyShow";
  return "cinema";
}

/** Movie GC brands for thin CRED leftovers (BMS/District) + live multi-source ranking. */
const MOVIE_THIN_CRED: { id: NonNullable<RecommendInput["movieTheatre"]>; label: string; pct: number }[] = [
  { id: "bms", label: "BookMyShow", pct: 3.75 },
  { id: "district", label: "District", pct: 3.75 },
];

function bestMovieOfferPct(
  input: RecommendInput,
  theatre: RecommendInput["movieTheatre"] | undefined
): { pct: number; offer?: MovieGiftCardOffer } {
  const offers = rankMovieOffers(
    input.movieGiftCardOffers?.length
      ? input.movieGiftCardOffers
      : catalogOffersForTheatre(theatre === "other" ? "other" : theatre)
  );
  // Prefer offers matching selected theatre; else best overall
  const selected = theatre && theatre !== "other" ? theatre : undefined;
  const match = selected
    ? offers.find((o) => o.brand === selected || (selected === "inox" && o.brand === "pvr") || (selected === "pvr" && o.brand === "pvr"))
    : offers[0];
  const top = match ?? offers[0];
  if (top) return { pct: top.pct, offer: top };
  return { pct: 0 };
}

/** Multi-source cinema GCs (CRED / Woohoo / GyFTR / magicpin / Amazon) — live offers preferred. */
function addMovieGiftCardRoutes(
  input: RecommendInput,
  amt: number,
  add: (o: Partial<RouteOption> & { cardId: string; label: string; effectivePct: number }) => void,
  bogoSavingsCap: number
) {
  const selected = theatreFromInput(input, input.merchant || "", input.category || "");
  const raw = input.movieGiftCardOffers?.length
    ? input.movieGiftCardOffers
    : catalogOffersForTheatre(selected === "other" ? "other" : selected);
  const offers = rankMovieOffers(raw).filter((o) => {
    if (!selected || selected === "other") return true;
    if (selected === "inox") return o.brand === "pvr" || o.brand === "inox";
    if (selected === "pvr") return o.brand === "pvr" || o.brand === "inox";
    return o.brand === selected;
  });

  // Cap how many GC rows we inject so the list stays readable
  const seen = new Set<string>();
  for (const o of offers.slice(0, 5)) {
    const key = `${o.sourceId}:${o.brandLabel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pct = o.pct;
    if (pct <= 0) continue;
    const saveInr = amt * (pct / 100);
    const beatsBogo = saveInr > bogoSavingsCap;
    const liveTag = o.status === "live" ? " · live" : o.status === "catalog" ? "" : "";
    add({
      cardId: "giftcard",
      label: `${o.sourceLabel} ${o.brandLabel} GC (${pct}% off${liveTag}) → pay tickets`,
      effectivePct: pct,
      baseRewardInr: saveInr,
      worstCasePct: pct,
      bestCasePct: pct,
      pros: [
        `${pct}% off via ${o.sourceLabel}${o.status === "live" ? " (live fetch)" : " (catalog)"}`,
        `≈ ${inr(saveInr)} saved on this ${inr(amt)} booking`,
        o.promoCode ? `Try code ${o.promoCode} at checkout` : "Buy GC first, then pay tickets with balance",
        beatsBogo
          ? `Beats BOB/Live+ BOGO (cap ~₹${bogoSavingsCap}) on this amount`
          : "Compare vs BOGO (~₹250 cap) — GC % wins on larger bookings",
      ],
      cons: [
        ...(o.caveats || []),
        o.note || "",
        "Brand-locked (PVR ≠ Cinepolis ≠ BMS)",
      ].filter(Boolean),
      rationale: `${o.sourceLabel} ${o.brandLabel} at ${pct}% off${o.status === "live" ? " (live)" : ""}. Saves ${inr(saveInr)}. CRED no longer lists PVR/Cinepolis.`,
      steps: [
        `Open ${o.sourceLabel}: ${o.url}`,
        `Buy ~${inr(amt)} ${o.brandLabel} gift card at ${pct}% off`,
        ...(o.promoCode ? [`Apply code ${o.promoCode} if shown`] : []),
        "Book on PVR / Cinepolis / District app and pay with the GC",
      ],
    });
  }

  // Thin CRED BMS/District only when those platforms selected (or "other")
  if (!selected || selected === "other" || selected === "bms" || selected === "district") {
    for (const brand of MOVIE_THIN_CRED) {
      if (selected && selected !== "other" && brand.id !== selected) continue;
      const live =
        input.credGiftCardPctOverride && input.credGiftCardPctOverride > 0
          ? input.credGiftCardPctOverride
          : brand.pct;
      if (live <= 4) {
        // Only surface if nothing better already covers — still add for completeness at bottom
        const saveInr = amt * (live / 100);
        add({
          cardId: "giftcard",
          label: `CRED ${brand.label} gift card (${live}% off) — thin backup`,
          effectivePct: live,
          baseRewardInr: saveInr,
          worstCasePct: live,
          bestCasePct: live,
          pros: [`CRED still lists ${brand.label} GC at ~${live}%`],
          cons: ["Much worse than Woohoo/GyFTR chain GCs", "Prefer chain GC when theatre known"],
          rationale: `Thin CRED ${brand.label} GC. Prefer Woohoo/GyFTR for PVR/Cinepolis.`,
          steps: [`CRED → Store → ${brand.label}`, `Buy ~${inr(amt)} at ${live}%`, "Pay booking with GC"],
        });
      }
    }
  }
}

/** Live CRED % applies only to the deal that matches the selected theatre / merchant — not every CRED row. */
function credLivePctAppliesToDeal(
  dealLabel: string,
  input: RecommendInput,
  merchant: string,
  category: string
): boolean {
  if (!input.credGiftCardPctOverride || input.credGiftCardPctOverride <= 0) return false;
  const label = dealLabel.toLowerCase();
  const theatre = theatreFromInput(input, merchant, category);
  if (theatre === "pvr") return /\bpvr\b/.test(label);
  if (theatre === "cinepolis") return /\bcinepolis\b/.test(label);
  if (theatre === "inox") return /\binox\b/.test(label);
  if (theatre === "bms") return /bookmyshow|\bbms\b/.test(label);
  if (theatre === "district") return /\bdistrict\b/.test(label);
  // Shopping / other: apply to deals whose label matches the merchant text
  const merch = (input.merchant || "").toLowerCase();
  if (!merch) return true; // single generic override
  return label.includes(merch) || new RegExp(merch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(dealLabel);
}

/** Keep the best gift-card option per merchant label (avoids CRED Cinepolis + inflated BMS GC duplicates). */
function dedupeGiftCardOptions(options: RouteOption[]): RouteOption[] {
  const out: RouteOption[] = [];
  const bestGc = new Map<string, RouteOption>();
  for (const o of options) {
    if (o.cardId !== "giftcard") {
      out.push(o);
      continue;
    }
    const m = o.label.match(/(?:CRED|CheQ|ShopWise|Brand)\s+([^→(]+?)(?:\s+gift|\s*\(|$)/i);
    const key = (m?.[1] || o.label).trim().toLowerCase().replace(/\s+/g, " ");
    const prev = bestGc.get(key);
    if (!prev || o.totalRewardInr > prev.totalRewardInr) bestGc.set(key, o);
  }
  out.push(...bestGc.values());
  return out;
}

/** Platform / stack family so multiple routes on the same card stay visible. */
function routeFamilyKey(label: string): string {
  const l = label.toLowerCase();
  if (/smartbuy/.test(l)) return "smartbuy";
  if (/mastercard dining/.test(l)) return "mc-dining";
  if (/visa infinite|visa portal|agoda portal|dine with visa|sephora|ajio luxe|ihg|itc|avis|tattva|district play/.test(l)) return "visa-portal";
  if (/agoda/.test(l)) return "agoda";
  if (/booking\.com|booking\.|booking\b/.test(l)) return "booking";
  if (/makemytrip|\bmmt\b/.test(l)) return "mmt";
  if (/cleartrip/.test(l)) return "cleartrip";
  if (/cinepolis/.test(l)) return "cred-cinepolis";
  if (/\bpvr\b/.test(l)) return "cred-pvr";
  if (/\binox\b/.test(l)) return "cred-inox";
  if (/bookmyshow|\bbms\b|district/.test(l) && /cred|gift/.test(l)) return "cred-bms";
  if (/bogo/.test(l)) return "bogo";
  if (/shopwise/.test(l)) return "shopwise";
  if (/cashkaro/.test(l)) return "cashkaro";
  if (/amazon/.test(l)) return "amazon";
  if (/gyftr|hdfc.*debit|debit/.test(l)) return "debit";
  if (/annual milestone|push to/.test(l)) return "annual-push";
  if (/welcome/.test(l)) return "welcome";
  return "default";
}

function sbiSimplyClickPartner(merchant: string, category: string): boolean {
  return /bookmyshow|\bbms\b|myntra|cleartrip|yatra|apollo|netmeds|domino|tata\s*cliq|tatacliq/.test(
    `${merchant} ${category}`.toLowerCase()
  );
}

/**
 * Does Amazon Pay accept this payment cleanly? (bills/recharges/Amazon/partner merchants).
 * NOTE: insurance is intentionally EXCLUDED — Amazon Pay levies convenience fees on insurance
 * premiums (+ ₹1L / 6-per-month caps), so 2% doesn't net out; pay the insurer/PolicyBazaar direct.
 */
function amazonPayable(category: string, merchant: string): boolean {
  const c = `${category} ${merchant}`.toLowerCase();
  // Front-desk / offline hotel settlement is card POS — not Amazon Pay.
  if (/hotel checkout|checkout \(offline\)|front\s*desk|room\s*bill|folio/.test(c)) return false;
  if (/\boffline\b/.test(c) && /\bhotel\b/.test(c)) return false;
  return /utilit|electric|mobile|recharge|broadband|\btv\b|dth|\bgas\b|water|amazon|bookmyshow|\bbms\b|movie|flight|hotel|bus|train|travel/.test(c);
}

/** Amex India: 1 MR per ₹50 on every personal card, valued at the catalogue's ₹/MR. */
const AMEX_BASE_PCT = (1 / 50) * (getCardById("amex_mrcc")?.pointValue ?? 0.58) * 100;

/**
 * Categories where Amex earns no MR AND doesn't count toward Amex milestones.
 * Utilities earn on Gold (capped 10,000 MR/month) but nothing on MRCC / Platinum Travel.
 */
function amexExcluded(category: string, cardId?: string): boolean {
  const c = category.toLowerCase();
  if (/utilit|electric|\bwater\b|\bgas\b/.test(c) && cardId !== "amex_gold") return true;
  return /fuel|petrol|diesel|insurance|\brent\b|wallet|\btax\b|govt|government|\bemi\b/.test(c);
}

/** Year-to-date spend tracked for each card's annual milestone. */
function ytdForCard(cardId: string, input: RecommendInput): number {
  switch (cardId) {
    case "amex_plat_travel": return input.ptccEligibleSpend ?? 0;
    case "amex_mrcc": return input.mrccCycleSpend ?? 0;
    case "sbi_simplyclick": return input.sbiYtdSpend ?? 0;
    case "idfc_indigo": return input.idfcYtdSpend ?? 0;
    case "bob_eterna": return input.bobYtdSpend ?? 0;
    case "hsbc_live_plus": return input.hsbcLivePlusYtdSpend ?? 0;
    case "hdfc_regalia_gold": return input.regaliaYtdSpend ?? 0;
    default: return 0;
  }
}

/**
 * Marginal value of pushing THIS spend toward a card's ANNUAL milestone(s).
 *
 *  1. Completing spend → full unlock value for EVERY threshold this spend crosses
 *     (e.g. Amex PT at ₹1.84L + ₹2.2L clears both ₹1.9L and ₹4L — sum both rewards).
 *  2. Last stretch (≤ max(₹15k, 5%) left) → reward × amt / remaining, like thresholdShare.
 *  3. Further out → light pro-rata of the full threshold (reward × amt / threshold):
 *     a year-long pace is too uncertain to spread the unlock over a big gap.
 */
function parseToday(input: RecommendInput): Date {
  const raw = input.today;
  if (raw && /^\d{4}-\d{2}-\d{2}/.test(raw)) return new Date(`${raw.slice(0, 10)}T12:00:00`);
  if (raw) {
    const d = new Date(raw);
    if (Number.isFinite(d.getTime())) return d;
  }
  return new Date();
}

/**
 * Before the 10 Sept 2026 PT ₹4L deadline: if this spend nearly finishes the gap
 * (≤₹30k left after, or ≥80% of remaining), credit the full ₹5k unlock as a deadline push
 * so Cleartrip/SBI voucher math doesn't divert the last big swipe away from PT.
 */
function amexPt4LDeadlinePush(
  input: RecommendInput,
  amt: number,
  ytd: number
): { inr: number; note: string; threshold: number; kind: "close"; thresholds: number[] } | null {
  if (amt < 1 || ytd >= AMEX_PT_4L_THRESHOLD) return null;
  const today = parseToday(input);
  const deadline = new Date(`${AMEX_PT_4L_DEADLINE}T23:59:59`);
  if (today.getTime() > deadline.getTime()) return null;
  const daysLeft = Math.ceil((deadline.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft > 45) return null;

  const remaining = AMEX_PT_4L_THRESHOLD - ytd;
  if (amt >= remaining) return null; // completing path already awards full unlock
  const leftAfter = remaining - amt;
  const fillsMost = amt / remaining >= 0.8;
  if (!(leftAfter <= 30000 || fillsMost)) return null;

  return {
    inr: AMEX_PT_4L_REWARD_INR,
    note: `Deadline push to ₹4L Amex PT before ${AMEX_PT_4L_DEADLINE} nerf — this spend leaves only ${inr(leftAfter)}; finish that before the deadline to unlock ${inr(AMEX_PT_4L_REWARD_INR)} (10k MR). Prefer PT over Cleartrip voucher stacks.`,
    threshold: AMEX_PT_4L_THRESHOLD,
    kind: "close",
    thresholds: [AMEX_PT_4L_THRESHOLD],
  };
}

function annualMilestoneBonus(
  cardId: string,
  input: RecommendInput,
  amt: number
): { inr: number; note: string; threshold: number; kind: "completing" | "progress" | "close"; thresholds?: number[] } | null {
  const short = getCardById(cardId)?.short ?? cardId;

  const scoreGap = (
    ytd: number,
    threshold: number,
    reward: number,
    rewardLabel: string
  ): { inr: number; note: string; threshold: number; kind: "completing" | "progress" | "close"; thresholds?: number[] } | null => {
    if (ytd >= threshold || reward < 1 || amt < 1) return null;
    const remaining = threshold - ytd;
    if (amt >= remaining) {
      return {
        inr: reward,
        note: `Completes ${short}'s ${inr(threshold)} milestone → unlocks ${rewardLabel} (${inr(reward)})`,
        threshold,
        kind: "completing",
        thresholds: [threshold],
      };
    }
    const closeBand = Math.max(15000, threshold * 0.05);
    if (remaining <= closeBand) {
      // Last stretch: the unlock now hinges on exactly this remaining spend, so spread it
      // over the gap — the same rule as monthly / quarterly / welcome thresholds.
      const share = reward * (amt / remaining);
      return {
        inr: share,
        note: `Near ${short}'s ${inr(threshold)} (${inr(remaining)} left) → +${inr(share)} share of the ${inr(reward)} unlock`,
        threshold,
        kind: "close",
      };
    }
    const thin = reward * (amt / threshold);
    if (thin < 0.5) return null;
    return {
      inr: thin,
      note: `Builds ${short}'s ${inr(threshold)} (${inr(remaining)} left) → +${inr(thin)} of ${inr(reward)} pro-rata`,
      threshold,
      kind: "progress",
    };
  };

  // SBI: the fee waiver (all eligible retail) and the online voucher ladder are separate
  // counters, so one spend can progress both — score each and add them.
  if (cardId === "sbi_simplyclick") {
    let fee = sbiFeeWaiverEligible(input.category || "", input.merchant || "")
      ? scoreGap(input.sbiFeeWaiverSpend ?? 0, 100000, 589, "fee waiver")
      : null;
    if (fee?.kind === "completing") {
      fee = { ...fee, note: `Completes SBI fee-waiver ₹1L eligible retail → ~${inr(589)} fee saved` };
    }
    const vouchers = input.channel === "online" ? milestoneLadder() : null;
    if (fee && vouchers) {
      return {
        ...(vouchers.kind === "completing" ? vouchers : fee),
        inr: fee.inr + vouchers.inr,
        note: `${fee.note}; ${vouchers.note}`,
      };
    }
    return fee ?? vouchers;
  }
  return milestoneLadder();

  function milestoneLadder(): ReturnType<typeof scoreGap> {
  const ytd = ytdForCard(cardId, input);
  // Welcome bonuses have their own windowed scorers (bobWelcomeBonus / livePlusWelcomeBonus).
  const ms = liveAnnualMilestones(input.today)
    .filter((m) => m.cardId === cardId && !/welcome/i.test(m.reward))
    .sort((a, b) => a.threshold - b.threshold);
  // Trust spend first. Ignore stale catalog `m.hit` and stale milestonesHit when YTD is still below the threshold
  // (e.g. Amex PT 1.9L was seeded as hit while till-date was still ~₹1.84L → wrongly jumped to 4L).
  const isUnlocked = (threshold: number) => ytd >= threshold;

  // One large spend can cross several unpaid thresholds — sum every unlock this txn alone delivers.
  const crossed = ms.filter((m) => !isUnlocked(m.threshold) && ytd + amt >= m.threshold && m.rewardValueInr >= 1);
  if (crossed.length > 0) {
    const totalInr = crossed.reduce((s, m) => s + m.rewardValueInr, 0);
    const thresholds = crossed.map((m) => m.threshold);
    const parts = crossed.map(
      (m) => `${inr(m.threshold)} → ${m.reward} (${inr(m.rewardValueInr)})`
    );
    return {
      inr: totalInr,
      note:
        crossed.length === 1
          ? `Completes ${short}'s ${parts[0]}`
          : `Completes ${short}'s ${crossed.length} milestones in one spend: ${parts.join("; ")} — total unlock ${inr(totalInr)}`,
      threshold: thresholds[thresholds.length - 1],
      kind: "completing",
      thresholds,
    };
  }

  // Amex PT ₹4L before 10 Sept nerf — near-finish big spends beat Cleartrip voucher stacks.
  if (cardId === "amex_plat_travel") {
    const push = amexPt4LDeadlinePush(input, amt, ytd);
    if (push) return push;
  }

  const next = ms.find((m) => !isUnlocked(m.threshold));
  if (!next) return null;
  return scoreGap(ytd, next.threshold, next.rewardValueInr, next.reward);
  }
}

function milestoneCompletesLabel(short: string, mb: { kind: string; threshold: number; thresholds?: number[]; note?: string }): string {
  if (mb.kind === "close" && /deadline push/i.test(mb.note || "")) {
    return `${short} — deadline push to ${inr(mb.threshold)} (before ${AMEX_PT_4L_DEADLINE})`;
  }
  if (mb.kind === "completing" && mb.thresholds && mb.thresholds.length > 1) {
    return `${short} — completes ${mb.thresholds.map((t) => inr(t)).join(" + ")} milestones`;
  }
  if (mb.kind === "completing") return `${short} — completes ${inr(mb.threshold)} milestone`;
  if (mb.kind === "close") return `${short} — near ${inr(mb.threshold)} milestone`;
  return `${short} — build ${inr(mb.threshold)} milestone`;
}

/**
 * Cashkaro reward when paying ON THE AMAZON PLATFORM (you click the Cashkaro Amazon
 * link first, then do the same payment with a card — Cashkaro tracks the Amazon order
 * and pays on top). Recharges/bills = flat ₹1.5; shopping = category %.
 * Only valid when paying with a CARD (not Amazon Pay balance/voucher, which voids tracking).
 */
function amazonPlatformCashkaro(category: string, amt: number, override?: number): { inr: number; bestInr: number; note: string } | null {
  if (override != null && override > 0) {
    const v = amt * (override / 100);
    return { inr: v, bestInr: v, note: `Cashkaro live rate ${override}% (you entered)` };
  }
  const cat = category.toLowerCase();
  if (/recharge|mobile|broadband|dth|\btv\b|electric|\bgas\b|water|utility|bill/.test(cat)) {
    return { inr: 1.5, bestInr: 1.5, note: "Amazon recharge/bills Cashkaro link ≈ flat ₹1.5 (stacks on top)" };
  }
  const m = findCashkaro("Amazon", category);
  if (m && m.maxRate > 0) {
    const mid = (m.minRate + m.maxRate) / 2;
    return { inr: amt * (mid / 100) * 0.85, bestInr: amt * (m.maxRate / 100), note: `Amazon ${m.category ?? ""} Cashkaro ~${mid}% (tracking unreliable — treat as bonus)` };
  }
  // No Cashkaro link for this category (e.g. insurance, generic) → none.
  return null;
}

/**
 * Kiwi Neon excludes whole MCC families from BOTH cashback and milestone spends.
 * (Per gokiwi.in/neon/neon2 T&Cs.) Returns the reason text if excluded.
 */
function kiwiExcluded(cat: string, merchant: string): { excluded: boolean; reason?: string } {
  const c = `${cat} ${merchant}`.toLowerCase();
  if (/utility|electric|mobile|recharge|broadband|\btv\b|dth|gas bill|water bill|telecom/.test(c))
    return { excluded: true, reason: "telecom & utility MCCs (4812/4814/4900)" };
  if (/fuel|petrol|diesel/.test(c)) return { excluded: true, reason: "fuel MCCs (5541/5542)" };
  if (/\btax\b|govt|government/.test(c)) return { excluded: true, reason: "government MCCs (9211–9405)" };
  if (/insurance/.test(c)) return { excluded: true, reason: "insurance MCC (6300)" };
  if (/\brent\b|real estate/.test(c)) return { excluded: true, reason: "rent / real-estate MCC (6513)" };
  if (/investment|trading|stocks|mutual fund|crypto/.test(c)) return { excluded: true, reason: "financial-institution MCCs (6011/6051/6211)" };
  if (/wallet|gift\s*card/.test(c)) return { excluded: true, reason: "wallet / gift-card MCCs (6540/5947)" };
  if (/vehicle service|repair|garage|workshop|auto rental|denting|painting/.test(c)) return { excluded: true, reason: "auto-service / repair MCCs (7531/7538)" };
  if (/jewel/.test(c)) return { excluded: true, reason: "jewellery MCC (5944)" };
  if (/railway|irctc|\btoll\b|fastag|ferry/.test(c)) return { excluded: true, reason: "railway / toll / ferry MCCs (since 15 Jun 2026)" };
  if (/education|tuition|school|college|university/.test(c)) return { excluded: true, reason: "educational-services MCCs (8211–8299)" };
  return { excluded: false };
}

/**
 * Soft value of putting spend on Scapia toward the ₹20k/billing-cycle lounge unlock (25→24).
 * Used so thin forex yields (e.g. BOB ~1.75% net) don't outrank Scapia while the gate is open.
 */
function scapiaLoungeProgressBonus(
  input: RecommendInput,
  monthlySpend: number,
  amt: number
): { inr: number; completes: boolean; after: number; note: string } | null {
  if (amt < 1 || monthlySpend >= SCAPIA_LOUNGE_MONTH_INR) return null;
  const today = parseToday(input);
  const startMonth = today.getDate() >= 25 ? today.getMonth() : today.getMonth() - 1;
  const cycleStart = new Date(today.getFullYear(), startMonth, 25);
  const cycleEnd = new Date(today.getFullYear(), startMonth + 1, 24, 23, 59);
  const after = monthlySpend + amt;
  const share = thresholdShare(monthlySpend, amt, SCAPIA_LOUNGE_MONTH_INR, SCAPIA_LOUNGE_UNLOCK_VALUE_INR, cycleStart, cycleEnd, today);
  const completes = share.completes;
  const bonusInr = share.inr;
  if (bonusInr < 1) return null;
  const note = completes
    ? `Completes Scapia ₹20k billing-cycle gate (${inr(monthlySpend)} → ${inr(SCAPIA_LOUNGE_MONTH_INR)}; privileges on next statement) — ~${inr(bonusInr)} soft value vs thin forex yields`
    : `Scapia lounge progress ${inr(monthlySpend)} → ${inr(Math.min(after, SCAPIA_LOUNGE_MONTH_INR))} / ${inr(SCAPIA_LOUNGE_MONTH_INR)} this cycle (~${inr(bonusInr)} soft value)`;
  return { inr: bonusInr, completes, after, note };
}

/**
 * Routes for direct tax on the income-tax e-Filing portal (advance tax, self-assessment,
 * GST). Three things drive this and none of them are the usual reward maths:
 *
 *  1. UPI through the Payment Gateway is NIL-fee, so the zero-cost baseline is genuinely
 *     free — unlike most categories, "no card" is a legitimate winner here.
 *  2. Every card in this portfolio earns nothing on MCC 9311, so card rewards are 0.
 *  3. A credit card costs {@link TAX_GATEWAY_CC_FEE_PCT}% — so a card is only rational
 *     when the spend closes a spend-based gate (BOB's quarterly lounge, BOB's welcome,
 *     an MRCC/SBI fee waiver, an IDFC voucher) worth more than that fee.
 *
 * Every card is offered with the fee netted against whatever gate it unlocks, so the
 * ranking can legitimately pick one — rather than the old behaviour of returning a
 * single hardcoded IDFC route and hiding the rest of the portfolio.
 */
function addTaxGovtRoutes(
  input: RecommendInput,
  amt: number,
  add: (o: Partial<RouteOption> & { cardId: string; label: string; effectivePct: number }) => void,
  options: RouteOption[]
): RouteOption[] {
  const feeInr = amt * (TAX_GATEWAY_CC_FEE_PCT / 100);
  const isGst = /\bgst\b/.test(`${input.category ?? ""} ${input.merchant ?? ""}`.toLowerCase());
  const portal = isGst ? "GST portal" : "incometax.gov.in → e-Pay Tax";

  add({
    cardId: "upi",
    label: "UPI via Payment Gateway — zero fee (best default)",
    effectivePct: 0,
    baseRewardInr: 0,
    pros: [
      "NIL transaction charge — UPI/BHIM-UPI and RuPay debit are fee-exempt on e-Pay Tax",
      "No card earns rewards on tax/govt MCC anyway, so there's nothing to give up",
    ],
    cons: ["No rewards (but no fee either — this is the zero-cost baseline)"],
    rationale: `Tax is a dead category for rewards on every card you hold, and a credit card costs ${TAX_GATEWAY_CC_FEE_PCT.toFixed(2)}% (0.85% + 18% GST) on the portal — ${inr(feeInr)} on this payment. UPI is NIL-fee, so paying ${inr(amt)} by UPI costs nothing. A card only beats this when it closes a spend gate that ordinary retail can't close more cheaply. Advance tax also comes round again in December and March, and each instalment falls in a different calendar quarter — so a card is worth considering when an instalment lands in a quarter you'd otherwise miss a gate in.`,
    steps: [
      `${portal} → create challan (CRN)`,
      "Choose Payment Gateway → UPI (not Credit Card)",
      "Pay from your bank account — no convenience fee",
    ],
  });

  add({
    cardId: "upi",
    label: "Net banking (authorised bank) — no fee",
    effectivePct: 0,
    baseRewardInr: 0,
    feasible: true,
    pros: ["Direct net banking through an authorised bank carries no convenience fee"],
    cons: [`Via the Payment Gateway instead, net banking is a flat ~₹${TAX_GATEWAY_NETBANKING_FEE_INR} + GST`],
    rationale: "Equivalent to UPI on cost. Use whichever is less friction; both avoid the credit-card fee entirely.",
    steps: [`${portal} → create challan`, "Net Banking → pick your authorised bank"],
  });

  // Cards: zero base rewards on MCC 9311, fee netted, and credited ONLY for gates this
  // spend actually completes. Pro-rata progress is deliberately worth nothing here — the
  // fee is real cash, so part-way movement toward a gate that may never close can't
  // justify paying it. (This is what made the engine over-rank cards on dead categories.)
  const lounge = bobLoungeProgressBonus(input, amt);
  for (const card of CARDS) {
    if (card.status !== "active") continue;

    // Amex is listed rather than hidden: "where did my card go" is a fair question, and
    // the answer — the portal's gateways don't settle Amex — is the useful part.
    if (!TAX_PORTAL_ACCEPTS_AMEX && card.network === "Amex") {
      add({
        cardId: card.id,
        label: `${card.short} — not accepted on the tax portal`,
        effectivePct: 0,
        baseRewardInr: 0,
        feasible: false,
        feasibilityNote: "e-Pay Tax gateways settle Visa / Mastercard / RuPay only",
        pros: [],
        cons: ["Amex can't be used for direct tax here, regardless of what it would earn"],
        rationale: "The e-Pay Tax payment gateways accept Visa, Mastercard and RuPay. Amex isn't an option for direct tax on the portal.",
        steps: ["Not available — use UPI, or a Visa / Mastercard / RuPay card"],
      });
      continue;
    }

    // Tax paid by UPI touches no card and counts toward nothing. So the comparison isn't
    // "rewards vs fee" — tax earns no points anywhere — it's "annual-total progress vs
    // fee". Pro-rata progress therefore counts here exactly as it does everywhere else in
    // the engine: a fee waiver or milestone you're already walking toward is genuinely
    // advanced by this spend whether or not this payment is the one that finishes it.
    // SBI is the exception: both of its counters — the ₹1L fee waiver and the ₹1L/₹2L
    // online-spend vouchers — define eligible spend in a way that excludes govt/tax, so a
    // challan paid here advances neither.
    const ms = card.id === "sbi_simplyclick" ? null : annualMilestoneBonus(card.id, input, amt);
    const welcome = card.id === "bob_eterna" ? bobWelcomeBonus(input, amt) : null;
    const loungeUse = card.id === "bob_eterna" ? lounge : null;

    const gateInr = (ms?.inr ?? 0) + (welcome?.inr ?? 0) + (loungeUse?.inr ?? 0);
    const netInr = gateInr - feeInr;
    const worthIt = netInr > 0;
    const reasons = [ms?.note, welcome?.note, loungeUse?.note].filter(Boolean) as string[];
    const completes = ms?.kind === "completing" || !!welcome?.completes || !!loungeUse?.completes;

    // Where a gate needs far less than this payment, ordinary retail could close it too.
    // Worth flagging, but NOT a reason to discount the card: putting the tax here also
    // banks the whole amount toward annual totals and leaves everyday spend free to sit
    // on whichever card actually pays rewards.
    const msGap = ms ? Math.max(0, ms.threshold - ytdForCard(card.id, input)) : undefined;
    const gaps = [loungeUse?.left, welcome?.left, msGap].filter((g): g is number => typeof g === "number");
    const gap = gaps.length ? Math.min(...gaps) : null;
    const gapMuchSmaller = gap != null && gap < amt * 0.5 && completes;

    add({
      cardId: card.id,
      label: worthIt
        ? `${card.short} via Payment Gateway — ${completes ? "unlocks a gate" : "builds annual spend"} after the ${TAX_GATEWAY_CC_FEE_PCT.toFixed(2)}% fee`
        : `${card.short} via Payment Gateway — ${inr(feeInr)} fee vs only ${inr(gateInr)} advanced`,
      effectivePct: (netInr / amt) * 100,
      baseRewardInr: -feeInr,
      bonusRewardInr: gateInr,
      worstCasePct: (-feeInr / amt) * 100,
      bestCasePct: (netInr / amt) * 100,
      feasible: true,
      feasibilityNote: worthIt ? undefined : "Fee exceeds what this spend advances on this card",
      pros: [
        ...reasons,
        ...(worthIt ? [`Advances ${inr(gateInr)} − ${inr(feeInr)} fee = ${inr(netInr)} net`] : []),
        `Tax by UPI counts toward nothing; on a card the full ${inr(amt)} builds annual spend`,
      ],
      cons: [
        `Portal charges ${TAX_GATEWAY_CC_FEE_PCT.toFixed(2)}% (0.85% + 18% GST) = ${inr(feeInr)} on top of the tax`,
        "Tax/govt MCC earns no reward points — the value here is milestone progress only",
        ...(gapMuchSmaller
          ? [`That gate needed only ${inr(gap ?? 0)}, which ordinary retail could also have closed fee-free`]
          : []),
        ...(loungeUse?.completes
          ? ["Confirm with BOBCARD that govt/tax spend counts toward the lounge gate — it earns no points, but spend gates usually still count it"]
          : []),
      ],
      rationale: worthIt
        ? `${reasons.join(" ")} Against the ${inr(feeInr)} fee that nets ${inr(netInr)}. UPI would cost nothing but advance nothing — this ${inr(amt)} is spend that otherwise never touches a card.`
        : `Advances only ${inr(gateInr)} here against a ${inr(feeInr)} fee, so free UPI wins on this card.`,
      steps: worthIt
        ? [
            `${portal} → create challan (CRN) for the full ${inr(amt)}`,
            `Payment Gateway → Credit Card → ${card.short}`,
            `Accept the ${inr(feeInr)} convenience fee`,
            ...(loungeUse?.completes ? ["Check the lounge benefit reflects next quarter before relying on it"] : []),
          ]
        : ["Pay by UPI instead — no fee, and this card gains too little to justify one"],
    });
  }

  return options;
}

/**
 * Soft value of putting spend on BOB Eterna toward the ₹75k calendar-quarter gate that
 * buys unlimited domestic lounge access for the NEXT quarter. Mirrors the Scapia lounge
 * scorer: pro-rata progress, with a floor once the spend actually completes the gate so
 * a small closing amount isn't undervalued.
 *
 * Deliberately generous about category: BOB pays no reward points on govt/tax/rent/
 * insurance MCCs, but those spends still count toward its spend-based gates — which is
 * what makes an otherwise dead payment (like advance tax) worth routing here.
 */
function bobLoungeProgressBonus(
  input: RecommendInput,
  amt: number
): { inr: number; completes: boolean; left: number; after: number; note: string } | null {
  const spent = input.bobQuarterSpend ?? 0;
  const gate = bobLoungeGateFor(nextQuarterStart(parseToday(input)));
  if (amt < 1 || spent >= gate) return null;
  const left = gate - spent;
  const applied = Math.min(amt, left);
  const after = spent + amt;
  const completes = after >= gate;
  const proRata = (applied / gate) * BOB_LOUNGE_QUARTER_VALUE_INR;
  const bonusInr = completes ? Math.max(proRata, 600) : proRata;
  if (bonusInr < 1) return null;
  const nextQ = nextQuarterLabel(parseToday(input));
  const note = completes
    ? `Completes BOB's ${inr(gate)} quarter gate (${inr(spent)} → ${inr(after)}) — unlocks unlimited domestic lounge for ${nextQ}`
    : `BOB lounge progress ${inr(spent)} → ${inr(after)} / ${inr(gate)} this quarter (${inr(gate - after)} still needed for ${nextQ})`;
  return { inr: bonusInr, completes, left, after, note };
}

/** Scapia excludes the same MCC families from coins (rent/forex/insurance/utility/wallet/education/gift/EMI/cash/govt/fuel). */
function scapiaExcluded(cat: string, merchant: string): { excluded: boolean; reason?: string } {
  const c = `${cat} ${merchant}`.toLowerCase();
  if (/utility|electric|mobile|recharge|broadband|\btv\b|dth|gas bill|water bill/.test(c)) return { excluded: true, reason: "utility/telecom" };
  if (/fuel|petrol|diesel/.test(c)) return { excluded: true, reason: "fuel" };
  if (/insurance/.test(c)) return { excluded: true, reason: "insurance" };
  if (/\brent\b/.test(c)) return { excluded: true, reason: "rent" };
  if (/\btax\b|govt|government|business/.test(c)) return { excluded: true, reason: "government/business" };
  if (/wallet|gift\s*card/.test(c)) return { excluded: true, reason: "wallet/gift-card" };
  if (/education|tuition|school/.test(c)) return { excluded: true, reason: "education" };
  if (/crypto|bitcoin|ethereum/.test(c)) return { excluded: true, reason: "crypto" };
  if (/investment|trading/.test(c)) return { excluded: true, reason: "investments" };
  return { excluded: false };
}

/**
 * Kiwi Neon lifetime cashback if eligible YTD is `ytd` (scan & pay path).
 * Per https://gokiwi.in/neon/neon2/ :
 *  - Instant: 2% on scan & pay
 *  - Milestones are TRUE-UPS, not a higher rate on the completing txn:
 *      M1 ₹50k → 3% of eligible YTD − CB already earned
 *      M2 ₹1L  → 4% of eligible YTD − CB already earned
 *      M3 ₹1.5L → 5% of eligible YTD − CB already earned
 *  After M3, further spends only earn the ongoing 2% instant (not 5% on the whole pile).
 */
function neonLifetimeCashbackInr(ytd: number): number {
  if (ytd <= 0) return 0;
  // Each passed milestone resets the total to rate × threshold; spend after it earns the 2% instant.
  const passed = [...NEON_TIERS].reverse().find(([t]) => ytd >= t);
  if (!passed) return ytd * 0.02;
  return passed[0] * passed[1] + (ytd - passed[0]) * 0.02;
}

const NEON_TIERS: readonly [number, number][] = [[50000, 0.03], [100000, 0.04], [150000, 0.05]];
/** Pace projection (÷ tier) at which a Neon tier is safe enough that this spend adds no milestone value. */
const NEON_SLACK_ZERO = 1.25;
type NeonNext = { threshold: number; rate: number; reachable: boolean; projected: number; without: number; keep: number };

/**
 * Value of `amt` of eligible Kiwi spend at Neon YTD `k`. Toward a milestone that is on
 * pace for this Neon year (1 Apr–31 Mar), the gap between "milestone total" and cashback
 * earned so far is spread over the spend still needed — the same rule as every other
 * threshold. Off pace, or past ₹1.5L, only the instant rate counts.
 */
function neonMarginal(
  k: number,
  amt: number,
  instantRate: number,
  today: Date
): { inr: number; next?: NeonNext } {
  const y = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  const start = new Date(y, 3, 1);
  const end = new Date(y + 1, 2, 31, 23, 59);
  let x = k;
  let left = amt;
  let v = 0;
  let next: NeonNext | undefined;
  while (left > 0) {
    const tier = NEON_TIERS.find(([t]) => t > x);
    if (!tier) { v += left * instantRate; break; }
    const [t, rate] = tier;
    const pace = onPace(x, left, t, start, end, today);
    // The Neon year runs to 31 Mar: when the pace already clears this tier without this
    // spend, it can wait for a later Kiwi-only payment, so the share fades with the slack.
    const without = onPace(x, 0, t, start, end, today).projected;
    const keep = Math.min(1, Math.max(0, (NEON_SLACK_ZERO - without / t) / (NEON_SLACK_ZERO - 1)));
    next ??= { threshold: t, rate, reachable: pace.reachable, projected: pace.projected, without, keep };
    if (!pace.reachable) { v += left * instantRate; break; }
    const seg = Math.min(left, t - x);
    const share = (rate * t - neonLifetimeCashbackInr(x)) * (seg / (t - x));
    v += seg * instantRate + Math.max(0, share - seg * instantRate) * keep;
    x += seg;
    left -= seg;
  }
  return { inr: v, next };
}

function neonRateLabel(ytd: number): string {
  if (ytd >= 150000) return "5% true-up on first ₹1.5L + 2% after";
  if (ytd >= 100000) return "4% true-up on eligible YTD";
  if (ytd >= 50000) return "3% true-up on eligible YTD";
  return "2% instant only (no milestone yet)";
}

/**
 * Build the Kiwi route option with correct Neon mechanics:
 *  - exclusion-aware (0% + reason for excluded MCCs)
 *  - 2% on UPI scan & pay; 0.5% when a website / app redirects to Kiwi
 *  - both count toward Neon; milestone value via neonMarginal (true-up minus
 *    cashback already earned — never “5% on this txn”)
 */
function buildKiwiOption(input: RecommendInput, amt: number): RouteOption {
  const cat = (input.category || "").toLowerCase();
  const merch = (input.merchant || "").toLowerCase();
  const ch = input.channel;
  const opt = (o: Partial<RouteOption> & { label: string; effectivePct: number; rationale: string }): RouteOption => {
    const base = o.baseRewardInr ?? amt * (o.effectivePct / 100);
    return {
      cardId: "yes_kiwi", label: o.label, effectivePct: o.effectivePct,
      baseRewardInr: base, bonusRewardInr: o.bonusRewardInr ?? 0, totalRewardInr: base + (o.bonusRewardInr ?? 0),
      feasible: o.feasible ?? true, feasibilityNote: o.feasibilityNote,
      pros: o.pros ?? [], cons: o.cons ?? [], cashkaroSuggested: false,
      worstCasePct: o.worstCasePct ?? o.effectivePct, bestCasePct: o.bestCasePct ?? o.effectivePct,
      steps: o.steps ?? [], rationale: o.rationale,
    };
  };

  const exc = kiwiExcluded(cat, merch);
  if (exc.excluded) {
    return opt({
      label: "YES Bank Kiwi (excluded category)", effectivePct: 0,
      cons: [`Kiwi Neon excludes ${exc.reason} from BOTH cashback AND milestone spends — this earns 0 Kiwis and does not progress your ₹50K / ₹1L / ₹1.5L milestones.`],
      rationale: `Even via Kiwi UPI, ${exc.reason} are on Kiwi's exclusion list, so this transaction earns nothing and is not counted toward Neon milestones.`,
    });
  }

  // In-app movie / event checkout is card/wallet — not Kiwi QR scan & pay.
  if (isMovieExpense(merch, cat) && ch === "merchant_app") {
    return opt({
      label: "YES Bank Kiwi (not for in-app movie checkout)",
      effectivePct: 0,
      cons: ["BookMyShow / District / theatre apps are in-app payments — Kiwi's 2% is for scanning a UPI QR, not for app checkout"],
      rationale: "Movie tickets booked in BMS/District aren't a Kiwi UPI scan & pay. Use BOGO, Woohoo/GyFTR theatre gift cards, Amazon Pay, or Cashkaro instead.",
    });
  }

  // Kiwi cashback floor is ₹500 — below that, don't advertise 2%.
  if (amt < 500) {
    return opt({
      label: "YES Bank Kiwi — below ₹500 (no cashback)",
      effectivePct: 0,
      baseRewardInr: 0,
      worstCasePct: 0,
      bestCasePct: 0,
      cons: ["Kiwi cashback needs ≥₹500 per txn — this amount earns 0%"],
      pros: ["Still usable as a UPI rail if you want", "Counts toward Neon spend only if Kiwi credits it — treat as 0% reward"],
      steps: [
        "Prefer PhonePe / GPay for sub-₹500 (same 0% reward, simpler)",
        "Or swipe a dining/grocery card on POS if the merchant accepts cards",
      ],
      rationale: "Kiwi's cashback doesn't apply under ₹500. Don't route here for yield — use POS Live+ when dining/grocery MCC, else normal UPI/cash.",
    });
  }

  const k = Math.max(0, input.kiwiNeonCycleSpend ?? 0);
  const after = k + amt;
  // Kiwi pays 0.5% whenever a site or app hands the payment over to Kiwi, 2% only when a QR is scanned.
  const online = ch === "online" || ch === "merchant_app";
  const instantRate = online ? 0.005 : 0.02;
  const today = parseToday(input);
  const neon = neonMarginal(k, amt, instantRate, today);
  const instantInr = amt * instantRate;
  const marginalInr = Math.max(instantInr, neon.inr);
  // Milestone share only (milestone credit = rate × eligible spend − cashback already earned).
  const trueUpInr = Math.max(0, marginalInr - instantInr);
  const effective = amt > 0 ? (marginalInr / amt) * 100 : 0;
  const scanInr = Math.max(amt * 0.02, neonMarginal(k, amt, 0.02, today).inr);
  const nextNote = neon.next
    ? neon.next.reachable && neon.next.keep < 1
      ? `Neon ₹${(neon.next.threshold / 1000).toFixed(0)}k is on track even without this (≈${inr(neon.next.without)} by 31 Mar at your pace), so only ${Math.round(neon.next.keep * 100)}% of the true-up share is counted — monthly Amex / quarterly goals expire sooner; keep Kiwi for spends other cards can't take`
      : neon.next.reachable
      ? `On pace for Neon ₹${(neon.next.threshold / 1000).toFixed(0)}k (≈${inr(neon.next.projected)} by 31 Mar) — every eligible rupee toward it is worth ${(neon.next.rate * 100).toFixed(0)}% once the true-up lands, online or scan`
      : `Neon ₹${(neon.next.threshold / 1000).toFixed(0)}k needs ${inr(neon.next.threshold - k)} more by 31 Mar; your pace projects ≈${inr(neon.next.projected)}, so only the instant ${(instantRate * 100).toFixed(1)}% is counted`
    : "";

  if (online) {
    return opt({
      label: trueUpInr > 0
        ? `YES Bank Kiwi — UPI at checkout (0.5% + Neon ${(neon.next?.rate ?? 0) * 100}% progress)`
        : "YES Bank Kiwi — UPI at checkout (0.5%)",
      effectivePct: +effective.toFixed(2),
      baseRewardInr: instantInr,
      bonusRewardInr: trueUpInr,
      worstCasePct: 0.5,
      bestCasePct: +((scanInr / amt) * 100).toFixed(2),
      pros: [
        "Website UPI payments count as Neon eligible spend, same as scan & pay — only the instant rate differs (0.5% vs 2%)",
        nextNote,
        "On a laptop, picking 'UPI QR' and scanning it with the Kiwi app is a scan & pay — usually the 2% rate",
      ].filter(Boolean),
      cons: [
        "Instant cashback on a redirect from the merchant's site to Kiwi is only 0.5%",
        "Needs the checkout to offer UPI",
      ],
      steps: [
        "At checkout choose UPI",
        "Phone: pick Kiwi in the UPI app list. Laptop: choose the UPI QR and scan it in the Kiwi app (scan & pay rate)",
        `Pay ${inr(amt)} from the Kiwi RuPay credit card`,
      ],
      rationale: `Kiwi pays 0.5% instant on online UPI, but the spend still counts toward Neon's 3% / 4% / 5% year true-up. ${nextNote}.`,
    });
  }

  const crossed: string[] = [];
  if (k < 50000 && after >= 50000) crossed.push("₹50k → 3% true-up");
  if (k < 100000 && after >= 100000) crossed.push("₹1L → 4% true-up");
  if (k < 150000 && after >= 150000) crossed.push("₹1.5L → 5% true-up");

  let mileNote: string;
  if (k >= 150000) {
    mileNote = "All three Neon milestones already cleared — this txn earns flat 2% instant only (not 5%).";
  } else if (crossed.length) {
    mileNote = `Neon milestone true-up on crossing ${crossed.join(" + ")}: credit = milestone% × eligible YTD − cashback already earned (incl. your ongoing 2%). Not ${crossed.includes("₹1.5L → 5% true-up") ? "5%" : "a higher %"} on this txn alone. Spends after ₹1.5L stay at 2%.`;
  } else {
    mileNote = nextNote;
  }

  const completing = crossed.length > 0;

  return opt({
    label: trueUpInr > 0
      ? `YES Bank Kiwi — UPI scan & pay (2% + Neon ${completing ? "true-up" : "progress"} ₹${Math.round(trueUpInr).toLocaleString("en-IN")})`
      : "YES Bank Kiwi — UPI scan & pay (2%)",
    effectivePct: +effective.toFixed(2),
    baseRewardInr: instantInr,
    bonusRewardInr: trueUpInr,
    worstCasePct: 2.0,
    bestCasePct: +effective.toFixed(2),
    pros: [
      "2% instant on scan & pay (1 Kiwi = ₹0.25, cashable)",
      mileNote,
      completing
        ? `This spend’s total Kiwi value ≈ ${inr(marginalInr)} (= 2% on txn ${inr(instantInr)} + true-up ${inr(trueUpInr)}); post-milestone YTD state: ${neonRateLabel(after)}`
        : "",
    ].filter(Boolean),
    cons: [
      "Neon 3%/4%/5% is a year true-up on eligible spends minus CB already earned — never a flat 5% on one purchase",
      completing && after > 150000
        ? `Only the first ₹1.5L gets the 5% true-up; ₹${Math.round(after - 150000).toLocaleString("en-IN")} of this path earns 2% only`
        : "",
    ].filter(Boolean),
    steps: [
      "Open the Kiwi app",
      "Scan the merchant's UPI QR (or enter UPI ID)",
      `Pay ${inr(amt)} via Kiwi (RuPay credit card on UPI)`,
      completing
        ? `Earn 2% now; Neon true-up (~${inr(trueUpInr)}) credits ~30 days after the milestone month (per Kiwi T&Cs)`
        : "Earn 2% now; counts toward Neon ₹50k / ₹1L / ₹1.5L true-up thresholds",
    ],
    rationale: `Kiwi scan & pay = 2% instant. ${mileNote}`,
  });
}

/**
 * One-off unlocks this Regalia Gold spend completes: the ₹1.5L quarterly voucher, the
 * ₹60K quarter that buys next quarter's domestic lounges, and the ₹1L/90-day welcome,
 * each valued with thresholdShare. The annual ₹4L / ₹5L / ₹7.5L milestones are scored
 * by the shared annual-milestone pass.
 */
function regaliaUnlocks(input: RecommendInput, amt: number): { inr: number; notes: string[]; firstTxn: boolean } {
  const notes: string[] = [];
  let total = 0;
  let firstTxn = false;
  const q = input.regaliaQuarterSpend ?? 0;
  const today = parseToday(input);

  const qs = quarterStart(today);
  const qe = new Date(qs.getFullYear(), qs.getMonth() + 3, 0, 23, 59);
  const issue = new Date(`${input.regaliaIssueDate || REGALIA_ISSUE_DATE}T12:00:00`);
  // Pace is measured from when the card could first be used, not from the quarter start.
  const paceFrom = issue > qs ? issue : qs;

  const voucher = thresholdShare(q, amt, REGALIA_QUARTER_MILESTONE_INR, REGALIA_QUARTER_VOUCHER_INR, paceFrom, qe, today);
  if (voucher.completes) {
    notes.push(`Completes ₹1.5L this quarter → ${inr(REGALIA_QUARTER_VOUCHER_INR)} voucher — Marriott, Myntra, Nykaa, M&S or Reliance Digital (claim on SmartBuy within 60 days of quarter-end)`);
  } else if (q < REGALIA_QUARTER_MILESTONE_INR) {
    notes.push(
      voucher.reachable
        ? `${inr(q + amt)} / ₹1.5L this quarter → +${inr(voucher.inr)} share of the ${inr(REGALIA_QUARTER_VOUCHER_INR)} voucher`
        : `${inr(q + amt)} / ₹1.5L this quarter — off pace for the voucher, not counted`
    );
  }
  total += voucher.inr;

  // A card opened in a quarter's last month gets the next quarter's lounges without the gate.
  const exemptNext =
    quarterStart(issue).getTime() === quarterStart(today).getTime() && issue.getMonth() % 3 === 2;
  if (!exemptNext) {
    const lounge = thresholdShare(q, amt, REGALIA_LOUNGE_GATE_INR, REGALIA_LOUNGE_QUARTER_VALUE_INR, paceFrom, qe, today);
    total += lounge.inr;
    if (lounge.completes) notes.push(`Clears ₹60K this quarter → 3 domestic lounge visits in ${nextQuarterLabel(today)}`);
    else if (lounge.inr > 0) notes.push(`+${inr(lounge.inr)} share of next quarter's lounge access (₹60K gate)`);
  }

  const ytd = input.regaliaYtdSpend ?? 0;
  if (
    ytd === 0 &&
    !input.regaliaHasTxn &&
    today <= new Date(`${REGALIA_FIRST_TXN_DEADLINE}T23:59:00`) &&
    !claimed(input, "regalia_first_txn_250")
  ) {
    total += REGALIA_FIRST_TXN_BONUS_INR;
    firstTxn = true;
    notes.push(`First Regalia Gold transaction by 15 Jan → ${inr(REGALIA_FIRST_TXN_BONUS_INR)} (any amount — a small spend earns it too)`);
  }
  const welcomeEnd = new Date(issue.getTime() + REGALIA_WELCOME_DAYS * 86400_000);
  if (today >= issue && today <= welcomeEnd && ytd < REGALIA_WELCOME_SPEND_INR) {
    const welcome = thresholdShare(ytd, amt, REGALIA_WELCOME_SPEND_INR, REGALIA_WELCOME_VALUE_INR, issue, welcomeEnd, today);
    total += welcome.inr;
    notes.push(
      welcome.completes
        ? "Completes ₹1L in 90 days → Swiggy One + MMT Black Gold memberships"
        : welcome.reachable
          ? `Welcome: ${inr(ytd + amt)} / ₹1L within 90 days → +${inr(welcome.inr)} share`
          : `Welcome: ${inr(ytd + amt)} / ₹1L — off pace for the 90-day window, not counted`
    );
  }
  return { inr: total, notes, firstTxn };
}

function buildRegaliaOptions(input: RecommendInput, amt: number, isForeign: boolean): RouteOption[] {
  const out = buildRegaliaRoutes(input, amt, isForeign);
  if (!regaliaUnlocks(input, amt).firstTxn) return out;
  return out.map((o) =>
    o.totalRewardInr > 0 ? { ...o, label: `${o.label} + ₹${REGALIA_FIRST_TXN_BONUS_INR} first-txn offer` } : o
  );
}

/**
 * Regalia Gold routes: 5X brands, SmartBuy portal (hotels 10X, flights 5X…), and the
 * plain 1.25% base. Rates are at the SmartBuy value (₹0.50/RP); Accor transfers roughly
 * double it, which the redemption range shows.
 */
function buildRegaliaRoutes(input: RecommendInput, amt: number, isForeign: boolean): RouteOption[] {
  const ch = input.channel;
  if (ch === "upi" || ch === "upi_normal" || amt < 1) return [];
  const merchant = input.merchant || "";
  const category = input.category || "";
  const merchName = merchant.trim() || "this merchant";
  const pv = getCardById("hdfc_regalia_gold")?.pointValue ?? 0.5;
  const rpToPct = (rpPer200: number) => (rpPer200 / 200) * pv * 100;
  const basePct = rpToPct(REGALIA_BASE_RP_PER_200);
  const baseInr = amt * (basePct / 100);
  const out: RouteOption[] = [];

  const none = regaliaNoPoints(category, merchant);
  if (none && !isForeign) {
    out.push(mkOption(amt, {
      cardId: "hdfc_regalia_gold",
      label: `Regalia Gold (no points on ${none.split(" (")[0]})`,
      effectivePct: 0,
      baseRewardInr: 0,
      cons: [`HDFC gives no Regalia Gold points on ${none}`, ...(/emi/i.test(none) ? ["EMI also doesn't count toward the ₹60K lounge gate"] : [])],
      rationale: `Regalia Gold earns nothing on ${none}.`,
    }));
    return out;
  }

  const unlocks = regaliaUnlocks(input, amt);
  const capNote = /insurance|grocer/i.test(category)
    ? ["Insurance and grocery earn at most 2,000 RP a month each"]
    : [];
  const smartBuyCaveats = [
    "Compare the SmartBuy price with booking direct — it is sometimes higher",
    "No Cashkaro on SmartBuy bookings",
    "Bonus points arrive within 90 working days",
  ];

  if (isForeign) {
    out.push(mkOption(amt, {
      cardId: "hdfc_regalia_gold",
      label: "Regalia Gold abroad (1.25%)",
      effectivePct: basePct + (unlocks.inr / amt) * 100,
      baseRewardInr: baseInr,
      bonusRewardInr: unlocks.inr,
      pros: unlocks.notes,
      cons: ["2% forex markup outweighs the 1.25% base — Scapia / IDFC are 0% forex"],
      rationale: "Regalia Gold earns its base rate abroad but charges a 2% markup, so it nets negative unless a milestone completes.",
      steps: ["Pay with Regalia Gold abroad"],
    }));
    return out;
  }

  const venue = ch !== "online" ? mastercardWorldDiningVenue(merchant) : null;
  if (venue) {
    const offInr = amt * (MC_WORLD_DINING_PCT_OF_BILL / 100);
    const rpInr = (amt - offInr) * (basePct / 100);
    out.push(mkOption(amt, {
      cardId: "hdfc_regalia_gold",
      label: `Regalia Gold — Mastercard dining 10% off at ${venue}`,
      effectivePct: ((offInr + rpInr + unlocks.inr) / amt) * 100,
      baseRewardInr: rpInr,
      bonusRewardInr: offInr + unlocks.inr,
      pros: [
        `${venue} is in the Mastercard Collection: 10% off food & drink for any World Mastercard`,
        "Plus 1.25% Regalia points on the discounted bill",
        ...unlocks.notes,
      ],
      cons: [
        "Only if booked on Mastercard's dining site ≥24h ahead with the 10% offer selected",
        "10% is on the pre-tax subtotal, so ≈8.7% of the final bill",
        "Tap or insert the card — UPI / QR payment loses the offer",
      ],
      rationale: `Mastercard World cards get 10% off at ${venue} when booked through Mastercard's dining platform; Regalia Gold also earns 1.25% on what you pay.`,
      steps: [
        "Book on Mastercard's dining site (via priceless specials) at least 24 hours ahead",
        "Select the 10% World offer while booking",
        `Pay the bill by tapping / inserting Regalia Gold`,
      ],
    }));
  }

  const brand = regalia5xBrand(merchant, category);
  if (brand) {
    const headroom = Math.max(0, REGALIA_5X_CAP_SPEND_INR - (input.regalia5xMonthSpend ?? 0));
    const at5x = Math.min(amt, headroom);
    const bonusPct = rpToPct(REGALIA_BASE_RP_PER_200 * 4);
    const bonusInr = at5x * (bonusPct / 100);
    const pct = ((baseInr + bonusInr) / amt) * 100;
    out.push(mkOption(amt, {
      cardId: "hdfc_regalia_gold",
      label: at5x < amt
        ? `Regalia Gold 5X at ${brand} (5X on ${inr(at5x)} ≈ ${pct.toFixed(2)}%)`
        : `Regalia Gold 5X at ${brand} (6.25%)`,
      effectivePct: pct + (unlocks.inr / amt) * 100,
      baseRewardInr: baseInr + bonusInr,
      bonusRewardInr: unlocks.inr,
      worstCasePct: basePct,
      bestCasePct: pct * 2,
      pros: [
        `${brand} is a Regalia Gold 5X brand — 25 RP/₹200, online or in-store`,
        "Accor transfer (2:1) roughly doubles the value",
        ...unlocks.notes,
      ],
      cons: [
        at5x < amt
          ? `Only ${inr(headroom)} of this month's 5X allowance (~₹50K) is left — the rest earns 1.25%`
          : "5X bonus capped at 5,000 RP a month (~₹50K of spend)",
        "Pay with the card directly — wallet or UPI payments don't get 5X",
        "Bonus points are posted within 90 days of month-end",
      ],
      rationale: `${brand} earns 5X on Regalia Gold when paid with the card directly — about ${pct.toFixed(2)}% at SmartBuy value, ~${(pct * 2).toFixed(1)}% via Accor.`,
      steps: [`Pay ${inr(amt)} at ${brand} with Regalia Gold (not via a wallet)`, "Minimum ₹150 per transaction"],
    }));
    return out;
  }

  const sb = ch !== "offline_pos" ? regaliaSmartBuyKind(merchant, category) : null;
  if (sb) {
    const headroomRp = Math.max(0, REGALIA_SMARTBUY_BONUS_CAP_RP - (input.regaliaSmartBuyBonusRp ?? 0));
    const bonusRp = Math.min(smartBuyBonusRp(amt, sb.multiple), headroomRp);
    const bonusInr = bonusRp * pv;
    const pct = ((baseInr + bonusInr) / amt) * 100;
    const fullPct = rpToPct(REGALIA_BASE_RP_PER_200 * sb.multiple);
    const capped = pct < fullPct - 0.05;
    out.push(mkOption(amt, {
      cardId: "hdfc_regalia_gold",
      label: capped
        ? `HDFC SmartBuy → ${sb.label} on Regalia Gold (${sb.multiple}X partly capped ≈ ${pct.toFixed(2)}%)`
        : `HDFC SmartBuy → ${sb.label} on Regalia Gold (${sb.multiple}X ≈ ${fullPct.toFixed(2)}%)`,
      effectivePct: pct + (unlocks.inr / amt) * 100,
      baseRewardInr: baseInr + bonusInr,
      bonusRewardInr: unlocks.inr,
      worstCasePct: basePct,
      bestCasePct: pct * 2,
      pros: [
        `SmartBuy pays ${sb.multiple}X on ${sb.label}`,
        "Points can pay up to 70% of a later SmartBuy flight or hotel",
        ...(sb.kind === "flight" ? ["After flying, upload the boarding pass for Boarding Edge (2 free perks a quarter)"] : []),
        ...unlocks.notes,
      ],
      cons: [
        capped
          ? `Only ${headroomRp.toLocaleString("en-IN")} RP of this month's 4,000 SmartBuy bonus is left — the rest earns base`
          : "SmartBuy bonus capped at 4,000 RP a month and 2,000 a day",
        ...smartBuyCaveats,
      ],
      rationale: `Book ${sb.label} through HDFC SmartBuy with Regalia Gold for ${sb.multiple}X — about ${pct.toFixed(2)}% at ₹0.50/RP. Only worth it if SmartBuy's price is close to the cheapest direct or OTA price.`,
      steps: [
        "Open offers.smartbuy.hdfc.bank.in and log in with your HDFC mobile number",
        `Book ${merchName === "this merchant" ? sb.label : merchName} there and pay with Regalia Gold`,
        ...(sb.kind === "flight" ? ["After the flight: SmartBuy → Regalia Gold Benefits → Boarding Edge → upload boarding pass"] : []),
      ],
    }));
  }

  const vb = !sb && !brand && ch !== "offline_pos" ? smartBuyVoucherBrand(merchant, category) : null;
  if (vb) {
    const headroomRp = Math.max(0, Math.min(3000, REGALIA_SMARTBUY_BONUS_CAP_RP - (input.regaliaSmartBuyBonusRp ?? 0)));
    const fullBonus = smartBuyBonusRp(amt, 5);
    const bonusRp = Math.min(fullBonus, headroomRp, 2000);
    const feeInr = amt * (vb.feePct * 1.18) / 100;
    const earnInr = baseInr + bonusRp * pv;
    const net = earnInr - feeInr;
    const pct = (net / amt) * 100;
    if (net > baseInr) {
      out.push(mkOption(amt, {
        cardId: "hdfc_regalia_gold",
        label: `HDFC SmartBuy → ${vb.label} voucher on Regalia Gold (5X ≈ ${pct.toFixed(2)}%${vb.feePct > 0 ? " after fee" : ""})`,
        effectivePct: pct + (unlocks.inr / amt) * 100,
        baseRewardInr: net,
        bonusRewardInr: unlocks.inr,
        worstCasePct: basePct - (vb.feePct * 1.18),
        bestCasePct: pct,
        pros: [
          `5X on SmartBuy brand vouchers: ${(Math.floor(amt / 200) * REGALIA_BASE_RP_PER_200 + bonusRp).toLocaleString("en-IN")} RP ≈ ${inr(earnInr)} at ₹${pv}/RP`,
          ...(vb.feePct > 0 ? [`Minus ${vb.feePct}% + GST convenience fee (${inr(feeInr)}) — already netted`] : []),
          ...unlocks.notes,
        ],
        cons: [
          bonusRp < fullBonus
            ? `Only ${bonusRp.toLocaleString("en-IN")} of ${fullBonus.toLocaleString("en-IN")} bonus RP fit (vouchers 3,000 a month, SmartBuy 2,000 a day)`
            : "Voucher bonus capped at 3,000 RP a month (≈₹30K of vouchers) and 2,000 a day",
          `Pick the "Accelerated Rewards" listing, not "Insta Deals" (those pay base points only)`,
          "Bonus points arrive within 90 working days",
        ],
        rationale: `Buy a ${vb.label} e-voucher on HDFC SmartBuy with Regalia Gold for 5X (≈6.25% at ₹${pv}/RP${vb.feePct > 0 ? `, minus the ${vb.feePct}% + GST fee` : ""}), then pay ${merchName} with the voucher.`,
        steps: [
          "Open SmartBuy → Brand Vouchers (opens Gyftr) and log in with your HDFC mobile number",
          `Pick ${vb.label} on the Accelerated Rewards tab, voucher worth ${inr(amt)}, pay with Regalia Gold`,
          `Redeem the code at ${vb.label} checkout`,
        ],
      }));
    }
  }

  out.push(mkOption(amt, {
    cardId: "hdfc_regalia_gold",
    label: "Regalia Gold (1.25% base)",
    effectivePct: basePct + (unlocks.inr / amt) * 100,
    baseRewardInr: baseInr,
    bonusRewardInr: unlocks.inr,
    worstCasePct: rpToPct(REGALIA_BASE_RP_PER_200) * 0.7,
    bestCasePct: basePct * 2,
    pros: ["Counts toward the ₹4L fee waiver and ₹5L / ₹7.5L flight vouchers", ...unlocks.notes],
    cons: ["Only 1.25% at SmartBuy value — the card's edge is SmartBuy, 5X brands and travel perks", ...capNote],
    rationale: unlocks.inr > 0
      ? `Regalia Gold base 1.25% plus a ${inr(unlocks.inr)} unlock this spend completes.`
      : "Regalia Gold earns 5 RP/₹200 (1.25% at ₹0.50, ~2.5% via Accor) outside its 5X brands and SmartBuy.",
    steps: [`Pay ${inr(amt)} with Regalia Gold`],
  }));
  return out;
}

function cardForexPct(cardId: string): number {
  if (
    cardId === "upi" ||
    cardId === "cash" ||
    cardId === "giftcard" ||
    cardId === "amazon_pay_balance"
  ) {
    return 0;
  }
  return getCardById(cardId)?.forexPct ?? 0;
}

/**
 * On foreign-currency txns, net each route as rewards − forex markup.
 * Zero-markup cards (Scapia, and IDFC since 9 Sep 2026) keep their gross return;
 * Scapia also keeps lounge-progress soft value while the unlock is open.
 */
function applyForexNetting(options: RouteOption[], amt: number): void {
  if (amt < 1) return;
  for (const o of options) {
    if (/net after .*forex/i.test(o.label)) continue;
    if (o.cons.some((c) => /forex markup .*netted/i.test(c))) continue;
    const fx = cardForexPct(o.cardId);
    if (fx <= 0) {
      // Credit every zero-markup card, not just Scapia — IDFC joined them on 9 Sep 2026.
      // Guarded on the id being a real card so "upi"/"cash"/"giftcard" routes, which also
      // report 0%, don't claim a forex perk they don't have.
      if (getCardById(o.cardId) && !o.pros.some((p) => /0%\s*forex/i.test(p))) {
        o.pros = ["0% forex markup — no currency conversion fee", ...o.pros];
      }
      continue;
    }
    // Live+ stopped earning on international spends on 26 Jul 2026, the same day the
    // markup dropped to 1.99% — HSBC traded one for the other. Zero the base so the row
    // isn't credited 1.5% it won't receive; milestone bonuses still count, since those
    // track spend rather than category earn.
    if (o.cardId === "hsbc_live_plus" && o.baseRewardInr > 0) {
      o.baseRewardInr = 0;
      o.cons = [...o.cons, "No cashback at all on international spends since 26 Jul 2026"];
    }
    const fxGst = fx * 1.18;
    const fee = amt * (fxGst / 100);
    const gross = o.baseRewardInr + o.bonusRewardInr;
    o.totalRewardInr = gross - fee;
    o.effectivePct = (o.totalRewardInr / amt) * 100;
    if (o.worstCasePct != null) o.worstCasePct -= fxGst;
    if (o.bestCasePct != null) o.bestCasePct -= fxGst;
    o.cons = [
      ...o.cons,
      `Forex markup ${fx}% + 18% GST (−${inr(fee)}) netted into return`,
    ];
    o.label = `${o.label} · net after ${fx}% forex + GST`;
    if (o.totalRewardInr < 0) {
      o.pros = [
        ...o.pros,
        `Net negative after forex — rewards (${inr(gross)}) < markup (${inr(fee)})`,
      ];
    }
  }
}

/**
 * Visa Power Travel on foreign spends with a Visa card: 0.5% always, +10% for an in-person
 * phone tap, and a paced share of the ₹10K Jetsetter bonus (20 txns + ₹1L on one card).
 */
function applyVisaPowerTravel(options: RouteOption[], input: RecommendInput, amt: number): void {
  const todayStr = input.today ?? todayLocal();
  if (amt < 1 || !visaPtActive(todayStr)) return;
  const today = parseToday(input);
  const inPerson = input.channel === "offline_pos";
  for (const o of options) {
    if (!isVisaCard(o.cardId) || /Visa Power Travel/.test(o.label)) continue;
    const prog = input.visaPt?.[o.cardId] ?? { txns: 0, spend: 0 };
    const base = (amt * VISA_PT_BASE_PCT) / 100;
    const tap = inPerson ? (amt * VISA_PT_TAP_PCT) / 100 : 0;
    let jet = 0;
    let jetNote = "";
    if (prog.txns < VISA_PT_JETSETTER_TXNS || prog.spend < VISA_PT_JETSETTER_SPEND) {
      const share = thresholdShare(prog.spend, amt, VISA_PT_JETSETTER_SPEND, VISA_PT_JETSETTER_INR,
        new Date(`${VISA_PT_START}T00:00:00`), new Date(`${VISA_PT_END}T23:59:00`), today);
      const txnsAfter = Math.min(VISA_PT_JETSETTER_TXNS, prog.txns + 1);
      jet = share.reachable ? share.inr : 0;
      jetNote = `Jetsetter ₹10K: ${txnsAfter}/20 txns, ${inr(prog.spend + amt)} / ₹1L on this card` +
        (jet > 0 ? ` → +${inr(jet)} share` : " — off pace by 31 Jan, not counted");
    }
    const add = base + tap + jet;
    o.bonusRewardInr += add;
    o.totalRewardInr += add;
    o.effectivePct = (o.totalRewardInr / amt) * 100;
    if (o.bestCasePct != null) o.bestCasePct += ((base + (amt * VISA_PT_TAP_PCT) / 100) / amt) * 100;
    if (o.worstCasePct != null) o.worstCasePct += VISA_PT_BASE_PCT;
    o.label = `${o.label} + Visa Power Travel${inPerson ? " (tap via Google Pay)" : ""}`;
    o.pros = [
      ...o.pros,
      `Visa Power Travel: +0.5% (${inr(base)})${inPerson ? ` + 10% for tapping your phone (${inr(tap)})` : ""}`,
      ...(jetNote ? [jetNote] : []),
    ];
    o.cons = [
      ...o.cons,
      inPerson
        ? "The 10% needs a phone tap via Google Pay / Samsung Pay / Apple Pay / CRED / PhonePe — a physical card tap gets only 0.5%"
        : "In person abroad? Tap your phone via Google Pay for +10%",
      "Card must be registered on visapowertravel.com · ends 31 Jan 2027 or when Visa's stock runs out",
    ];
    if (inPerson) o.steps = [...o.steps, "Pay by tapping your phone (Google Pay / Apple Pay / CRED / PhonePe) with this card"];
  }
}

/**
 * THE ENGINE: builds candidate RouteOptions, scores each by total ₹ return
 * (base reward + milestone/welcome marginal value), filters infeasible ones,
 * and returns the best + ranked alternatives.
 */
export function recommend(input: RecommendInput): RecommendationResult {
  const merchant = (input.merchant || "").toLowerCase().trim();
  const cat = (input.category || "").toLowerCase().trim();
  const amt = input.amount;
  const isForeign = input.isForeign || input.channel === "foreign";
  const ckOverride = input.cashkaroPctOverride && input.cashkaroPctOverride > 0 ? input.cashkaroPctOverride : undefined;
  const ck = ckOverride != null
    ? { mid: ckOverride, min: ckOverride, max: ckOverride, zone: "reliable" as const }
    : ckRange(input.merchant, input.category);
  const apBal = input.amazonPayBalance ?? 0;
  const prime = input.primeMember !== false;

  const options: RouteOption[] = [];

  const add = (o: Partial<RouteOption> & { cardId: string; label: string; effectivePct: number }) => {
    const base = (o.baseRewardInr ?? amt * (o.effectivePct / 100));
    const bonus = o.bonusRewardInr ?? 0;
    options.push({
      cardId: o.cardId,
      label: o.label,
      effectivePct: o.effectivePct,
      baseRewardInr: base,
      bonusRewardInr: bonus,
      totalRewardInr: base + bonus,
      feasible: o.feasible ?? true,
      feasibilityNote: o.feasibilityNote,
      pros: o.pros ?? [],
      cons: o.cons ?? [],
      cashkaroSuggested: o.cashkaroSuggested ?? false,
      worstCasePct: o.worstCasePct ?? o.effectivePct,
      bestCasePct: o.bestCasePct ?? o.effectivePct,
      steps: o.steps ?? [],
      rationale: o.rationale ?? "",
      ifCardNotAllowed: o.ifCardNotAllowed,
    });
  };

  // ============ HARD-ROUTED CATEGORIES (channel/MCC forces the card) ============

  // --- UPI rail (merchant VPA / QR) — only RuPay CC variants can pay ---
  if (input.channel === "upi") {
    const merchCat = `${input.merchant || ""} ${input.category || ""}`.toLowerCase();
    const kiwiQr =
      /kiwi|upi \(kiwi|qr|scan/.test(merchCat) ||
      /\bkiwi\b|\bqr\b|\bscan\b/i.test(input.merchant || "");
    const merchantVpa = /upi \(merchant|vpa|upi payment|upi id|merchant upi/i.test(merchCat) ||
      /@ok|@ybl|@paytm|@ibl|@axl/i.test(input.merchant || "");
    const isRide = /ride|cab|uber|ola|rapido/.test(merchCat);
    const isDiningOrKirana = /dining|restaurant|grocer|kirana/.test(merchCat);

    // Rides / cab apps → Kiwi (or bank UPI). Don't push IDFC BluChips as primary.
    if (isRide) {
      options.push(buildKiwiOption(input, amt));
      add({
        cardId: "upi",
        label: "Normal UPI (PhonePe / GPay bank account) — 0%",
        effectivePct: 0,
        baseRewardInr: 0,
        pros: ["Works in Uber/Ola in-app UPI"],
        cons: ["No card rewards"],
        rationale: "Ride apps: Kiwi if the flow is QR/CC-UPI; otherwise bank UPI. Amex/Visa/MC can't pay UPI.",
        steps: [`Pay ${inr(amt)} via the ride app UPI / PhonePe / GPay`],
      });
      return finalize(options, input, amt, isForeign, ck);
    }

    // IDFC Indigo RuPay — pays merchant UPI IDs; earns 0.5 BluChip/₹100 ≈ 0.225%
    // Skip as primary noise on dining/kirana QR (Kiwi 2% wins) unless amount is large merchant VPA.
    if (!isDiningOrKirana || merchantVpa) {
      const idfcUpiPct = 0.5 * 0.45;
      const idfcInr = amt * (idfcUpiPct / 100);
      add({
        cardId: "idfc_indigo",
        label: "IDFC Indigo RuPay UPI (0.5 BluChip/₹100)",
        effectivePct: idfcUpiPct,
        baseRewardInr: idfcInr,
        worstCasePct: idfcUpiPct,
        bestCasePct: idfcUpiPct,
        pros: [
          "RuPay CC on UPI — works for merchant UPI IDs / many QR apps",
          "Earns BluChips (travel-locked to IndiGo) — better than bank UPI at 0%",
          "Same combined limit as your IDFC Mastercard",
        ],
        cons: [
          "Only ~0.23% value — thin vs Kiwi 2% on a QR you can scan in the Kiwi app",
          "BluChips redeemable only on IndiGo flights",
        ],
        rationale: merchantVpa || !kiwiQr
          ? "Merchant UPI / VPA: pay with IDFC RuPay (not Amex/Visa/MC). Kiwi 2% only applies when you scan the QR inside the Kiwi app — a plain YES Bank CC UPI path without Kiwi earns nothing useful."
          : "IDFC RuPay UPI backup if you prefer BluChips over Kiwi cashback.",
        steps: [
          "Open PhonePe / GPay / BHIM / bank UPI and select IDFC Indigo RuPay credit card",
          "Pay the merchant UPI ID / QR",
          `Expect ~${idfcUpiPct.toFixed(2)}% as BluChips (~${inr(idfcInr)})`,
        ],
      });
    }
    // Kiwi QR scan & pay — full 2% when QR/scan/dining-stall/kirana context.
    // Typed merchant UPI ID / "upi payment": linking YES Bank in PhonePe ≠ Kiwi earn → prefer IDFC RuPay.
    options.push(buildKiwiOption(input, amt));
    const demoteKiwiForVpa =
      !kiwiQr &&
      (merchantVpa || /upi \(merchant|merchant \/ vpa|upi payment|upi id/i.test(merchCat)) &&
      !/dining|restaurant|grocer|kirana/i.test(merchCat);
    if (demoteKiwiForVpa) {
      const kiwi = options[options.length - 1];
      if (kiwi.cardId === "yes_kiwi") {
        kiwi.label = "Kiwi QR scan & pay (~2%) — only if merchant has a QR in Kiwi app";
        kiwi.effectivePct = Math.min(kiwi.effectivePct, 0.15);
        kiwi.totalRewardInr = amt * (kiwi.effectivePct / 100);
        kiwi.baseRewardInr = kiwi.totalRewardInr;
        kiwi.bestCasePct = amt >= 500 ? 2 : 0;
        kiwi.pros = [
          ...kiwi.pros,
          "Full ~2% only if you open the Kiwi app and scan their QR",
        ];
        kiwi.cons = [
          ...kiwi.cons,
          "Typed merchant UPI ID in PhonePe/GPay with YES Bank CC ≠ Kiwi cashback — use IDFC RuPay instead",
        ];
        kiwi.rationale =
          "Kiwi rewards need a Kiwi-app QR scan. For a typed UPI ID, pay with IDFC Indigo RuPay (BluChips) — not Amex/Visa/MC.";
      }
    } else if (!kiwiQr) {
      const kiwi = options[options.length - 1];
      if (kiwi.cardId === "yes_kiwi" && kiwi.effectivePct > 0) {
        kiwi.pros = [
          ...kiwi.pros,
          "Scan the merchant QR inside the Kiwi app (not PhonePe + YES Bank alone)",
        ];
      }
    }

    add({
      cardId: "upi",
      label: "Normal UPI (PhonePe / GPay bank account) — 0%",
      effectivePct: 0,
      baseRewardInr: 0,
      pros: ["Works everywhere"],
      cons: ["No card rewards"],
      rationale: "Bank UPI earns nothing — only use if RuPay CC UPI is declined.",
      steps: [`Pay ${inr(amt)} via PhonePe / GPay from a savings account`],
    });

    // Dining/kirana tagged as UPI: surface Live+ POS as infeasible secondary (card machine may exist).
    if (cat.includes("dining") || cat.includes("restaurant") || cat.includes("grocer")) {
      const lp = buildLivePlusOption(amt, cat.includes("grocer") ? "grocery" : "dining", input);
      lp.feasible = false;
      lp.feasibilityNote = "You tagged UPI — Live+ 10% only if they also have a card POS";
      options.push(lp);
    }

    return finalize(options, input, amt, isForeign, ck);
  }

  // --- UPI normal (no card rewards) ---
  if (input.channel === "upi_normal") {
    return finalize([{
      cardId: "yes_kiwi",
      label: "Switch to Kiwi UPI (2%) — or PhonePe/GPay = 0%",
      effectivePct: 2.0,
      baseRewardInr: amt >= 500 ? amt * 0.02 : 0,
      bonusRewardInr: 0,
      totalRewardInr: amt >= 500 ? amt * 0.02 : 0,
      feasible: true,
      pros: ["Same UPI QR, 2% via Kiwi credit-card UPI", "Builds Kiwi Neon milestone progress"],
      cons: amt < 500 ? ["Below ₹500 → no Kiwi cashback; just use PhonePe/GPay"] : [],
      cashkaroSuggested: false,
      worstCasePct: 0,
      bestCasePct: 5,
      steps: amt >= 500
        ? ["Open the Kiwi app", "Scan the same UPI QR", `Pay ${inr(amt)} via Kiwi (CC-UPI)`, "Earn 2% (1 Kiwi = ₹0.25, cashable)"]
        : ["Pay via PhonePe / GPay (amount < ₹500, Kiwi cashback won't apply)"],
      rationale: "Normal UPI earns nothing. Kiwi turns the same scan into a 2% cashback transaction.",
    }], input, amt, isForeign, ck);
  }

  // --- Foreign currency → net rewards after each card's forex markup ---
  if (isForeign) {
    const ckUsable = ck && ck.zone !== "na";
    // Scapia: 0% forex, 0 coins on forex MCC → base net 0. While lounge unlock is open,
    // credit soft lounge value so BOB's ~1.75% net doesn't outrank the privilege path.
    const lounge = scapiaLoungeProgressBonus(input, input.scapiaMonthlySpend ?? 0, amt);
    const scapiaCk = ckUsable ? amt * (ck!.mid / 100) * 0.7 : 0;
    const scapiaBonus = (lounge?.inr ?? 0);
    const scapiaTotal = scapiaCk + scapiaBonus;
    add({
      cardId: "scapia",
      label: lounge
        ? lounge.completes
          ? ckUsable
            ? "Scapia (0% forex) + lounge unlock + Cashkaro"
            : "Scapia (0% forex) + lounge unlock"
          : ckUsable
            ? "Scapia (0% forex) + lounge progress + Cashkaro"
            : "Scapia (0% forex) + lounge progress"
        : ckUsable
          ? "Scapia (0% forex) + Cashkaro"
          : "Scapia (0% forex)",
      effectivePct: (scapiaTotal / amt) * 100,
      baseRewardInr: scapiaCk,
      bonusRewardInr: scapiaBonus,
      worstCasePct: 0,
      bestCasePct: ckUsable ? ck!.max + (scapiaBonus / amt) * 100 : (scapiaBonus / amt) * 100,
      cashkaroSuggested: !!ckUsable,
      pros: [
        "0% forex markup — no conversion fee on non-INR",
        ...(lounge
          ? [
              lounge.completes
                ? `Hits Scapia ₹${SCAPIA_LOUNGE_MONTH_INR / 1000}k billing-cycle gate (privileges on next statement)`
                : `Counts toward Scapia ₹${SCAPIA_LOUNGE_MONTH_INR / 1000}k billing-cycle lounge gate (25→24)`,
            ]
          : ["Best default abroad unless another card's rewards clearly beat its forex fee"]),
      ],
      cons: [
        "Scapia earns no coins on forex spends (excluded) — value is avoided markup" +
          (lounge ? " + lounge progress" : ""),
        lounge
          ? `Lounge soft-valued at ~${inr(lounge.inr)} so thin forex yields don't outrank it`
          : `Maintain ≥₹${SCAPIA_LOUNGE_MONTH_INR / 1000}K/mo for lounge`,
      ],
      rationale: lounge
        ? `${lounge.note}. Prefer this over BOB's ~1.75% net forex while the ₹20k cycle gate is open — 0% markup + privilege path beats petty RP.`
        : "Scapia charges 0% forex but earns no coins on forex spends, so its value is purely the avoided markup. IDFC is also 0% forex since 9 Sep 2026 and still earns BluChips, so it now beats Scapia on pure yield abroad. Remaining cards are scored as rewards − markup (Amex 3.5%, Live+ 1.99%, BOB 2%).",
      steps: [
        ckUsable ? "If on Cashkaro (Booking/Agoda), open via Cashkaro first" : `Pay with Scapia at the foreign merchant / POS`,
        "Scapia charges 0% forex markup",
        ...(lounge
          ? [
              lounge.completes
                ? "This spend unlocks lounge / airport dining-spa — claim in the Scapia app"
                : `After this: ~${inr(Math.min(lounge.after, SCAPIA_LOUNGE_MONTH_INR))} / ${inr(SCAPIA_LOUNGE_MONTH_INR)} toward lounge`,
            ]
          : ["See Network perks → Visa Infinite Meet & Greet if you still need $1k intl POS on Live+ or BOB"]),
      ],
    });

    // IDFC — zero forex since 9 Sep 2026, so BluChips are kept whole (nothing to net off).
    {
      const mb = annualMilestoneBonus("idfc_indigo", input, amt);
      const mbUse = mb && mb.kind === "completing" ? mb : null;
      const chips = idfcIntlChipsPer100(input);
      const basePct = idfcIntlPct(input);
      const preCut = chips === 3;
      const bonus = mbUse?.inr ?? 0;
      add({
        cardId: "idfc_indigo",
        label: mbUse
          ? milestoneCompletesLabel("IDFC Indigo", mbUse)
          : `IDFC Indigo (0% forex + ${chips} BluChip${chips === 1 ? "" : "s"}/₹100)`,
        effectivePct: basePct + (bonus / amt) * 100,
        baseRewardInr: amt * (basePct / 100),
        bonusRewardInr: bonus,
        worstCasePct: basePct,
        bestCasePct: basePct + (bonus / amt) * 100,
        pros: [
          mbUse?.note ?? `~${basePct.toFixed(2)}% as BluChips, kept whole — no markup to net off`,
          "0% forex markup on all international spends (from 9 Sep 2026)",
          ...(preCut
            ? [`Still earning 3 BluChips/₹100 abroad — drops to 1 on ${IDFC_INTL_EARN_CUT_DATE}`]
            : []),
        ],
        cons: [
          "BluChips travel-locked to IndiGo (min 500, 24-mo validity)",
          ...(preCut ? [] : [`International earn cut to 1 BluChip/₹100 on ${IDFC_INTL_EARN_CUT_DATE}`]),
        ],
        rationale: mbUse
          ? `${mbUse.note} Abroad: zero forex, so the full BluChip value is the net.`
          : preCut
            ? `IDFC dropped its 1.49% markup on 9 Sep 2026 while still paying 3 BluChips/₹100 abroad — ~${basePct.toFixed(2)}% net with no fee. That combination ends ${IDFC_INTL_EARN_CUT_DATE}, when the intl earn falls to 1 chip/₹100 (~0.45%).`
            : `Zero forex, but international earn is now 1 BluChip/₹100 (~${basePct.toFixed(2)}%). Fee-free and travel-locked — compare against BOB's 5× intl net of its 2% markup.`,
        steps: [
          "Pay with IDFC Indigo Mastercard (not RuPay) abroad",
          "No markup is charged — the BluChips are the whole return",
        ],
      });
    }

    // BOB — 5× international, but only up to the cycle cap; spend beyond it earns 1×.
    // Blending matters abroad in a way it doesn't domestically: once the accelerator is
    // exhausted the diluted earn drops under the 2% markup that finalize() nets off, so a
    // large foreign spend on BOB is actually loss-making. A flat 3.75% hid that.
    {
      const headroom = Math.max(0, BOB_5X_CAP_SPEND_INR - (input.bobCycleSpend5x ?? 0));
      const at5x = Math.min(amt, headroom);
      const at1x = amt - at5x;
      const gross = (bob5xPct(input, amt) / 100) * amt;
      const grossPct = (gross / amt) * 100;
      const capped = at1x > 0;
      add({
        cardId: "bob_eterna",
        label: capped
          ? `BOB Eterna international (5× on ${inr(at5x)}, 1× beyond ≈ ${grossPct.toFixed(2)}%)`
          : "BOB Eterna 5× international (~3.75%)",
        effectivePct: grossPct,
        baseRewardInr: gross,
        worstCasePct: 0.75,
        bestCasePct: grossPct,
        pros: ["5× on international POS when it codes correctly"],
        cons: [
          "2% forex markup",
          capped
            ? `Only ${inr(headroom)} of 5× headroom left this cycle — ${inr(at1x)} of this spend earns just 1× (0.75%)`
            : `5× cap 5,000 RP/cycle (~${inr(BOB_5X_CAP_SPEND_INR)} spend)`,
          ...(lounge ? ["Behind Scapia while lounge unlock is open — a thin net is petty vs the privilege"] : []),
        ],
        rationale: capped
          ? `Only ${inr(at5x)} of this spend gets 5×; the remaining ${inr(at1x)} earns 1×, so the blend is ~${grossPct.toFixed(2)}% before the 2% markup. On a spend this size BOB is worse abroad than a 0% forex card.`
          : "BOB intl 5× minus 2% forex nets ~1.75% — worth it only inside the 5× cap, and now competing with IDFC at 0% forex.",
        steps: ["Pay with BOB Eterna abroad", "Net after 2% forex is what counts"],
      });
    }

    return finalize(options, input, amt, isForeign, ck);
  }

  // --- Offline hotel checkout / front-desk bill (POS lodging, not OTA) ---
  if (
    input.channel === "offline_pos" &&
    !/dining|restaurant|buffet|food|meal|cafe/.test(cat) &&
    (/hotel checkout|checkout \(offline\)/.test(cat) ||
      (/\bhotel\b/.test(`${cat} ${merchant}`) && /\b(offline|checkout|bill|folio|front\s*desk)\b/.test(`${cat} ${merchant}`) && !/\b(food|buffet|dining|restaurant|meal)\b/.test(merchant)))
  ) {
    // Lodging POS: Live+ is only ~1.5% on hotel MCC — Amex PT milestone / BOB travel often win.
    const mb = !amexExcluded(input.category || "")
      ? annualMilestoneBonus("amex_plat_travel", input, amt)
      : null;
    if (mb) {
      const ptSpend = input.ptccEligibleSpend ?? 0;
      const near = ptSpend >= 350000 || mb.kind === "completing" || mb.kind === "close";
      add({
        cardId: "amex_plat_travel",
        label:
          mb.kind === "completing"
            ? milestoneCompletesLabel("Amex PT POS", mb)
            : near
              ? `Amex PT POS — near ${inr(mb.threshold)} milestone`
              : `Amex PT POS — build ${inr(mb.threshold)} milestone`,
        effectivePct: 1.0 + (mb.inr / amt) * 100,
        baseRewardInr: amt * 0.01,
        bonusRewardInr: mb.inr,
        worstCasePct: 1.0,
        bestCasePct: 1.0 + (mb.inr / amt) * 100,
        pros: [mb.note, "Swipe / tap at hotel front desk (offline POS — not an OTA booking)"],
        cons: ["Hotel must accept Amex on POS", "Not for online Agoda/MMT checkout"],
        rationale: `Offline hotel checkout bill — card POS at property. ${mb.note}`,
        steps: [
          "At hotel reception / checkout, ask for card POS (not UPI-only)",
          `Pay ${inr(amt)} with Amex PT`,
          `Builds toward ${inr(mb.threshold)}`,
        ],
      });
    }
    add({
      cardId: "bob_eterna",
      label: "BOB Eterna POS (~0.75%–3.75% if travel MCC)",
      effectivePct: bob5xPct(input, amt),
      worstCasePct: 0.75,
      bestCasePct: 3.75,
      pros: ["Often codes as travel / hotel MCC → 5×", "Widely accepted Visa"],
      cons: ["5× cap 5,000 RP/cycle", "Confirm MCC with bill"],
      rationale: "Offline hotel stay settlement — swipe BOB if Amex declined or you prefer Visa.",
      steps: ["Swipe / tap BOB Eterna at front desk"],
    });
    add({
      cardId: "hsbc_live_plus",
      label: "HSBC Live+ hotel POS (~1.5% base — not 10% dining)",
      effectivePct: 1.5,
      pros: ["Works if Amex/BOB declined"],
      cons: ["Hotel lodging is NOT Live+ 10% dining/shopping — ~1.5% only"],
      rationale: "Live+ accelerated 10% does not apply to hotel room bills — only ~1.5% base.",
      steps: ["Swipe Live+ only as backup"],
    });
    options.push(buildKiwiOption({ ...input, channel: "upi" }, amt));
    const kiwi = options[options.length - 1];
    if (kiwi.cardId === "yes_kiwi") {
      kiwi.feasible = false;
      kiwi.feasibilityNote = "Fallback if front desk is UPI-QR only (no card POS)";
      kiwi.label = "If no card POS → Kiwi UPI scan (~2%)";
    }
    return finalize(options, input, amt, isForeign, ck);
  }

  // --- Travel bookings (hotel / flight / bus / train) — exhaust Amazon + OTA + Scapia ---
  {
    const kind = travelKindOf(cat, merchant);
    const isIndiGo = cat.includes("indigo") || (merchant.includes("indigo") && !merchant.includes("amazon"));
    // Car rental / Avis — Visa Infinite portal (not OTA travelKind)
    if (/avis|\bcar\s*rental\b|\bhire\s*car\b/.test(`${cat} ${merchant}`)) {
      addVisaInfiniteBenefitRoutes("car", input, amt, add, `${merchant} ${cat}`);
      return finalize(options, input, amt, isForeign, ck);
    }
    if (/sephora/.test(`${cat} ${merchant}`)) {
      addVisaInfiniteBenefitRoutes("shopping", input, amt, add, `${merchant} ${cat}`);
      // Also rank plain Live+ shopping + Cashkaro (don't Visa-only finalize).
      {
        const ckInr = ck && ck.zone === "reliable" ? amt * (ck.mid / 100) * 0.85 : 0;
        options.push(buildLivePlusOption(amt, "shopping", input, {
          cashkaroInr: ckInr,
          cashkaroNote: ckInr > 0 ? `Cashkaro ~${ck!.mid}%` : undefined,
        }));
      }
      return finalize(options, input, amt, isForeign, ck);
    }
    if (/ajio/.test(`${cat} ${merchant}`)) {
      addVisaInfiniteBenefitRoutes("shopping", input, amt, add, `${merchant} ${cat}`);
      {
        const ckInr = ck && ck.zone === "reliable" ? amt * (ck.mid / 100) * 0.85 : 0;
        options.push(buildLivePlusOption(amt, "shopping", input, {
          cashkaroInr: ckInr,
          cashkaroNote: ckInr > 0 ? `Cashkaro ~${ck!.mid}%` : undefined,
        }));
        if (ck && ck.zone === "reliable") {
          add({
            cardId: "bob_eterna",
            label: "Cashkaro → BOB Eterna 5× online (3.75%)",
            effectivePct: bob5xPct(input, amt) + ck.mid * 0.85,
            cashkaroSuggested: true,
            pros: ["BOB 5× online + Cashkaro"],
            cons: ["Worse than Live+ 10% when accel headroom remains"],
            rationale: "Backup if Live+ shopping cap is full.",
            steps: ["Cashkaro → Ajio", "Pay with BOB Eterna"],
          });
        }
      }
      return finalize(options, input, amt, isForeign, ck);
    }
    if (/tattva/.test(`${cat} ${merchant}`)) {
      addVisaInfiniteBenefitRoutes("spa", input, amt, add, `${merchant} ${cat}`);
      return finalize(options, input, amt, isForeign, ck);
    }
    if (/district\s*play|pickleball|padel/.test(`${cat} ${merchant}`)) {
      addVisaInfiniteBenefitRoutes("sports", input, amt, add, `${merchant} ${cat}`);
      return finalize(options, input, amt, isForeign, ck);
    }
    if (isIndiGo) {
      const voucher = Math.max(0, input.indigoBluChipVoucherInr ?? 0);
      const voucherApplied = Math.min(voucher, amt);
      const bluchipInr = amt * 0.099;
      add({
        cardId: "idfc_indigo",
        label:
          voucherApplied > 0
            ? `IDFC Indigo via IndiGo app (BluChips + ${inr(voucherApplied)} voucher)`
            : "IDFC Indigo via IndiGo app (up to 22 BluChips/₹100)",
        effectivePct: ((bluchipInr + voucherApplied) / amt) * 100,
        baseRewardInr: bluchipInr,
        bonusRewardInr: voucherApplied,
        bestCasePct: ((bluchipInr + voucherApplied) / amt) * 100,
        worstCasePct: 6 * 0.45,
        pros: [
          "Up to 22 BluChips/₹100 (6 card + up to 16 IndiGo tier) ≈ 9.9% at ₹0.45/BluChip",
          voucherApplied > 0
            ? `Applies your IndiGo BluChip voucher −${inr(voucherApplied)} at checkout`
            : "Optional: enter a BluChip voucher ₹ (e.g. 5k milestone voucher) to re-rank",
        ],
        cons: ["Must book on IndiGo app/site directly", "BluChips redeemable only on IndiGo one-way flights (base fare+fuel)"],
        rationale:
          voucherApplied > 0
            ? `IndiGo direct + IDFC BluChips plus voucher ${inr(voucherApplied)} off the payable.`
            : "IndiGo direct + IDFC is usually the best flight route you hold — still compare Amazon 5% if IndiGo fare is worse on Amazon.",
        steps: [
          "Open IndiGo (6E) app",
          "Select flight",
          voucherApplied > 0 ? `Apply BluChip voucher (~${inr(voucherApplied)})` : "Apply BluChip voucher if you have one",
          "Pay with IDFC Indigo card",
          "Earn up to 22 BluChips/₹100",
        ],
      });
      addExhaustiveTravelRoutes("flight", input, amt, add, ckOverride);
      return finalize(options, input, amt, isForeign, ck);
    }
    if (kind) {
      addExhaustiveTravelRoutes(kind, input, amt, add, ckOverride);
      return finalize(options, input, amt, isForeign, ck);
    }
  }

  // (UPI rail handled early above — IDFC RuPay + Kiwi + bank UPI)

  // ============ UTILITIES (electricity / mobile / broadband / TV / gas / water) ============
  {
  const utilText = `${cat} ${merchant}`.toLowerCase();
  if (
    utilText.includes("utility") || utilText.includes("electric") || utilText.includes("mobile") ||
    utilText.includes("recharge") || utilText.includes("broadband") || utilText.includes("tv") ||
    utilText.includes("gas") || utilText.includes("water") || utilText.includes("dth") ||
    utilText.includes("bbps")
  ) {
    // Live+ 10% on utilities (from 26 Jul 2026) — primary bills card; pay biller DIRECT (not Amazon).
    options.push(buildLivePlusOption(amt, "utility", input));

    // Overflow after Live+ cap: Amazon Pay ICICI via Amazon bill-pay = 2%
    {
      const ckAmz = amazonPlatformCashkaro(cat, amt, ckOverride);
      const ckInr = ckAmz?.inr ?? 0;
      const baseCash = amt * 0.02;
      add({
        cardId: "amazon_pay_icici",
        label: ckInr > 0 ? "Cashkaro → Amazon Pay ICICI bill-pay (2% + Cashkaro) — after Live+ cap" : "Amazon Pay ICICI via Amazon bill-pay (2%) — after Live+ cap",
        effectivePct: ((baseCash + ckInr) / amt) * 100,
        baseRewardInr: baseCash + ckInr,
        cashkaroSuggested: !!ckAmz,
        worstCasePct: 2.0,
        pros: [`2% on bills/recharges via Amazon.in${ckInr > 0 ? ` + Cashkaro ${inr(ckInr)}` : ""}`, "Use when Live+ ₹1,200/mo accelerated cap is already full"],
        cons: ["Only 2% vs Live+ 10%", "1% fee if a single utility txn > ₹50K", "Pay with the CARD (not balance) so Cashkaro tracks"],
        rationale: `After Live+'s shared 10% cap is exhausted, Amazon Pay ICICI at 2% via Amazon bills is the held overflow route${ckInr > 0 ? ` (+ Cashkaro ${inr(ckInr)})` : ""}.`,
        steps: [
          ckInr > 0 ? "Open Cashkaro → Amazon → Recharge & Bills link first" : "Open Amazon.in → Amazon Pay → Recharges & Bills",
          `Select the biller, enter ${inr(amt)}`,
          "Pay with the Amazon Pay ICICI card (not balance)",
          `2% (${inr(baseCash)})${ckInr > 0 ? ` + Cashkaro ${inr(ckInr)}` : ""} credited`,
        ],
      });
    }

    // Spend down Amazon Pay balance (sunk gift-card money)
    if (apBal >= 100) {
      const used = Math.min(apBal, amt);
      add({
        cardId: "amazon_pay_icici",
        label: `Use idle Amazon Pay balance (${inr(used)})`,
        effectivePct: 0,
        baseRewardInr: 0,
        pros: [`Clears ${inr(used)} of idle Amazon Pay balance`, "No fee"],
        cons: ["Earns 0% — only to drain leftover balance", apBal < amt ? `Covers only ${inr(used)}; pay rest with Live+` : "Fully covers this bill"],
        rationale: `Your ${inr(apBal)} Amazon Pay balance is sunk gift-card money earning nothing. Spending it on a recharge clears idle balance but earns no new reward.`,
        steps: [
          "Open Amazon.in → Recharges & Bills",
          `Apply Amazon Pay balance (${inr(used)})`,
          apBal < amt ? `Pay remaining ${inr(amt - used)} with HSBC Live+ (10%)` : "Done — fully covered by balance",
        ],
      });
    }

    // BOB — welcome push / base
    {
      const bobWelcome = bobWelcomeBonus(input, amt);
      const bobBase = amt * 0.0075;
      add({
        cardId: "bob_eterna",
        label: bobWelcome ? "BOB Eterna (welcome push to ₹50K)" : "BOB Eterna (base 0.75%)",
        effectivePct: 0.75 + (bobWelcome ? (bobWelcome.inr / amt) * 100 : 0),
        baseRewardInr: bobBase,
        bonusRewardInr: bobWelcome?.inr ?? 0,
        pros: bobWelcome
          ? [bobWelcome.note, "Every rupee counts toward ₹50K welcome (₹2,500)"]
          : ["Telecom earns base RP from 1 Apr 2026"],
        cons: ["Base rate only 0.75% on utilities", !bobWelcome ? "Welcome window already closed/met" : "", "Worse than Live+ 10%"],
        rationale: bobWelcome
          ? `Inside BOB 60-day welcome — ${bobWelcome.note} Prefer Live+ for yield unless you specifically need welcome volume.`
          : "BOB base 0.75% on utilities — Live+ 10% wins unless cap is full.",
        steps: ["Open biller app / BBPS", `Pay ${inr(amt)} with BOB Eterna`],
      });
    }

    const goldBonus = goldMilestoneBonus(input, amt);
    add({
      cardId: "amex_gold",
      label: goldBonus ? `Amex Gold (${AMEX_BASE_PCT.toFixed(2)}% + fills 6-txn milestone)` : `Amex Gold (${AMEX_BASE_PCT.toFixed(2)}%, milestone N/A)`,
      effectivePct: AMEX_BASE_PCT + (goldBonus ? (goldBonus.inr / amt) * 100 : 0),
      baseRewardInr: amt * AMEX_BASE_PCT / 100,
      bonusRewardInr: goldBonus?.inr ?? 0,
      pros: [`1 MR/₹50 = ${AMEX_BASE_PCT.toFixed(2)}% on utilities (Gold only; capped 10,000 MR/month)`, ...(goldBonus ? [goldBonus.note] : [])],
      cons: amt < 1000
        ? ["< ₹1,000 → does NOT count toward the 6-txn milestone"]
        : goldBonus ? ["Worse yield than Live+ 10%"] : ["Monthly 6-txn milestone already hit"],
      rationale: amt < 1000
        ? `Amex Gold earns 1% on utilities, but ₹${Math.round(amt)} is below the ₹1,000 minimum for the 6-txn milestone.`
        : "Prefer Live+ 10% for utilities; use Gold only if you still need a ≥₹1k milestone txn this month.",
      steps: ["Open biller app", `Pay ${inr(amt)} with Amex Gold`],
    });

    return finalize(options, input, amt, isForeign, ck);
  }
  }

  // ============ FUEL ============
  if (cat.includes("fuel") || cat.includes("petrol") || cat.includes("diesel")) {
    add({
      cardId: "upi",
      label: "Debit / cash / PhonePe UPI — fuel earns ~0% on every card",
      effectivePct: 0,
      baseRewardInr: 0,
      pros: ["Avoids pointless CC friction", "Kiwi / Scapia / BOB all exclude fuel from rewards"],
      cons: ["No reward anywhere worth chasing"],
      rationale: "Fuel MCCs earn nothing on Kiwi (excluded from cashback AND Neon milestones), Scapia, BOB, Amex, and Amazon Pay ICICI. Paying petrol with Kiwi only helps if you need the 1% surcharge waiver (₹400–₹5k) — you still get 0% cashback. Prefer debit/cash/PhonePe.",
      steps: ["Pay with debit card, cash, or PhonePe UPI", "Do NOT use Kiwi expecting cashback — fuel is excluded"],
    });
    add({
      cardId: "idfc_indigo",
      label: "IDFC Indigo — only if pump forces CC + surcharge waiver",
      effectivePct: 0,
      baseRewardInr: 0,
      pros: ["1% surcharge waiver on some pump CC txns (check live T&Cs)"],
      cons: ["Rewards still ~0% — not a yield play", "Prefer debit/UPI when the pump accepts them"],
      rationale: "Only reach for a CC at the pump for surcharge waiver. Do not chase BluChips / milestones on fuel.",
      steps: ["If debit/UPI works → use that", "If pump forces CC with surcharge → try IDFC Indigo waiver"],
    });
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ TAX / GOVT (income-tax portal, GST, other direct tax) ============
  // Kept separate from insurance: the payment rails are completely different. On the
  // e-Filing portal's e-Pay Tax service, UPI and RuPay debit are NIL-fee while a credit
  // card via Payment Gateway costs 0.85% + 18% GST. Every card here earns 0 on MCC 9311,
  // so a card only makes sense when it closes a spend-based gate worth more than the fee.
  if (cat.includes("tax") || cat.includes("govt")) {
    return finalize(addTaxGovtRoutes(input, amt, add, options), input, amt, isForeign, ck);
  }

  // ============ INSURANCE / RENT ============
  if (cat.includes("insurance") || cat.includes("rent")) {
    if (cat.includes("rent")) {
      add({
        cardId: "upi",
        label: "PhonePe / bank UPI or NEFT — keep doing this for rent",
        effectivePct: 0,
        baseRewardInr: 0,
        pros: ["No platform fee", "Your cards exclude rent from rewards anyway"],
        cons: ["CC rent via RedGirraffe/NoBroker costs ~0.5–1%+ and your cards earn 0% on rent MCC"],
        rationale: "In 2026, rent-via-credit-card is a cash-flow tool at best, not a rewards hack. PhonePe/CRED CC rent rails were shut or restricted; remaining platforms charge fees that beat any reward your portfolio earns on rent (most cards exclude MCC 6513). Stick with PhonePe UPI / NEFT for the ₹40k rent.",
        steps: ["Continue PhonePe UPI / NEFT to landlord", "Skip RedGirraffe/NoBroker unless you need 45-day float and accept ~₹200 fee on ₹40k"],
      });
    }
    const bobWelcome = bobWelcomeBonus(input, amt);
    if (bobWelcome && !cat.includes("rent")) {
      add({
        cardId: "bob_eterna", label: "BOB Eterna (welcome push)", effectivePct: (bobWelcome.inr / amt) * 100,
        baseRewardInr: 0, bonusRewardInr: bobWelcome.inr,
        pros: [bobWelcome.note, "All spends count toward ₹50K welcome"],
        cons: ["Insurance/rent/tax earn no base RP, but DO count toward welcome milestone"],
        rationale: "Inside BOB welcome window, even excluded-category spends count toward the ₹50K milestone.",
        steps: ["Pay with BOB Eterna", "Drives ₹50K welcome (₹2,500)"],
      });
    }
    if (!cat.includes("rent")) {
      add({
        cardId: "idfc_indigo", label: "Pay direct on insurer / PolicyBazaar (or NEFT) — IDFC ~0.23%", effectivePct: 0.5 * 0.45,
        pros: ["Paying the insurer/PolicyBazaar directly avoids the platform convenience fee"],
        cons: ["Insurance earns little on any card"],
        rationale: "Insurance MCCs earn almost nothing — pay the insurer directly or NEFT/UPI.",
        steps: ["Pay on the insurer's site / PolicyBazaar directly", "Use IDFC (0.5 BluChip/₹100 ≈ 0.23%) or NEFT/UPI"],
      });
    }
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ INVESTMENTS ============
  if (cat.includes("investment") || cat.includes("trading")) {
    return finalize([{
      cardId: "yes_kiwi", label: "Pay via UPI/NEFT — log in Investments", effectivePct: 0,
      baseRewardInr: 0, bonusRewardInr: 0, totalRewardInr: 0, feasible: true,
      pros: ["SEBI prohibits CC for direct equity/MF"], cons: ["No card rewards possible"],
      cashkaroSuggested: false, worstCasePct: 0, bestCasePct: 0,
      steps: ["Pay via UPI/NEFT from bank", "Log this on the Investments page, not Transactions"],
      rationale: "Investments can't be paid by credit card. Track on the Investments page.",
    }], input, amt, isForeign, ck);
  }

  // ============ SWIGGY ============
  if (merchant.includes("swiggy") || cat === "swiggy") {
    const goldDone = input.goldThisMonthTxnsAt1k ?? input.goldMonthlyTxnsDone ?? 0;
    const goldOpen = goldDone < 6;
    const shopwiseLeft = 10000 - (input.goldShopwiseUsedThisMonth ?? 0);
    const daysLeft = daysLeftInMonth(input.today);
    const goldNeed = Math.max(0, 6 - goldDone);
    const swBal = input.swiggyMoneyBalance ?? 0;

    // Prepaid Swiggy Money from earlier ShopWise coupons — drain before buying more.
    if (swBal >= 100) {
      const used = Math.min(swBal, amt);
      const covers = used >= amt - 0.5;
      // When balance covers the meal, prefer redeeming prepaid over Live+ 10% (don't leave GC idle).
      const rankPct = covers ? 10.5 : (used / amt) * 0.5;
      add({
        cardId: "giftcard",
        label: `Pay with Swiggy Money (${inr(used)} already ShopWise'd)`,
        effectivePct: rankPct,
        baseRewardInr: covers ? amt * 0.105 : 0,
        bonusRewardInr: 0,
        pros: [
          `Clears ${inr(used)} prepaid Swiggy Money`,
          "MR already earned when you bought the ShopWise voucher(s)",
          goldOpen ? `Gold progress ${goldDone}/6 — ${goldNeed} more ≥₹1k voucher(s) this month` : "Gold 6/6 done this month",
          covers ? "Ranks above Live+ so you burn prepaid balance first" : "",
        ].filter(Boolean),
        cons: ["No new card earn on this redeem — value was captured at voucher purchase"],
        rationale:
          "You already bought ShopWise Swiggy vouchers on Amex Gold. Redeem that Swiggy Money on this order instead of paying Live+/buying another voucher while balance sits idle.",
        steps: [
          "Open Swiggy → pay with Swiggy Money / voucher balance",
          used < amt ? `Pay remaining ${inr(amt - used)} with HSBC Live+ 10% (food)` : "Full order covered by Swiggy Money",
        ],
      });
    }

    options.push(buildLivePlusOption(amt, "food", input));
    add({
      cardId: "bob_eterna",
      label: "BOB Eterna 5× dining/online (~3.75%) — backup if Live+ cap full",
      effectivePct: bob5xPct(input, amt),
      pros: ["LTF", "5× dining / online shopping"],
      cons: ["5× cap ~₹33k/cycle", "~6pp worse than HSBC Live+ 10%"],
      rationale: "Backup if Live+'s shared ₹1,200/mo accelerated cap is already used this month.",
      steps: ["Open Swiggy", "Pay with BOB Eterna"],
    });

    // Batch ₹1k ShopWise only when Gold still needs txns AND you're not sitting on enough prepaid money.
    const shouldBatch =
      amt < 1000 &&
      goldOpen &&
      shopwiseLeft >= 1000 &&
      goldNeed <= daysLeft + 1 &&
      swBal < 500;

    if (shouldBatch) {
      const voucher = 1000;
      const goldB = goldMilestoneBonus(input, voucher);
      const goldInr = goldB?.inr ?? 0;
      const base = voucher * (SHOPWISE_SWIGGY_PCT / 100);
      const total = base + goldInr;
      add({
        cardId: "amex_gold",
        label: `Batch ShopWise → Swiggy ₹1,000 voucher (covers this ${inr(amt)} + next meals) + Gold txn ${goldDone + 1}/6`,
        effectivePct: (total / voucher) * 100,
        baseRewardInr: base,
        bonusRewardInr: goldInr,
        pros: [
          `Counts as Gold txn ${goldDone + 1}/6 (≥₹1k) — ${goldNeed} more needed this month after this`,
          `~${SHOPWISE_SWIGGY_PCT}% MR (no ShopWise convenience fee on Swiggy vouchers)`,
          `Redeem ${inr(amt)} now; keep ~${inr(voucher - amt)} as Swiggy Money`,
          goldB ? goldB.note : "",
        ].filter(Boolean),
        cons: [
          `You are buying a ₹1k voucher, not only paying ${inr(amt)}`,
          "Log the purchase in the ShopWise voucher panel (units × face ₹) so Gold / MRCC progress stays accurate",
        ],
        rationale:
          "Amex Gold (~₹5.3k fee) needs 6× ≥₹1k ShopWise months. Buy Swiggy vouchers at any face ≥₹1k (no convenience fee, unlike Amazon Pay GC), top up Swiggy Money, then redeem across meals. Live+ for overflow after Gold is done or balance is empty.",
        steps: [
          "Open ShopWise → Swiggy voucher on Amex Gold (face ≥₹1k to count)",
          "Log units × face ₹ in the ShopWise voucher panel",
          `Redeem ${inr(amt)} of Swiggy Money on this order`,
          `After ${goldNeed} qualifying days, put remaining Swiggy on Live+ 10%`,
        ],
      });
    } else {
      const goldB = goldMilestoneBonus(input, amt);
      const goldInr = goldB?.inr ?? 0;
      const netPct = SHOPWISE_SWIGGY_PCT + (amt > 0 ? (goldInr / amt) * 100 : 0);
      add({
        cardId: "amex_gold",
        label: goldB
          ? `Amex Gold via ShopWise → Swiggy voucher (${SHOPWISE_SWIGGY_PCT}%, no fee) + Gold milestone`
          : amt < 1000
            ? `Amex Gold ShopWise Swiggy (${SHOPWISE_SWIGGY_PCT}%, no fee) — won't count as Gold txn (<₹1k)`
            : `Amex Gold via ShopWise → Swiggy voucher (${SHOPWISE_SWIGGY_PCT}%, no fee) — Gold ${goldDone}/6`,
        effectivePct: netPct,
        baseRewardInr: amt * (SHOPWISE_SWIGGY_PCT / 100),
        bonusRewardInr: goldInr,
        pros: [
          amt >= 1000
            ? `~${SHOPWISE_SWIGGY_PCT}% MR (no fee) + counts as a Gold ≥₹1k txn (${goldDone}/6)`
            : `~${SHOPWISE_SWIGGY_PCT}% MR only — ${inr(amt)} is below the ₹1k Gold txn threshold`,
          swBal >= 100 ? `You still have ${inr(swBal)} Swiggy Money — prefer redeeming that first` : "",
          goldB ? goldB.note : "",
        ].filter(Boolean),
        cons: [
          "Worse yield than HSBC Live+ 10% unless milestone value tips it",
          amt < 1000
            ? "Buy ShopWise Swiggy vouchers with face ≥₹1k (any amount above threshold) if Gold txns remain"
            : "Only use this slice for Gold milestone; put leftover Swiggy on Live+",
        ],
        rationale:
          "Amex Gold milestone fuel = ShopWise Swiggy vouchers with face ≥₹1k (no convenience fee). Don't buy odd-sized vouchers for a ₹300 meal.",
        steps: [
          "Open ShopWise",
          amt < 1000
            ? "Buy Swiggy voucher with face ≥₹1k on Amex Gold (this cart alone won't count)"
            : "Buy Swiggy voucher ≥₹1k with Amex Gold",
          "Log units × face ₹ in the ShopWise voucher panel",
          "Redeem in Swiggy for meals you'd buy anyway",
        ],
      });
    }
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ RIDES / PLAYO (UPI scan) ============
  if (cat.includes("ride") || cat.includes("cab") || cat.includes("playo") || cat.includes("sports") ||
      merchant.includes("uber") || merchant.includes("rapido") || merchant.includes("ola") || merchant.includes("playo")) {
    options.push(buildKiwiOption(input, amt));
    add({
      cardId: "upi",
      label: "Normal PhonePe / GPay UPI — 0%",
      effectivePct: 0,
      baseRewardInr: 0,
      pros: [],
      cons: ["No rewards — only if Kiwi QR isn't accepted"],
      rationale: "Playo / Uber / Rapido paid via UPI should go through Kiwi scan & pay for ~2%+ Neon, not PhonePe.",
      steps: ["Prefer Kiwi app → scan & pay"],
    });
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ AMAZON ============
  if (merchant.includes("amazon") || cat.includes("amazon")) {
    const realApRate = prime ? 5.0 : 3.0;
    const goldB = goldMilestoneBonus(input, amt);
    const mrccB = amt >= 1500 ? mrccMilestoneBonus(input, amt) : null;
    const shopwiseLeft = 10000 - (input.goldShopwiseUsedThisMonth ?? 0);

    // Daily Amazon Now / shopping: ICICI 5% (+ Cashkaro / order CB) is the yield winner.
    {
      const ckAmz = amazonPlatformCashkaro(cat, amt, ckOverride);
      const ckInr = ckAmz?.inr ?? 0;
      const base = amt * (realApRate / 100);
      add({
        cardId: "amazon_pay_icici",
        label: ckInr > 0
          ? `Cashkaro → Amazon Pay ICICI (${realApRate}% + Cashkaro) — daily Amazon`
          : `Amazon Pay ICICI direct (${realApRate}% Prime) — daily Amazon Now / shopping`,
        effectivePct: ((base + ckInr) / amt) * 100,
        baseRewardInr: base + ckInr,
        cashkaroSuggested: !!ckAmz,
        worstCasePct: realApRate,
        bestCasePct: realApRate + (ckAmz && amt > 0 ? (ckAmz.bestInr / amt) * 100 : 0),
        pros: [`${realApRate}% uncapped on Amazon.in / Amazon Now`, ckInr > 0 ? `+ Cashkaro ${inr(ckInr)}` : "Enter order-level cashback ₹ in the widget if shown"].filter(Boolean),
        cons: ["Do NOT pay with Amazon Pay balance if you want this 5%", "Save ShopWise Amazon vouchers for Amex milestone days, not every milk order"],
        rationale: `For routine Amazon Now (milk, yoghurt, misc) and shopping, Amazon Pay ICICI at ${realApRate}% (Prime) beats ShopWise Amazon Pay GC (~${SHOPWISE_NET_PCT}% net after fee; Swiggy vouchers are ~${SHOPWISE_SWIGGY_PCT}% with no fee). Use ShopWise Amazon only as deliberate Amex milestone fuel, then drain that AP balance on later Amazon orders.`,
        steps: [
          ckInr > 0 ? "Open Cashkaro → Amazon first" : "Open Amazon / Amazon Now",
          `Pay with Amazon Pay ICICI card (${realApRate}%) — not AP balance`,
          "Log any extra order cashback ₹ shown at checkout in Recommend",
        ],
      });
    }

    // Drain idle AP balance (from prior ShopWise) — opportunity cost is forgoing 5% on that slice.
    if (apBal >= 100) {
      const used = Math.min(apBal, amt);
      add({
        cardId: "amazon_pay_icici",
        label: `Drain Amazon Pay balance (${inr(used)}) then ICICI on the rest`,
        effectivePct: ((amt - used) * (realApRate / 100) / amt) * 100,
        baseRewardInr: (amt - used) * (realApRate / 100),
        pros: [`Clears ${inr(used)} idle ShopWise-funded balance`, "Prevents AP pile-up"],
        cons: [`Balance slice forgoes ${realApRate}% ICICI — only drain what ShopWise created this month`],
        rationale: "After Amex ShopWise top-ups, spend that AP balance on Amazon deliberately so it doesn't sit idle. Rest of the order still earns ICICI 5%.",
        steps: ["Apply Amazon Pay balance at checkout", `Pay remainder with Amazon Pay ICICI (${realApRate}%)`],
      });
    }

    // Amex Gold ShopWise Amazon — only if you need a Gold txn AND will drain AP on real Amazon.
    // Prefer ShopWise Swiggy for Gold milestones (see Swiggy branch) — you don't have ₹6k+ spare Amazon.
    {
      const swNet = amt * (SHOPWISE_NET_PCT / 100);
      const bonus = goldB?.inr ?? 0;
      add({
        cardId: "amex_gold",
        label: goldB
          ? `Amex Gold ShopWise Amazon voucher — only if you'll drain this AP balance`
          : `Amex Gold ShopWise Amazon voucher (${SHOPWISE_NET_PCT}% net)`,
        effectivePct: ((swNet + bonus) / amt) * 100,
        baseRewardInr: swNet,
        bonusRewardInr: bonus,
        feasible: shopwiseLeft >= 100 && amt >= 1000 && (goldB != null || apBal < 500),
        feasibilityNote: amt < 1000
          ? "Gold milestone needs ≥₹1,000 per txn"
          : !goldB && apBal >= 500
            ? "Gold milestone done / AP balance already idle — prefer ICICI 5%; use ShopWise Swiggy for Gold instead of more Amazon GC"
            : shopwiseLeft < amt
              ? `Only ${inr(Math.max(0, shopwiseLeft))} ShopWise headroom left this month`
              : undefined,
        pros: [
          `~${SHOPWISE_NET_PCT}% net MR after fee`,
          goldB ? goldB.note : "Prefer ShopWise Swiggy vouchers for Gold 6×₹1k — matches food spend you already have",
        ],
        cons: [
          "Creates Amazon Pay balance you must spend on Amazon — you may not have enough Amazon volume",
          "Daily Amazon Now should stay on ICICI 5%",
        ],
        rationale: "Do not buy ₹6–16k/mo Amazon ShopWise vouchers. Gold milestones → ShopWise Swiggy. Amazon ShopWise only in small amounts you can clear on real Amazon Now orders.",
        steps: [
          "Prefer: ShopWise → Swiggy voucher on Amex Gold for milestones",
          "Only if needed: small Amazon Pay voucher you can drain the same week",
          "All other Amazon → ICICI 5%",
        ],
      });
    }

    // Amex MRCC — do NOT push Amazon vouchers; park real shopping. Shown as guidance when ≥₹1.5k.
    if (amt >= 1500 && mrccB) {
      add({
        cardId: "amex_mrcc",
        label: "Consider Amex MRCC for this ≥₹1.5k spend (cycle milestone) — not via Amazon GC",
        effectivePct: AMEX_BASE_PCT + (mrccB.inr / amt) * 100,
        baseRewardInr: amt * AMEX_BASE_PCT / 100,
        bonusRewardInr: mrccB.inr,
        pros: [mrccB.note, "Better on Flipkart/Myntra/big tickets than inventing Amazon vouchers"],
        cons: [
          "Amazon itself is still better on ICICI 5% for pure yield",
          "Only divert non-Amazon big spends to MRCC, or accept missing monthly MRCC milestone",
        ],
        rationale: "MRCC should eat real Myntra/Flipkart/large spends — not ₹10k/mo Amazon gift cards you can't liquidate. Skip forced Amazon ShopWise for MRCC.",
        steps: [
          "For Amazon: pay ICICI 5%",
          "For Flipkart/Myntra ≥₹1.5k when MRCC cycle is open: pay MRCC (or ShopWise Flipkart/Myntra voucher)",
          "Don't manufacture Amazon volume for MRCC",
        ],
      });
    }

    // Live+ on Amazon = base 1.5% only (marketplace excluded from 10%)
    add({
      cardId: "hsbc_live_plus",
      label: "HSBC Live+ on Amazon (1.5% only — marketplace excluded from 10%)",
      effectivePct: LIVE_PLUS_BASE_PCT,
      worstCasePct: LIVE_PLUS_BASE_PCT,
      bestCasePct: LIVE_PLUS_BASE_PCT,
      pros: ["Accepted on Amazon"],
      cons: [
        "Amazon / Flipkart / Myntra are excluded from Live+ 10%",
        `Only ${LIVE_PLUS_BASE_PCT}% vs Amazon Pay ICICI ${realApRate}%`,
      ],
      rationale: `Live+ can pay Amazon, but accelerated 10% does not apply — you get ${LIVE_PLUS_BASE_PCT}%. Always prefer Amazon Pay ICICI for Amazon shopping / Now.`,
      steps: ["Do not use Live+ for Amazon — use Amazon Pay ICICI instead"],
    });

    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ CLEARTRIP / MMT / AGODA handled in travel exhaust above ============
  // (legacy Cleartrip-only block removed — travelKindOf covers these merchants)

  // ============ MOVIES / EVENTS (before Cashkaro-reliable early-return) ============
  // BookMyShow is a "reliable" Cashkaro merchant — if this block ran AFTER that early-return,
  // typing "BookMyShow" would skip BOGO + CRED theatre GC entirely.
  if (isMovieExpense(merchant, cat)) {
    const ticketCount = movieTicketCount(cat);
    const oneTicket = ticketCount === 1;
    const bogoAvailable = input.bobBogoUsedThisMonth !== true && !oneTicket;
    const platformIsDistrict = /\bdistrict\b/i.test(`${merchant} ${cat}`);
    const platformIsBms = /bookmyshow|\bbms\b/i.test(merchant) && !platformIsDistrict;
    const bogoCap = Math.min(amt / ticketCount, 250);

    // Multi-source cinema GCs (CRED / Woohoo / GyFTR / magicpin / Amazon) — live-fetched at recommend.
    addMovieGiftCardRoutes(input, amt, add, bogoCap);

    if (oneTicket) {
      add({
        cardId: "bob_eterna",
        label: "Single ticket — BOGO doesn't apply (needs 2 tickets)",
        effectivePct: 0,
        baseRewardInr: 0,
        pros: ["The BOB Eterna BOGO frees the 2nd ticket — with 1 ticket there's nothing to discount"],
        cons: ["Book 2+ tickets (even gifting one) to unlock ~₹250 off via the District BOGO"],
        rationale: "You're booking a single ticket, so the buy-1-get-1 can't trigger. If you'll ever book 2, do it together on District for the free 2nd ticket. Otherwise the routes below are your best for one ticket.",
        steps: ["For 1 ticket, pick the best route below (Woohoo/GyFTR gift card, UPI/Kiwi, Amazon Pay, etc.)"],
      });
    }
    if (bogoAvailable) {
      // Free ticket ≈ one ticket's share of the booking, capped at ₹250 (District only).
      const savings = bogoCap;
      const bobW = bobWelcomeBonus(input, amt);
      const welcomeInr = bobW?.inr ?? 0;
      const theatre = theatreFromInput(input, merchant, cat);
      const theatreLabel = theatreLabelOf(theatre);
      const { pct: gcPct, offer: bestGc } = bestMovieOfferPct(input, theatre);
      const gcSave = amt * (gcPct / 100);
      add({
        cardId: "bob_eterna",
        label: "BOB Eterna BOGO — book via District app (2nd ticket free, up to ₹250)",
        effectivePct: ((savings + welcomeInr) / amt) * 100,
        baseRewardInr: savings,
        bonusRewardInr: welcomeInr,
        worstCasePct: 0,
        bestCasePct: ((250 + welcomeInr) / Math.max(amt, 1)) * 100,
        feasible: !platformIsBms,
        feasibilityNote: platformIsBms
          ? "BOGO only works on District — switch from BookMyShow to unlock this"
          : undefined,
        pros: [
          `Buy-1-Get-1: free ticket ≈ ${inr(savings)} off (${ticketCount} tickets, capped ₹250)`,
          welcomeInr > 0 ? `Also counts toward the BOB ₹50K welcome (+${inr(welcomeInr)})` : "Once per calendar month",
          platformIsDistrict ? "You're already on District — BOGO applies here" : "Open District (not BookMyShow) to unlock",
        ],
        cons: [
          "Works on the District app ONLY — not BookMyShow",
          "Once per calendar month",
          "Needs 2+ tickets; free-ticket value capped at ₹250",
          gcSave > savings && bestGc
            ? `${bestGc.sourceLabel} ${theatreLabel} GC saves more (${inr(gcSave)}) on this amount — compare ranks`
            : "",
        ].filter(Boolean),
        rationale: `BOB Eterna's monthly BOGO is a District-app benefit (not BookMyShow). Book the same show on District to get one ticket free (up to ₹250) — about ${inr(savings)} off for ${ticketCount} tickets${welcomeInr > 0 ? `, and it also drives your ₹50K welcome (+${inr(welcomeInr)})` : ""}.`,
        steps: [
          "Open the District app (NOT BookMyShow) — the BOGO only works there",
          `Select ${ticketCount}+ tickets for the same show`,
          "Pay with BOB Eterna → one ticket free, up to ₹250",
        ],
      });
    }
    if (!oneTicket) {
      // Live+ cinema BOGO on District + BookMyShow (issuer perk, refreshed Jul 2026).
      const livePlusBogoAvailable = input.livePlusBogoUsedThisMonth !== true;
      if (livePlusBogoAvailable) {
        const lpSavings = Math.min(amt / ticketCount, 250);
        add({
          cardId: "hsbc_live_plus",
          label: platformIsBms
            ? "HSBC Live+ BOGO — BookMyShow (2nd ticket free; also 10% off live events)"
            : "HSBC Live+ BOGO — District or BookMyShow (2nd ticket free)",
          effectivePct: (lpSavings / amt) * 100,
          baseRewardInr: lpSavings,
          worstCasePct: 0,
          bestCasePct: (250 / Math.max(amt, 1)) * 100,
          pros: [
            `Buy-1-Get-1 ≈ ${inr(lpSavings)} off (capped ~₹250 — confirm in-app)`,
            platformIsBms ? "Works on BookMyShow with Live+ (unlike BOB which is District-only)" : "District or BookMyShow both listed for Live+",
            "Also counts toward Live+ ₹2L fee-waiver / welcome spend",
          ],
          cons: [
            "Once per calendar month — confirm unused in District / BMS offer before booking",
            "Needs 2+ tickets; T&Cs / cap may vary by theatre",
          ],
          rationale: "HSBC Live+ now advertises cinema BOGO on District and BookMyShow (plus 10% off BMS live events). Prefer Live+ when BOB BOGO is used or you're already on BMS.",
          steps: [
            platformIsBms ? "Stay on BookMyShow (or open District)" : "Open District or BookMyShow",
            `Select ${ticketCount}+ tickets`,
            "Pay with HSBC Live+ and apply the BOGO offer",
          ],
        });
      }
    }
    add({
      cardId: "amazon_pay_icici",
      label: "Pay via Amazon Pay (BookMyShow is an Amazon Pay partner) — 2%",
      effectivePct: 2.0,
      pros: ["2% cashback (Amazon Pay balance) if you pay via Amazon Pay 'Login & Pay'", "Cashback is liquid"],
      cons: ["Works where the platform accepts Amazon Pay (BookMyShow yes; District — verify)"],
      rationale: "BookMyShow is an Amazon Pay partner merchant — paying via Amazon Pay with the ICICI card earns 2% (liquid cashback).",
      steps: ["At checkout choose Amazon Pay", "Pay with Amazon Pay ICICI", "2% back as Amazon Pay balance"],
    });
    // SBI SimplyCLICK 10× on BookMyShow (~2.5%)
    {
      const ckBonus = ck && ck.zone !== "na" ? ck.mid * 0.85 : 0;
      add({
        cardId: "sbi_simplyclick",
        label: ckBonus > 0
          ? `Cashkaro → BookMyShow → SBI SimplyCLICK 10× (~${(2.5 + ckBonus).toFixed(1)}%)`
          : "SBI SimplyCLICK 10× on BookMyShow (2.5%)",
        effectivePct: 2.5 + ckBonus,
        cashkaroSuggested: ckBonus > 0,
        worstCasePct: 2.5,
        bestCasePct: 2.5 + (ck ? ck.max : 0),
        pros: ["10× partner earn ≈ 2.5% on BookMyShow", ckBonus > 0 ? `+ Cashkaro ~${ck!.mid}%` : ""].filter(Boolean),
        cons: ["Usually behind District BOGO / high Woohoo–GyFTR theatre GC %", "Keep the card mainly for credit age"],
        rationale: "SBI SimplyCLICK's 10× partner rate covers BookMyShow (~2.5%). Useful after BOGO is used and when CRED GC isn't better — and it keeps the card active for age.",
        steps: [
          ckBonus > 0 ? "Open Cashkaro → BookMyShow" : "Open BookMyShow",
          "Book tickets",
          "Pay with SBI SimplyCLICK",
        ],
      });
    }
    add({
      cardId: "amex_gold",
      label: bogoAvailable ? "Extra tickets: Cashkaro → BookMyShow → Amex Gold" : "BOGO used this month — Cashkaro → BookMyShow → Amex Gold",
      effectivePct: 1.0 + (ck ? ck.mid * 0.85 : 0),
      worstCasePct: 1.0,
      bestCasePct: 1.0 + (ck ? ck.max : 0),
      cashkaroSuggested: !!ck && ck.zone !== "na",
      pros: ["Cashkaro on BookMyShow (5–10%) + Amex Gold 1%"],
      cons: ["Use only after the monthly BOB BOGO is exhausted (and if CRED GC isn't better)"],
      rationale: "For tickets beyond the monthly BOGO, stack Cashkaro on BookMyShow and pay with Amex Gold — unless a Woohoo/GyFTR theatre gift card % is higher.",
      steps: ["Open Cashkaro → BookMyShow", "Book tickets", "Pay with Amex Gold"],
    });
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ ZOMATO (before Cashkaro-reliable — Zomato is also zone reliable) ============
  if (merchant.includes("zomato")) {
    const ckInr = ck && ck.zone === "reliable" ? amt * (ck.mid / 100) * 0.85 : 0;
    options.push(buildLivePlusOption(amt, "food", input, {
      cashkaroInr: ckInr,
      cashkaroNote: ckInr > 0 ? `+ ~${ck!.mid}% Cashkaro via click-through` : "",
    }));
    add({ cardId: "bob_eterna", label: "Cashkaro + BOB 5× dining", effectivePct: bob5xPct(input, amt) + (ck ? ck.mid * 0.85 : 0),
      worstCasePct: bob5xPct(input, amt), bestCasePct: 3.75 + (ck?.max ?? 0), cashkaroSuggested: !!ck,
      pros: ["BOB 5× dining + Cashkaro Zomato"], cons: ["5× cap 5K RP/cycle", "Worse than Live+ 10%"],
      rationale: "Backup if Live+ accelerated cap is full. Cashkaro + BOB ≈ 6.75–8.75%.",
      steps: ["Cashkaro → Zomato", "Pay with BOB Eterna"] });
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ GROCERIES (Instamart / Blinkit / Zepto / BigBasket / kirana POS) ============
  if (cat.includes("grocery") || merchant.includes("instamart") || merchant.includes("blinkit") || merchant.includes("zepto") || merchant.includes("bigbasket") || merchant.includes("big basket") || merchant.includes("kirana")) {
    options.push(buildLivePlusOption(amt, "grocery", input));
    add({
      cardId: "bob_eterna",
      label: "BOB Eterna 5× online (~3.75%) — backup",
      effectivePct: bob5xPct(input, amt),
      pros: ["LTF 5× online"],
      cons: ["Worse than Live+ 10%"],
      rationale: "Live+ 10% on groceries is primary (app or offline MCC); BOB is overflow after the shared cap.",
      steps: ["Pay with BOB Eterna"],
    });
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ CASHKARO-RELIABLE ONLINE MERCHANTS ============
  if (ck && ck.zone === "reliable") {
    // Live+ 10% on eligible shopping (Amazon/FK excluded; Myntra OK till 31 Oct 2026) + Cashkaro
    const lpBucket = livePlusAccelBucket(merchant, cat, input.today);
    if (lpBucket === "shopping" || lpBucket === "food" || lpBucket === "grocery") {
      const ckInr = amt * (ck.mid / 100) * 0.85;
      options.push(buildLivePlusOption(amt, lpBucket, input, {
        cashkaroInr: ckInr,
        cashkaroNote: `+ ~${ck.mid}% Cashkaro`,
      }));
    }
    const bob5xLeft = BOB_5X_CAP_SPEND_INR - (input.bobCycleSpend5x ?? 0);
    add({ cardId: "bob_eterna", label: "Cashkaro + BOB Eterna 5× online (3.75%)",
      effectivePct: bob5xPct(input, amt) + ck.mid * 0.85, worstCasePct: bob5xPct(input, amt), bestCasePct: 3.75 + ck.max, cashkaroSuggested: true,
      feasible: bob5xLeft >= 100, feasibilityNote: bob5xLeft < amt ? `Only ${inr(Math.max(0,bob5xLeft))} of 5× headroom left this cycle` : undefined,
      pros: ["BOB 5× online (3.75%) + Cashkaro"], cons: ["5× cap 5,000 RP/cycle (~₹33K)"],
      rationale: "BOB 5× online + Cashkaro stacks. Cap 5K RP/cycle. Prefer Live+ 10% when the merchant is Live+-eligible.",
      steps: ["Cashkaro click-through", `Pay ${input.merchant} with BOB Eterna`] });
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ DINING (offline / restaurant MCC) ============
  // Live+ 10% dining is MCC-based — includes normal restaurant POS swipes, not only online.
  // Dine with Visa / Live+ Reserve are NOT assumed (only when merchant text says premium/listed).
  // UPI-tagged dining is handled earlier (Kiwi + infeasible Live+ POS note).
  if (cat.includes("dining") || cat.includes("restaurant")) {
    options.push(buildLivePlusOption(amt, "dining", input));
    addVisaInfiniteBenefitRoutes("dining", input, amt, add, `${merchant} ${cat}`);
    add({ cardId: "bob_eterna", label: "BOB Eterna 5× dining (3.75%) — backup", effectivePct: bob5xPct(input, amt),
      pros: ["5× dining"], cons: ["Cap 5K RP/cycle", "Worse than Live+ 10%"], rationale: "Live+ 10% dining is primary for restaurant POS / dining MCC.",
      steps: ["Swipe BOB Eterna at the restaurant"] });
    return finalize(options, input, amt, isForeign, ck);
  }

  // ============ GENERIC ONLINE / OFFLINE ============
  // Build the realistic candidate set and let scoring decide.

  // BOB welcome push (any category counts)
  const bobWelcome = bobWelcomeBonus(input, amt);
  if (bobWelcome) {
    add({ cardId: "bob_eterna", label: "BOB Eterna (welcome push to ₹50K)",
      effectivePct: 0.75 + (bobWelcome.inr / amt) * 100, baseRewardInr: amt * 0.0075, bonusRewardInr: bobWelcome.inr,
      pros: [bobWelcome.note], cons: ["Base only 0.75% on non-5× categories"],
      rationale: `You're inside the BOB 60-day welcome window — ${bobWelcome.note} Every spend drives the ₹50K → ₹2,500 bonus.`,
      steps: ["Pay with BOB Eterna", "Drives ₹50K welcome milestone"] });
  }

  // Amex PT annual progress — surface whenever eligible (dining POS included; no ₹1k floor).
  // Far-gap progress credit lives in annualMilestoneBonus; near-threshold gets urgency copy.
  if (amt >= 1 && !amexExcluded(input.category || "", "amex_plat_travel")) {
    const mb = annualMilestoneBonus("amex_plat_travel", input, amt);
    if (mb) {
      const ptSpend = input.ptccEligibleSpend ?? 0;
      const near = ptSpend >= 350000 || mb.kind === "completing" || mb.kind === "close";
      add({
        cardId: "amex_plat_travel",
        label:
          mb.kind === "completing" || (mb.kind === "close" && /deadline push/i.test(mb.note))
            ? milestoneCompletesLabel("Amex PT", mb)
            : near
              ? `Amex PT — near ${inr(mb.threshold)} milestone`
              : `Amex PT — build ${inr(mb.threshold)} milestone (${mb.kind})`,
        effectivePct: 1.0 + (mb.inr / amt) * 100,
        baseRewardInr: amt * 0.01,
        bonusRewardInr: mb.inr,
        worstCasePct: 1.0,
        bestCasePct: 1.0 + (mb.inr / amt) * 100,
        pros: [mb.note],
        cons: ["Excludes fuel/insurance/utilities/cash/EMI — if checkout is EMI, Amex may not count", "MR is flexible but needs redemption"],
        rationale: mb.note,
        steps: [
          `Pay ${inr(amt)} with Amex PT (full amount, not EMI if chasing milestones)`,
          mb.thresholds && mb.thresholds.length > 1
            ? `Unlocks ${mb.thresholds.map((t) => inr(t)).join(" + ")} milestones in one swipe`
            : mb.kind === "completing"
              ? `Completes ${inr(mb.threshold)} milestone`
              : /deadline push/i.test(mb.note)
                ? `Leaves a small gap — finish ₹4L before ${AMEX_PT_4L_DEADLINE}`
                : `Builds toward ${inr(mb.threshold)}`,
        ],
      });
    }
  }

  // Amex MRCC milestone filler
  const mrccBonus = amexExcluded(input.category || "", "amex_mrcc") ? null : mrccMilestoneBonus(input, amt);
  if (mrccBonus) {
    add({ cardId: "amex_mrcc", label: mrccBonus.label,
      effectivePct: AMEX_BASE_PCT + (mrccBonus.inr / amt) * 100, baseRewardInr: amt * AMEX_BASE_PCT / 100, bonusRewardInr: mrccBonus.inr,
      pros: [mrccBonus.note], cons: ["Excludes fuel/insurance/utilities", "One big spend still counts as only 1 of 4 ≥₹1.5k txns"],
      rationale: mrccBonus.note,
      steps: [`Pay with Amex MRCC`, mrccBonus.label.includes("still need") ? "Counts toward the open monthly part" : "Fills monthly milestone"] });
  }

  // Amex Gold milestone filler (≥₹1K)
  const goldBonus = amexExcluded(input.category || "", "amex_gold") ? null : goldMilestoneBonus(input, amt);
  if (goldBonus) {
    add({ cardId: "amex_gold", label: "Amex Gold (fills 6-txn milestone)",
      effectivePct: AMEX_BASE_PCT + (goldBonus.inr / amt) * 100, baseRewardInr: amt * AMEX_BASE_PCT / 100, bonusRewardInr: goldBonus.inr,
      pros: [goldBonus.note], cons: ["Needs ≥₹1K per txn"],
      rationale: "Gold 6-txn monthly milestone marginal value.",
      steps: [`Pay with Amex Gold`, "Counts toward 6-txn milestone"] });
  }

  // Plain fallback if nothing else
  if (options.length === 0) {
    add({ cardId: "amex_mrcc", label: `Amex MRCC (general ${AMEX_BASE_PCT.toFixed(2)}%)`, effectivePct: AMEX_BASE_PCT,
      pros: ["Builds ₹1.5L fee-waiver"], cons: [], rationale: "Catch-all small generic spend.",
      steps: [`Pay with Amex MRCC`] });
  }

  return finalize(options, input, amt, isForeign, ck);
}

function channelLabel(ch: string): string {
  return ch === "upi" ? "UPI-scan" :
    ch === "upi_normal" ? "normal-UPI" :
    ch === "offline_pos" ? "offline card-swipe" :
    ch === "merchant_app" ? "in-app" :
    ch === "foreign" ? "foreign" : "online";
}

/**
 * Generic per-card evaluation used to give a REASON for every active card
 * that wasn't already chosen by a category-specific rule. This guarantees the
 * user sees why each card (incl. Kiwi/Scapia/SBI/etc.) was or wasn't picked.
 */
function genericCardEval(
  cardId: string,
  input: RecommendInput,
  isForeign: boolean
): { pct: number; label: string; reason: string } | null {
  const ch = input.channel;
  const cat = (input.category || "").toLowerCase();
  const merch = (input.merchant || "").toLowerCase();
  // Cards that cannot pay on UPI rail (Amex / Visa / MC without RuPay UPI).
  // You hold: Kiwi RuPay (QR scan & pay) + IDFC Indigo RuPay (merchant UPI / VPA).
  if (ch === "upi") {
    if (cardId === "yes_kiwi" || cardId === "idfc_indigo") return null; // handled by dedicated UPI routes
    if (cardId === "amex_gold" || cardId === "amex_plat_travel" || cardId === "amex_mrcc") {
      return { pct: 0, label: "Amex (no UPI)", reason: "Amex cannot pay on UPI — use IDFC RuPay (BluChips) or Kiwi QR scan, or swipe Amex on a card POS if available." };
    }
    if (cardId === "hsbc_live_plus" || cardId === "bob_eterna" || cardId === "sbi_simplyclick" || cardId === "amazon_pay_icici" || cardId === "scapia" || cardId === "hdfc_regalia_gold") {
      return { pct: 0, label: "Not UPI-capable", reason: "This plastic can't pay a UPI ID/QR. Use IDFC RuPay UPI or Kiwi (RuPay) scan & pay — or ask for a card POS swipe." };
    }
  }
  if (isForeign) {
    switch (cardId) {
      case "amex_gold":
      case "amex_plat_travel":
      case "amex_mrcc":
        // Gross base — finalize nets −3.5% forex. Often net-negative vs Scapia.
        return {
          pct: AMEX_BASE_PCT,
          label: "Amex (abroad)",
          reason: "Earns MR abroad but 3.5% forex is netted into return — usually loses to Scapia 0% unless a large milestone unlock exceeds the fee.",
        };
      case "bob_eterna":
        return { pct: 3.75, label: "BOB Eterna (abroad)", reason: "5× international (~3.75%) before 2% forex netting ≈ ~1.75% net typical." };
      case "idfc_indigo": {
        const pct = idfcIntlPct(input);
        return {
          pct,
          label: "IDFC Indigo (abroad)",
          reason:
            idfcIntlChipsPer100(input) === 3
              ? `Zero forex since 9 Sep 2026 and still 3 BluChips/₹100 abroad ≈ ${pct.toFixed(2)}% net with no markup — drops to 1 chip/₹100 on ${IDFC_INTL_EARN_CUT_DATE}.`
              : `Zero forex, 1 BluChip/₹100 abroad ≈ ${pct.toFixed(2)}% net — fee-free but travel-locked to IndiGo.`,
        };
      }
      case "yes_kiwi":
        return { pct: 0, label: "Kiwi (abroad)", reason: "3.5% forex markup and RuPay is poorly accepted abroad." };
      case "sbi_simplyclick":
        return { pct: 0, label: "SBI (abroad)", reason: "3.5% forex, no international bonus — net negative after markup." };
      case "amazon_pay_icici":
        return { pct: 0, label: "Amazon Pay ICICI (abroad)", reason: "International spends are excluded from cashback + forex markup applies." };
      case "hsbc_live_plus":
        return { pct: 0, label: "HSBC Live+ (abroad)", reason: "International spends earn 0% Live+ cashback; 1.99% forex still applies — use Scapia." };
      case "scapia":
        return { pct: 0, label: "Scapia (abroad)", reason: "0% forex; coins excluded on forex MCC — the win is avoided markup unless another card nets more after its fee." };
      default:
        return null;
    }
  }
  // Reward-excluded MCC families: most cards earn ~0 or base-only here, no accelerated rates.
  const rewardExcluded = /insurance|\brent\b|\btax\b|govt|government|fuel|petrol|diesel|wallet/.test(cat);
  if (rewardExcluded) {
    switch (cardId) {
      case "amex_gold": case "amex_plat_travel": case "amex_mrcc":
        return { pct: 0, label: "Amex", reason: "Amex earns no MR on insurance / rent / fuel / tax / wallet (excluded MCCs)." };
      case "amazon_pay_icici":
        return { pct: 0, label: "Amazon Pay ICICI", reason: "Excluded outside Amazon (rent / tax / utilities / insurance earn no cashback)." };
      case "sbi_simplyclick":
        return { pct: 0.25, label: "SBI SimplyCLICK", reason: "Base 0.25% only — these aren't reward categories (no 5×/10×)." };
      case "idfc_indigo":
        return { pct: 0.5 * 0.45, label: "IDFC Indigo", reason: "0.5 BluChip/₹100 ≈ 0.23% on these MCCs (travel-locked)." };
      case "bob_eterna":
        return /insurance|fuel|petrol|diesel/.test(cat)
          ? { pct: 0, label: "BOB Eterna", reason: "BOB Eterna earns no RP on fuel or insurance." }
          : { pct: 0.75, label: "BOB Eterna", reason: "Base 0.75% (5× doesn't apply). Only worth it during the ₹50K welcome window, where every spend counts." };
      case "hsbc_live_plus":
        return { pct: 0, label: "HSBC Live+", reason: "Rent / fuel / insurance / tax are not Live+ accelerated categories (and often excluded)." };
      // scapia / yes_kiwi fall through to their exclusion handling below (→ 0).
    }
  }
  switch (cardId) {
    case "yes_kiwi":
      return { pct: 0, label: "YES Bank Kiwi", reason: `Kiwi earns 2% only on in-person UPI scan/pay via the Kiwi app. This is a ${channelLabel(ch)} payment, so Kiwi earns nothing here. (You're also early in the Apr–Mar Neon cycle, so no milestone urgency.)` };
    case "scapia": {
      const scExc = scapiaExcluded(cat, merch);
      if (scExc.excluded) return { pct: 0, label: "Scapia", reason: `Scapia excludes ${scExc.reason} from coins — earns 0 here.` };
      return { pct: 2.0, label: "Scapia", reason: "10% Scapia coins = 2% value on eligible spends. Coins are redeemable ONLY for travel on the Scapia app/store (not cashable) — good for you since you travel quarterly, otherwise they sit idle." };
    }
    case "idfc_indigo": {
      const lowCat = /insurance|utilit|electric|mobile|recharge|broadband|\btv\b|dth|gas|water|fuel|petrol|diesel|rent|wallet/.test(cat);
      const pct = lowCat ? 0.5 * 0.45 : 3 * 0.45; // 0.5 or 3 BluChips/₹100 × ₹0.45
      return { pct, label: "IDFC Indigo", reason: `Earns ${lowCat ? "0.5" : "3"} BluChips/₹100 here (≈${pct.toFixed(2)}% at ₹0.45/BluChip). Its real value is IndiGo flights (up to 22/₹100 ≈ 9.9%). BluChips are travel-locked to IndiGo one-way flights.` };
    }
    case "sbi_simplyclick": {
      if (sbiSimplyClickPartner(merch, cat)) {
        return {
          pct: 2.5,
          label: "SBI SimplyCLICK 10× partner (2.5%)",
          reason: "BookMyShow / Myntra / Cleartrip / Yatra / Apollo / Netmeds / Domino's / Tata CLiQ earn 10× (≈2.5%). Still usually behind BOGO / CRED GC / Cashkaro stacks for movies.",
        };
      }
      return { pct: ch === "offline_pos" ? 0.25 : 1.25, label: "SBI SimplyCLICK", reason: `10× applies only to partner brands (Myntra, BookMyShow, Cleartrip, Yatra, Apollo, Netmeds, Dominos, Tata CLiQ). Not this merchant → ${ch === "offline_pos" ? "0.25% offline" : "1.25% other-online"} only.` };
    }
    case "amazon_pay_icici":
      return { pct: 1.0, label: "Amazon Pay ICICI", reason: "5% on Amazon.in, 2% on bills/recharges via Amazon, 2% at Amazon Pay partner merchants. Only 1% on other merchants like this one." };
    case "amex_gold":
      return { pct: AMEX_BASE_PCT, label: "Amex Gold", reason: `${AMEX_BASE_PCT.toFixed(2)}% base (1 MR/₹50). Its real value is the 6×₹1K monthly milestone (needs ≥₹1K txns) — no edge for this spend, and the milestone is either met or the txn is too small.` };
    case "amex_plat_travel":
      return { pct: 1.0, label: "Amex PT", reason: "1% base — best reserved for large spends that push the ₹4L / ₹7L annual milestone." };
    case "amex_mrcc":
      return { pct: AMEX_BASE_PCT, label: "Amex MRCC", reason: `${AMEX_BASE_PCT.toFixed(2)}% base (1 MR/₹50). Best as a monthly-milestone filler (4×₹1.5K + ₹20K/month) when the month is still open.` };
    case "bob_eterna":
      return { pct: 0.75, label: "BOB Eterna", reason: "5× (3.75%) only on online shopping / dining / travel / international. This spend is general → base 0.75% only (and the welcome window isn't driving it)." };
    case "hsbc_live_plus": {
      const bucket = livePlusAccelBucket(merch, cat, input.today);
      if (bucket) {
        const txnAmt = input.amount || 0;
        const cash = livePlusCashOnTxn(txnAmt, input, true);
        return {
          pct: cash.pct,
          label: "HSBC Live+",
          reason:
            txnAmt > 0 && cash.headroom < txnAmt * (LIVE_PLUS_ACCEL_PCT / 100)
              ? `10% on ${bucket} but only ~₹${Math.round(cash.headroom)} of the shared ₹${LIVE_PLUS_ACCEL_CAP_INR.toLocaleString("en-IN")}/mo cap left — rest at ${LIVE_PLUS_BASE_PCT}% (≈${cash.pct.toFixed(2)}% blended on this txn).`
              : `10% accelerated on ${bucket} (shared ₹${LIVE_PLUS_ACCEL_CAP_INR.toLocaleString("en-IN")}/mo cap).`,
        };
      }
      if (isLivePlusMarketplaceExcluded(merch, cat, input.today)) {
        return {
          pct: LIVE_PLUS_BASE_PCT,
          label: "HSBC Live+",
          reason: livePlusMyntraPromoActive(input.today)
            ? `Amazon / Flipkart are excluded from Live+ 10% — only ${LIVE_PLUS_BASE_PCT}% base. Prefer Amazon Pay ICICI for Amazon.`
            : `Amazon / Flipkart / Myntra are excluded from Live+ 10% — only ${LIVE_PLUS_BASE_PCT}% base. Prefer Amazon Pay ICICI for Amazon.`,
        };
      }
      if (livePlusZeroBase(merch, cat)) {
        return {
          pct: 0,
          label: "HSBC Live+",
          reason: "Hospital / healthcare / local transport earn 0% post-reval (not even 1.5% base). Use only if you need ₹25k/30d welcome volume.",
        };
      }
      return {
        pct: LIVE_PLUS_BASE_PCT,
        label: "HSBC Live+",
        reason: `Not an accelerated category here → ${LIVE_PLUS_BASE_PCT}% base. Live+ 10% is for dining / food / grocery / utilities / shopping (Myntra promo till 31 Oct 2026).`,
      };
    }
    case "hdfc_regalia_gold": {
      const none = regaliaNoPoints(cat, merch);
      if (none) return { pct: 0, label: "Regalia Gold", reason: `No Regalia Gold points on ${none}.` };
      return { pct: 1.25, label: "Regalia Gold", reason: "5 RP/₹200 ≈ 1.25% at SmartBuy value. 5X only at Myntra / Nykaa / Reliance Digital / M&S, and 5–10X on SmartBuy travel." };
    }
    default:
      return null;
  }
}

/** Rank options by total ₹ return (feasible first), build the result. */
/**
 * Amex monthly-count value when a gift-card purchase is bought as separate vouchers
 * (each voucher is its own card charge), plus the MRCC ₹20K amount share on the total.
 */
function amexSplitVoucherBonus(
  input: RecommendInput,
  cardId: "amex_mrcc" | "amex_gold",
  paid: number,
  maxVouchers = 5
): { inr: number; vouchers: number; note: string } {
  const daysLeft = daysLeftInMonth(input.today);
  const gold = cardId === "amex_gold";
  const need = gold ? 6 : 4;
  const minTxn = gold ? 1000 : 1500;
  const done = gold
    ? (input.goldThisMonthTxnsAt1k ?? input.goldMonthlyTxnsDone ?? 0)
    : (input.mrccThisCycleTxnsAt1500 ?? input.mrccMonthlyTxnsDone ?? 0);
  const remaining = Math.max(0, need - done);
  const vouchers = Math.min(remaining, Math.floor(paid / minTxn), Math.max(1, maxVouchers));
  let txnInr = 0;
  if (vouchers > 0 && (vouchers === remaining || remaining <= daysLeft + 1)) {
    txnInr = vouchers === remaining ? 580 : (580 * vouchers) / remaining;
  }
  let amtInr = 0;
  let amtNote = "";
  if (!gold) {
    const closed = { ...input, mrccThisCycleTxnsAt1500: 4, mrccMonthlyTxnsDone: 4 };
    const m = mrccMilestoneBonus(closed, paid);
    amtInr = m?.inr ?? 0;
    if (amtInr > 0) amtNote = (input.mrccThisCycleAmount ?? input.mrccMonthlyAmount ?? 0) + paid >= 20000 ? " + completes ₹20K amount (+₹580)" : ` + ${inr(amtInr)} toward ₹20K`;
  }
  const n = Math.max(1, vouchers);
  const note = vouchers > 0
    ? `${maxVouchers === 1 ? "One charge" : vouchers === 1 ? "One voucher" : `${vouchers} separate vouchers`} of ≥${inr(minTxn)} → ${vouchers === remaining ? `completes ${need}-txn part (+₹580)` : `${done + vouchers}/${need} txns (+${inr(txnInr)})`}${amtNote}${amexPostingRisk(daysLeft)}`
    : amtNote.replace(/^ \+ /, "");
  return { inr: txnInr + amtInr, vouchers: n, note };
}

type GcPayer = { cardId: string; name: string; earnInr: number; bonusInr: number; earnPct: number; pros: string[]; cons: string[]; worstPct?: number; vouchers?: number };

/** Which cards can pay for a brand GC on this platform, and what each earns on the paid amount. */
function brandGcPayers(input: RecommendInput, store: string, paid: number, maxVouchers = 5): GcPayer[] {
  const out: GcPayer[] = [];
  if (paid <= 0) return out;
  const has = (id: string) => isRoutableCard(id) && !!getCardById(id);
  const pvOf = (id: string, d: number) => getCardById(id)?.pointValue ?? d;
  const add = (p: GcPayer) => { if (has(p.cardId)) out.push(p); };

  if (store === "SmartBuy") {
    const pv = pvOf("hdfc_regalia_gold", 0.5);
    const baseRp = Math.floor(paid / 200) * REGALIA_BASE_RP_PER_200;
    const headroom = Math.max(0, Math.min(3000, 4000 - (input.regaliaSmartBuyBonusRp ?? 0)));
    const bonusRp = Math.min(smartBuyBonusRp(paid, 5), headroom, 2000);
    const unlocks = regaliaUnlocks(input, paid);
    add({
      cardId: "hdfc_regalia_gold", name: "Regalia Gold (SmartBuy 5X)",
      earnInr: (baseRp + bonusRp) * pv, bonusInr: unlocks.inr, earnPct: (((baseRp + bonusRp) * pv) / paid) * 100,
      worstPct: ((baseRp * pv) / paid) * 100,
      pros: [`5X on SmartBuy vouchers: ${(baseRp + bonusRp).toLocaleString("en-IN")} RP ≈ ${inr((baseRp + bonusRp) * pv)} at ₹${pv}/RP`, ...unlocks.notes],
      cons: [
        bonusRp < smartBuyBonusRp(paid, 5)
          ? `Bonus capped: only ${bonusRp.toLocaleString("en-IN")} of ${smartBuyBonusRp(paid, 5).toLocaleString("en-IN")} bonus RP count (2,000 a day, 3,000 a month on vouchers) — split across days for the rest`
          : "Voucher bonus capped at 3,000 RP a month (inside the 4,000 SmartBuy cap) and 2,000 a day",
        "If the listing you pick shows 2% instead of 7.5%, enter that % — the 5X still applies",
      ],
    });
    return out;
  }

  if (store === "ShopWise") {
    const pv = pvOf("amex_gold", 0.58);
    for (const [id, mult] of [["amex_gold", 5], ["amex_mrcc", 2]] as const) {
      const pct = (mult / 50) * pv * 100;
      const split = amexSplitVoucherBonus(input, id, paid, maxVouchers);
      add({
        cardId: id, name: `${id === "amex_gold" ? "Amex Gold" : "Amex MRCC"} (ShopWise ${mult}X)`,
        earnInr: paid * pct / 100, bonusInr: split.inr, earnPct: pct, vouchers: split.vouchers,
        pros: [`${mult}X MR on ShopWise ≈ ${pct.toFixed(2)}%`, split.note].filter(Boolean),
        cons: ["ShopWise may add a convenience fee on some brands — check the checkout total", "Bonus MR capped at 25,000 a month"],
      });
    }
    return out;
  }

  if (store === "Direct") {
    for (const id of ["amex_mrcc", "amex_gold"] as const) {
      const m = amexSplitVoucherBonus(input, id, paid, 1);
      add({ cardId: id, name: id === "amex_gold" ? "Amex Gold" : "Amex MRCC", earnInr: paid * AMEX_BASE_PCT / 100, bonusInr: m.inr, earnPct: AMEX_BASE_PCT,
        pros: [`${AMEX_BASE_PCT.toFixed(2)}% base MR`, m.note].filter(Boolean), cons: ["Check the store takes Amex"] });
    }
    const unlocks = regaliaUnlocks(input, paid);
    add({ cardId: "hdfc_regalia_gold", name: "Regalia Gold", earnInr: paid * 0.0125, bonusInr: unlocks.inr, earnPct: 1.25,
      pros: ["1.25% base (5 RP/₹200)", ...unlocks.notes], cons: [] });
    const bobPct = input.channel === "offline_pos" ? 0.75 : bob5xPct(input, paid);
    add({ cardId: "bob_eterna", name: "BOB Eterna", earnInr: paid * bobPct / 100, bonusInr: 0, earnPct: bobPct, pros: [`${bobPct.toFixed(2)}%`], cons: [] });
    if (input.amazonPayIciciIssued !== false) {
      add({ cardId: "amazon_pay_icici", name: "Amazon Pay ICICI", earnInr: paid * 0.01, bonusInr: 0, earnPct: 1, pros: ["1%"], cons: [] });
    }
    const pv = pvOf("idfc_indigo", 0.45);
    add({ cardId: "idfc_indigo", name: "IDFC IndiGo", earnInr: paid * 3 * pv / 100, bonusInr: 0, earnPct: 3 * pv, pros: [`${(3 * pv).toFixed(2)}%`], cons: [] });
    return out;
  }

  // GyFTR / CRED / Amazon: the card's normal earn on a gift-card purchase.
  if (store === "Amazon") {
    if (input.amazonPayIciciIssued !== false) {
      add({ cardId: "amazon_pay_icici", name: "Amazon Pay ICICI", earnInr: paid * 0.02, bonusInr: 0, earnPct: 2,
        pros: ["2% cashback on Amazon gift-card purchases"], cons: ["Gift cards earn 2%, not the 5% Amazon shopping rate"] });
    }
    for (const id of ["amex_mrcc", "amex_gold"] as const) {
      const split = amexSplitVoucherBonus(input, id, paid, maxVouchers);
      add({
        cardId: id, name: id === "amex_gold" ? "Amex Gold" : "Amex MRCC",
        earnInr: paid * AMEX_BASE_PCT / 100, bonusInr: split.inr, earnPct: AMEX_BASE_PCT, vouchers: split.vouchers,
        pros: [`${AMEX_BASE_PCT.toFixed(2)}% base MR`, split.note].filter(Boolean),
        cons: split.vouchers > 1 ? [`Place ${split.vouchers} separate Amazon orders so each is its own Amex charge`] : [],
      });
    }
  } else if (input.amazonPayIciciIssued !== false) {
    add({ cardId: "amazon_pay_icici", name: "Amazon Pay ICICI", earnInr: paid * 0.01, bonusInr: 0, earnPct: 1, pros: ["1% outside Amazon"], cons: [] });
  }
  {
    const unlocks = regaliaUnlocks(input, paid);
    add({ cardId: "hdfc_regalia_gold", name: "Regalia Gold", earnInr: paid * 0.0125, bonusInr: unlocks.inr, earnPct: 1.25,
      pros: ["1.25% base (5 RP/₹200)", ...unlocks.notes], cons: ["5X only when the voucher is bought on SmartBuy"] });
  }
  {
    const pct = bob5xPct(input, paid);
    add({ cardId: "bob_eterna", name: "BOB Eterna", earnInr: paid * pct / 100, bonusInr: 0, earnPct: pct, worstPct: 0.75,
      pros: [`${pct.toFixed(2)}% if BOB books the voucher as online shopping (5X)`],
      cons: ["Gift-card sites may code as non-shopping → only 0.75%; check the points on the statement"] });
  }
  add({ cardId: "hsbc_live_plus", name: "HSBC Live+", earnInr: paid * 0.015, bonusInr: 0, earnPct: 1.5,
    pros: ["1.5% cashback"], cons: ["Gift cards don't get the 10% shopping rate"] });
  {
    const pv = pvOf("idfc_indigo", 0.45);
    const pct = 3 * pv;
    add({ cardId: "idfc_indigo", name: "IDFC IndiGo", earnInr: paid * pct / 100, bonusInr: 0, earnPct: pct,
      pros: [`3 BluChips/₹100 ≈ ${pct.toFixed(2)}%`], cons: ["BluChips only redeem on IndiGo flights"] });
  }
  return out;
}

type GcLeg = { deal: GiftCardDeal; payer: GcPayer; face: number; vouchers: number; disc: number; paid: number; total: number };
type GcPlan = { legs: GcLeg[]; rest: GcPayer | null; restAmt: number; total: number };

const GC_WHERE: Record<string, string> = {
  SmartBuy: "HDFC SmartBuy (opens Gyftr)",
  ShopWise: "Amex ShopWise",
  CRED: "CRED → Store",
  Amazon: "Amazon (Gift Cards)",
  GyFTR: "gyftr.com",
};

const val = (p: GcPayer | null) => (p ? p.earnInr + p.bonusInr : 0);

/** Fewest fixed-denomination vouchers adding up to `total` (largest first). */
function denomBreakdown(denoms: number[], total: number): number[] {
  const out: number[] = [];
  let left = total;
  for (const d of [...denoms].sort((a, b) => b - a)) {
    while (left >= d) { out.push(d); left -= d; }
  }
  return out;
}

/** Voucher totals reachable with at most maxN fixed-denomination vouchers: total → fewest vouchers. */
function denomSums(denoms: number[], cap: number, maxN: number): Map<number, number> {
  const all = new Map<number, number>();
  let frontier = [0];
  for (let n = 1; n <= maxN; n++) {
    const next: number[] = [];
    for (const s of frontier) {
      for (const d of denoms) {
        const t = s + d;
        if (t > cap || all.has(t)) continue;
        all.set(t, n);
        next.push(t);
      }
    }
    frontier = next;
  }
  return all;
}

/**
 * Best single-platform plans and the best two-platform split for a brand purchase.
 * The vouchers can't exceed the bill (unused balance lapses), at most `maxPerBill` vouchers fit
 * on one bill, and whatever the vouchers don't cover is paid by card at checkout. Legs and the
 * checkout card must all be different cards, so per-card milestone value is never counted twice.
 */
function brandGcPlans(input: RecommendInput, amt: number, deals: GiftCardDeal[]): { singles: GcPlan[]; pair: GcPlan | null } {
  const maxPerBill = Math.min(...deals.map((d) => d.maxPerBill ?? 5));
  const step = Math.max(100, Math.ceil(amt / 60 / 100) * 100);
  const legs: GcLeg[] = [];
  for (const d of deals) {
    const keep = 1 - d.discountPct / 100;
    const mrccGap = 20000 - (input.mrccThisCycleAmount ?? input.mrccMonthlyAmount ?? 0);
    const keyFaces = [1000, 1500, mrccGap].filter((x) => x > 0).map((x) => Math.ceil(x / keep / 100) * 100);
    const faces: [number, number][] = d.denoms
      ? Array.from(denomSums(d.denoms, amt, maxPerBill).entries())
      : [...Array.from({ length: Math.floor(amt / step) }, (_, i) => (i + 1) * step), ...keyFaces, amt]
          .filter((f, i, a) => f >= (d.minFace ?? 500) && f <= amt && a.indexOf(f) === i)
          .map((f) => [f, 1] as [number, number]);
    for (const [face, nv] of faces) {
      const disc = (face * d.discountPct) / 100;
      const paid = face - disc;
      for (const p of brandGcPayers(input, d.store, paid, maxPerBill)) {
        const vouchers = Math.max(nv, p.vouchers ?? 1);
        if (vouchers > maxPerBill) continue;
        legs.push({ deal: d, payer: p, face, vouchers, disc, paid, total: disc + p.earnInr + p.bonusInr });
      }
    }
  }
  const restCache = new Map<number, GcPayer[]>();
  const restBest = (r: number, used: string[]): GcPayer | null => {
    if (r <= 0) return null;
    let list = restCache.get(r);
    if (!list) {
      list = brandGcPayers(input, "Direct", r).sort((a, b) => b.earnInr + b.bonusInr - (a.earnInr + a.bonusInr));
      restCache.set(r, list);
    }
    return list.find((p) => !used.includes(p.cardId)) ?? null;
  };

  const bestByRoute = new Map<string, GcPlan>();
  for (const l of legs) {
    const restAmt = amt - l.face;
    const rest = restBest(restAmt, [l.payer.cardId]);
    const plan: GcPlan = { legs: [l], rest, restAmt, total: l.total + val(rest) };
    const k = `${l.deal.store}|${l.payer.cardId}`;
    if (!bestByRoute.has(k) || plan.total > bestByRoute.get(k)!.total) bestByRoute.set(k, plan);
  }
  const singles = Array.from(bestByRoute.values()).sort((a, b) => b.total - a.total);

  let pair: GcPlan | null = null;
  for (let i = 0; i < legs.length; i++) {
    const a = legs[i];
    for (let j = i + 1; j < legs.length; j++) {
      const b = legs[j];
      if (a.payer.cardId === b.payer.cardId || a.face + b.face > amt || a.vouchers + b.vouchers > maxPerBill) continue;
      const restAmt = amt - a.face - b.face;
      const rest = restBest(restAmt, [a.payer.cardId, b.payer.cardId]);
      const total = a.total + b.total + val(rest);
      if (!pair || total > pair.total) pair = { legs: a.face >= b.face ? [a, b] : [b, a], rest, restAmt, total };
    }
  }
  return { singles, pair };
}

function gcPlanOption(input: RecommendInput, amt: number, plan: GcPlan, opts: { prefix?: string; gainInr?: number; extraCons?: string[] } = {}): RouteOption {
  const card = (p: GcPayer) => p.name.replace(/ \(.*\)$/, "");
  const brand = plan.legs[0].deal.merchantLabel;
  const legText = (l: GcLeg) =>
    `${inr(l.face)} ${l.deal.store}${l.deal.discountPct > 0 ? ` (${l.deal.discountPct}% off)` : ""} + ${card(l.payer)}`;
  const legLine = (l: GcLeg) => `${legText(l)} → ${inr(l.total)}`;
  const legStep = (l: GcLeg) => {
    const fixed = l.deal.denoms ? ` (${denomBreakdown(l.deal.denoms, l.face).map((d) => inr(d)).join(" + ")})` : "";
    const sep = !l.deal.denoms && l.vouchers > 1 ? ` as ${l.vouchers} separate orders (one card charge each)` : "";
    return `${GC_WHERE[l.deal.store] ?? l.deal.store} → ${brand}: ${inr(l.face)} of vouchers${fixed}${sep}, pay with ${card(l.payer)}`;
  };
  const restText = plan.rest && plan.restAmt > 0 ? `${inr(plan.restAmt)} by ${card(plan.rest)} at checkout` : "";
  const split = plan.legs.length > 1;
  const discounts = plan.legs.reduce((s, l) => s + l.disc, 0);
  const earn = plan.legs.reduce((s, l) => s + l.payer.earnInr, 0) + (plan.rest?.earnInr ?? 0);
  const bonus = plan.legs.reduce((s, l) => s + l.payer.bonusInr, 0) + (plan.rest?.bonusInr ?? 0);
  const vouchers = plan.legs.reduce((s, l) => s + l.vouchers, 0);
  const worst = discounts + plan.legs.reduce((s, l) => s + (l.paid * (l.payer.worstPct ?? l.payer.earnPct)) / 100, 0);
  const terms = Array.from(new Set(plan.legs.flatMap((l) => (l.deal.terms ?? "").split("; ")).filter(Boolean)));
  const main = plan.legs[0];
  return mkOption(amt, {
    cardId: main.payer.cardId,
    label: `${opts.prefix ?? ""}${split ? "Split: " : ""}${plan.legs.map(legText).join(" · ")}${restText ? ` · ${restText}` : ""}`,
    effectivePct: (plan.total / amt) * 100,
    baseRewardInr: discounts + earn,
    bonusRewardInr: bonus,
    worstCasePct: (worst / amt) * 100,
    pros: [
      ...(split ? plan.legs.map(legLine) : [`${main.deal.discountPct > 0 ? `${main.deal.discountPct}% off (${inr(main.disc)}) — you pay ${inr(main.paid)}` : "No discount on the voucher"}`]),
      ...(restText ? [`${restText} → ${inr(val(plan.rest))}`] : []),
      ...(opts.gainInr ? [`${inr(opts.gainInr)} more than the best single route`] : []),
      ...plan.legs.flatMap((l) => l.payer.pros.slice(split ? 1 : 0)),
    ],
    cons: [
      ...(opts.extraCons ?? []),
      `${vouchers} voucher${vouchers > 1 ? "s" : ""} on one bill (limit ${main.deal.maxPerBill ?? 5}); vouchers can't exceed the bill — unused balance lapses`,
      ...terms,
      ...plan.legs.flatMap((l) => l.payer.cons.slice(0, 1)),
      ...(split || restText ? [`Log each card's part as its own expense so every card's counters move`] : []),
    ],
    rationale: `${plan.legs.map(legLine).join("; ")}${restText ? `; ${restText} → ${inr(val(plan.rest))}` : ""} — ${inr(plan.total)} (${((plan.total / amt) * 100).toFixed(1)}%) in total.`,
    steps: [
      ...plan.legs.map(legStep),
      `Redeem the voucher codes at ${brand} checkout${restText ? `, pay the remaining ${inr(plan.restAmt)} with ${card(plan.rest!)}` : ""}`,
    ],
  });
}

/**
 * Brand gift-card routes (e.g. Titan): every platform × card and the best two-platform split.
 * Store-only vouchers are used only when the purchase itself is in-store.
 */
function buildBrandGiftCardOptions(input: RecommendInput, amt: number, liveCredPct?: number): RouteOption[] {
  const text = `${input.merchant || ""} ${input.category || ""}`;
  const all = findBrandGcDeals(text, input.giftCardRateOverrides || {}).map((d) =>
    d.store === "CRED" && liveCredPct ? { ...d, discountPct: liveCredPct } : d
  );
  if (!all.length || amt < 500) return [];
  const online = input.channel !== "offline_pos";
  const usable = online ? all.filter((d) => d.redeem !== "store") : all;
  const margin = Math.max(50, amt * 0.003);
  const out: RouteOption[] = [];

  let topTotal = 0;
  if (usable.length) {
    const { singles, pair } = brandGcPlans(input, amt, usable);
    topTotal = singles[0]?.total ?? 0;
    if (pair && pair.total > topTotal + margin) {
      out.push(gcPlanOption(input, amt, pair, { gainInr: pair.total - topTotal }));
      topTotal = pair.total;
    }
    const perStore = new Map<string, number>();
    for (const s of singles) {
      const st = s.legs[0].deal.store;
      const n = perStore.get(st) ?? 0;
      if (n >= 2 || out.length >= 7) continue;
      perStore.set(st, n + 1);
      out.push(gcPlanOption(input, amt, s));
    }
  }

  return out;
}


function finalize(
  options: RouteOption[],
  input: RecommendInput,
  amt: number,
  isForeign: boolean,
  ck: { mid: number; min: number; max: number; zone: string } | null
): RecommendationResult {
  // Inject the proper Kiwi option (exclusion-aware, milestone-aware) for any
  // non-foreign expense — in-person UPI scan & pay is near-universal in India.
  // Skip for in-app movie checkout (buildKiwiOption also returns 0%, but don't clutter).
  const movieApp = isMovieExpense(input.merchant || "", input.category || "") &&
    input.channel === "merchant_app";
  if (!isForeign && !movieApp && !options.some((o) => o.cardId === "yes_kiwi")) {
    options.push(buildKiwiOption(input, amt));
  }
  if (!movieApp && !options.some((o) => o.cardId === "hdfc_regalia_gold")) {
    options.push(...buildRegaliaOptions(input, amt, isForeign));
  }

  // ---- Amazon Pay ICICI: welcome coupon STACKS with the card's own cashback ----
  // Paying inside Amazon.in with the ICICI card earns the welcome coupon AND the card's
  // base rate (5%/3% on Amazon shopping, 2% on bills/recharges/partner merchants) together.
  if (input.amazonPayIciciIssued !== false) {
    const prime = input.primeMember !== false;
    const welcome = findWelcomeOffer(input.merchant || "", input.category || "", input.amazonWelcomeClaimed || []);
    if (welcome) {
      const welcomeCash = Math.min(amt * (welcome.pctBack / 100), welcome.capInr);
      const isAmazonShop = welcome.id === "amz_shop";
      const baseRate = isAmazonShop ? (prime ? 5 : 3) : 2; // bills/recharges/partner = 2%
      const baseCash = amt * (baseRate / 100);
      // Cashkaro Amazon link stacks on top (you must click through Cashkaro FIRST and pay with the card)
      const ckAmz = amazonPlatformCashkaro(input.category || "", amt, input.cashkaroPctOverride);
      const ckInr = ckAmz?.inr ?? 0;
      const total = welcomeCash + baseCash + ckInr;
      if (total > 0) {
        options.push(mkOption(amt, {
          cardId: "amazon_pay_icici",
          label: `Cashkaro → Amazon Pay ICICI — welcome (${welcome.label}) + ${baseRate}% card`,
          effectivePct: (total / amt) * 100,
          baseRewardInr: baseCash + ckInr,
          bonusRewardInr: welcomeCash,
          cashkaroSuggested: !!ckAmz,
          worstCasePct: ((welcomeCash + baseCash) / amt) * 100, // if Cashkaro doesn't track
          bestCasePct: ((welcomeCash + baseCash + (ckAmz?.bestInr ?? 0)) / amt) * 100,
          pros: [
            `Welcome ${inr(welcomeCash)} + card ${baseRate}% (${inr(baseCash)})${ckInr > 0 ? ` + Cashkaro ${inr(ckInr)}` : ""} = ${inr(total)} total — all STACK`,
            "One-time welcome coupon — grab it on this first transaction",
          ],
          cons: ["Welcome is one-time & capped", "Pay with the CARD (not Amazon Pay balance) so Cashkaro tracks", "Confirm the offer is live in Amazon app → Amazon Pay ICICI → Offers"],
          rationale: `Click the Cashkaro Amazon link first, then on Amazon.in the welcome coupon stacks with the card's ${baseRate}% AND Cashkaro: ${inr(welcomeCash)} + ${inr(baseCash)} + ${inr(ckInr)} = ${inr(total)}.${ckAmz ? ` (${ckAmz.note})` : ""}`,
          steps: [
            "Open Cashkaro → search Amazon → tap the relevant link (Shopping / Recharge & Bills)",
            "It opens Amazon.in → go to the relevant section",
            `Pay ${inr(amt)} with the Amazon Pay ICICI CARD (not balance)`,
            `Get ${inr(welcomeCash)} welcome + ${inr(baseCash)} (${baseRate}% card) + ${inr(ckInr)} Cashkaro = ${inr(total)}`,
          ],
        }));
      }
    }
  }

  // ---- ShopWise → Amazon Pay voucher funding route (universal for Amazon-Pay-payable spends) ----
  // Buy an Amazon Pay gift voucher with Amex Gold via ShopWise (5× MR ≈ 5.8%), load it to
  // Amazon Pay, then pay the bill/recharge/Amazon order with the balance.
  {
    const apText = `${input.category || ""} ${input.merchant || ""}`.toLowerCase();
    const apPayable = /utilit|electric|mobile|recharge|broadband|\btv\b|dth|gas|water|amazon/.test(apText);
    const alreadyShopwise = options.some((o) => o.label.toLowerCase().includes("shopwise"));
    if (!isForeign && apPayable && !alreadyShopwise) {
      const left = 10000 - (input.goldShopwiseUsedThisMonth ?? 0);
      options.push(mkOption(amt, {
        cardId: "amex_gold",
        label: "ShopWise → Amazon Pay voucher → pay via Amazon Pay balance",
        effectivePct: SHOPWISE_NET_PCT,
        feasible: left >= 100,
        feasibilityNote: left < amt ? `Only ${inr(Math.max(0, left))} ShopWise headroom left this month (₹10K/mo cap)` : undefined,
        pros: [`5× MR on the voucher ≈ 5.8%, minus 1.77% ShopWise fee = ${SHOPWISE_NET_PCT}% net`, "Amazon Pay balance pays recharges / utility bills / Amazon"],
        cons: ["₹10K/mo ShopWise voucher cap", "ShopWise charges 1.5%+GST convenience fee (already netted)", "Two steps: buy voucher, then pay the bill"],
        rationale: `Buy an Amazon Pay gift voucher with Amex Gold on ShopWise (5× MR ≈ 5.8% − 1.77% fee = ${SHOPWISE_NET_PCT}% net), load it to Amazon Pay, then pay this bill/recharge from that balance.`,
        steps: [
          "Open ShopWise → buy an Amazon Pay voucher with Amex Gold (5×; 1.5%+GST fee applies)",
          "Load the voucher to your Amazon Pay balance",
          `Pay ${inr(amt)} from Amazon Pay balance (Recharges & Bills / checkout)`,
          `≈${SHOPWISE_NET_PCT}% net after the ShopWise fee`,
        ],
      }));
    }
  }

  // ---- Gift-card funding stacks (CRED / CheQ / Brand) ----
  // Rank catalog stable/typical rates. Ask only for volatile deals or unknown brands.
  const theatre = theatreFromInput(input, input.merchant || "", input.category || "");
  const gcMatchText = [
    input.merchant || "",
    input.category || "",
    theatre === "pvr" ? "pvr" :
      theatre === "cinepolis" ? "cinepolis" :
      theatre === "inox" ? "inox" :
      theatre === "bms" ? "bookmyshow" :
      theatre === "district" ? "district" : "",
  ].filter(Boolean).join(" ");
  const gcDeals = findGiftCardDeals(gcMatchText, "", input.giftCardRateOverrides || {});
  const liveCredPct = input.credGiftCardPctOverride && input.credGiftCardPctOverride > 0 ? input.credGiftCardPctOverride : undefined;
  const moviesAlreadyHasGc =
    isMovieExpense(input.merchant || "", input.category || "") &&
    options.some((o) => o.cardId === "giftcard");
  const merchLabel = input.merchant?.trim() || "this store";
  let giftCardAsk: { label: string; hintPct?: string; message: string } | undefined;
  let rankedAnyGc = moviesAlreadyHasGc;

  for (const d of gcDeals) {
    if (moviesAlreadyHasGc && (d.store === "CRED" || d.store === "Woohoo" || d.store === "GyFTR" || d.store === "magicpin" || d.store === "Amazon")) continue;
    const applies = d.store !== "CRED" || credLivePctAppliesToDeal(d.merchantLabel, input, input.merchant || "", input.category || "") || !liveCredPct;
    // When user entered a live CRED % for a specific theatre, don't apply it to unrelated CRED brands.
    const credApplies = d.store === "CRED"
      ? (!liveCredPct || credLivePctAppliesToDeal(d.merchantLabel, input, input.merchant || "", input.category || ""))
      : true;
    const ranked = rankingGiftCardPct(d, input.giftCardRateOverrides || {}, liveCredPct, credApplies);
    if (!ranked) {
      if (!giftCardAsk && d.confidence === "volatile") {
        giftCardAsk = {
          label: `${d.store} → ${d.merchantLabel}`,
          hintPct: String(d.discountPct),
          message: `${d.merchantLabel} gift-card % rotates — open ${d.store === "CRED" ? "CRED → Store" : d.store} and enter the live % to rank that stack.`,
        };
      }
      continue;
    }
    if (!applies && d.store === "CRED" && liveCredPct) continue;

    const { pct: usePct, source } = ranked;
    const ckBonus = ck && ck.zone === "reliable" ? (ck.min === ck.max ? ck.mid : ck.mid * 0.85) : 0;
    const eff = usePct + ckBonus;
    rankedAnyGc = true;
    const srcTag = source === "live" ? " · live" : source === "catalog" ? "" : " · saved";
    options.push(mkOption(amt, {
      cardId: "giftcard",
      label: `${d.store} gift card (${usePct}% off${srcTag}) → ${ckBonus > 0 ? "Cashkaro → " : ""}${d.merchantLabel}`,
      effectivePct: eff,
      cashkaroSuggested: ckBonus > 0,
      worstCasePct: usePct,
      bestCasePct: eff + (ckBonus > 0 ? (ck!.max - ck!.mid) * 0.85 : 0),
      pros: [
        `${usePct}% off via ${d.store}${source === "catalog" ? " (catalog)" : source === "live" ? " (you entered)" : " (Settings)"}`,
        ckBonus > 0 ? `+ ~${ck!.mid}% Cashkaro at ${d.merchantLabel}` : "",
        d.coinFunded ? "Coins/chips can boost on select drops" : "",
      ],
      cons: [
        source === "catalog" && d.confidence === "typical"
          ? "Optional: enter live % in Recommend if CRED/CheQ shows a different number"
          : "Pay for the GC via UPI / a card that rewards GC purchases",
      ],
      rationale: `Buy a ${d.merchantLabel} gift card at ${usePct}% off on ${d.store}${ckBonus > 0 ? `, then Cashkaro (~${ck!.mid}%)` : ""}, pay with the GC balance.`,
      steps: [
        `Open ${d.store} → buy ${d.merchantLabel} GC (${usePct}% off)`,
        ckBonus > 0 ? `Cashkaro → ${d.merchantLabel}` : `Shop at ${d.merchantLabel}`,
        "Pay with the gift-card balance",
      ],
    }));
  }

  // Live CRED % for a brand not in catalog.
  if (liveCredPct != null && !moviesAlreadyHasGc && !isForeign && !findBrandGcDeals(gcMatchText).some((d) => d.store === "CRED")) {
    const alreadyCred = options.some((o) => o.cardId === "giftcard" && /cred/i.test(o.label) && o.label.includes(`${liveCredPct}%`));
    if (!alreadyCred && gcDeals.every((d) => d.store !== "CRED" || rankingGiftCardPct(d, input.giftCardRateOverrides || {}, liveCredPct) == null)) {
      const ckBonus = ck && ck.zone === "reliable" ? (ck.min === ck.max ? ck.mid : ck.mid * 0.85) : 0;
      rankedAnyGc = true;
      options.push(mkOption(amt, {
        cardId: "giftcard",
        label: `CRED gift card (${liveCredPct}% off · live) → ${ckBonus > 0 ? "Cashkaro → " : ""}${merchLabel}`,
        effectivePct: liveCredPct + ckBonus,
        cashkaroSuggested: ckBonus > 0,
        worstCasePct: liveCredPct,
        bestCasePct: liveCredPct + ckBonus,
        pros: [`${liveCredPct}% off via CRED (you entered)`, ckBonus > 0 ? `+ Cashkaro` : ""].filter(Boolean),
        cons: ["Confirm the GC works at this merchant"],
        rationale: `Live CRED ${liveCredPct}% for ${merchLabel}.`,
        steps: [`CRED → Store → ${merchLabel} GC at ${liveCredPct}%`, "Pay with GC balance"],
      }));
    }
  }

  if (!isForeign && !moviesAlreadyHasGc) {
    const brandGc = buildBrandGiftCardOptions(input, amt, liveCredPct);
    if (brandGc.length) {
      options.push(...brandGc);
      rankedAnyGc = true;
    }
  }

  // Ask only when brand is unknown OR a volatile deal matched without live %.
  if (!giftCardAsk && !rankedAnyGc && isUnknownGiftCardBrand(input.merchant || "", input.category || "") && !isForeign) {
    giftCardAsk = {
      label: `CRED Store → ${merchLabel}`,
      hintPct: "5",
      message: `No catalog rate for ${merchLabel}. If CRED/CheQ has a gift card, enter the live % to compare that stack.`,
    };
  }
  // If we already ranked a catalog/live GC, drop unknown-brand asks (keep volatile asks).
  if (rankedAnyGc && giftCardAsk && !/rotates/i.test(giftCardAsk.message)) {
    giftCardAsk = undefined;
  }

  // ---- Universal Amazon Pay rail (Amazon ICICI stacks) ----
  // Amazon Pay accepts many payments (bills/recharges/Amazon/insurance/partner merchants like
  // BookMyShow). Paying via Amazon Pay with the ICICI card earns 5% (Amazon) / 2% (bills/partner),
  // stacks Cashkaro, and is liquid cashback. Other cards via Amazon Pay just earn their normal
  // rate (= paying direct), so only the ICICI bonus route is worth surfacing here.
  if (!isForeign && input.channel !== "offline_pos" && amazonPayable(input.category || "", input.merchant || "") && !options.some((o) => o.cardId === "amazon_pay_icici")) {
    const isAmazonShop = /amazon/.test(`${input.category} ${input.merchant}`.toLowerCase()) && !/recharge|bill/.test(`${input.category}`.toLowerCase());
    const rate = isAmazonShop ? (input.primeMember !== false ? 5 : 3) : 2;
    const ckAmz = amazonPlatformCashkaro(input.category || "", amt, input.cashkaroPctOverride);
    const ckInr = ckAmz?.inr ?? 0;
    const base = amt * (rate / 100);
    options.push(mkOption(amt, {
      cardId: "amazon_pay_icici",
      label: ckInr > 0 ? `Cashkaro → Amazon Pay ICICI (${rate}% + Cashkaro)` : `Pay via Amazon Pay with ICICI (${rate}%)`,
      effectivePct: ((base + ckInr) / amt) * 100,
      baseRewardInr: base + ckInr,
      cashkaroSuggested: !!ckAmz,
      worstCasePct: rate,
      pros: [`${rate}% cashback via Amazon Pay${ckInr > 0 ? ` + Cashkaro ${inr(ckInr)}` : ""}`, "Liquid (Amazon Pay balance)"],
      cons: ["Only where the platform accepts Amazon Pay", "Pay with the card (not balance) so Cashkaro tracks"],
      rationale: `Amazon Pay accepts this payment — paying with the Amazon Pay ICICI card earns ${rate}%${ckInr > 0 ? ` and the Cashkaro Amazon link adds ${inr(ckInr)}` : ""}.`,
      steps: [ckInr > 0 ? "Open Cashkaro → Amazon link first" : "Open Amazon Pay", `Pay ${inr(amt)} with Amazon Pay ICICI`, `${rate}% back as Amazon Pay balance`],
    }));
  }

  // ---- Universal BOB Eterna welcome push (60-day ₹50K → ₹2,500 window) ----
  // While the welcome window is open, EVERY decent spend (any category) should be a candidate for
  // BOB Eterna, because each rupee drives the ₹50K milestone — even excluded MCCs count toward it.
  {
    const bobW = bobWelcomeBonus(input, amt);
    if (bobW && !options.some((o) => o.cardId === "bob_eterna" && /welcome/i.test(o.label))) {
      options.push(mkOption(amt, {
        cardId: "bob_eterna",
        label: "BOB Eterna (welcome push to ₹50K)",
        effectivePct: 0.75 + (bobW.inr / amt) * 100,
        baseRewardInr: amt * 0.0075,
        bonusRewardInr: bobW.inr,
        pros: [bobW.note, "Inside the 60-day welcome window — every spend drives the ₹50K → ₹2,500 bonus (all categories count)"],
        cons: ["Base only 0.75% on non-5× categories — the value is the welcome milestone, not the base rate"],
        rationale: `You're inside the BOB 60-day welcome window — ${bobW.note} Route most decent spends here until you hit ₹50K; the marginal value far exceeds the base 0.75%.`,
        steps: ["Pay with BOB Eterna", `Drives the ₹50K welcome milestone (₹2,500 bonus)`],
      }));
    }
  }

  // ---- Universal HSBC Live+ welcome push (30-day ₹25K → ₹1,000) ----
  // Same pattern as BOB: every eligible spend during the window drives the welcome, including
  // categories that only earn 1.5% (or 0% hospital/transport) base.
  {
    const lpW = livePlusWelcomeBonus(input, amt);
    if (lpW && !options.some((o) => o.cardId === "hsbc_live_plus" && (o.bonusRewardInr > 0 || /welcome/i.test(o.label)))) {
      const zero = livePlusZeroBase(input.merchant || "", input.category || "");
      const basePct = zero ? 0 : LIVE_PLUS_BASE_PCT;
      const baseInr = amt * (basePct / 100);
      options.push(mkOption(amt, {
        cardId: "hsbc_live_plus",
        label: zero
          ? "HSBC Live+ (welcome push — 0% base on healthcare/transport)"
          : "HSBC Live+ (welcome push to ₹25k/30d)",
        effectivePct: ((baseInr + lpW.inr) / amt) * 100,
        baseRewardInr: baseInr,
        bonusRewardInr: lpW.inr,
        pros: [lpW.note, "Inside 30-day welcome — every Live+ spend drives the ₹1,000 bonus (need HSBC app login too)"],
        cons: [
          zero ? "This MCC earns 0% base post-reval — value is welcome only" : `Base only ${LIVE_PLUS_BASE_PCT}% outside accelerated cats`,
          "Prefer Live+ 10% categories (dining/food/grocery/utilities/shopping) when available",
        ],
        rationale: `You're inside the Live+ ₹25k/30-day welcome window — ${lpW.note}`,
        steps: ["Pay with HSBC Live+", "Log into HSBC India app if you haven't", `Builds toward ₹25k welcome (₹1,000 cashback)`],
      }));
    }
  }

  // ---- Universal Amex monthly-milestone fillers (Gold 6×₹1K, MRCC 4×₹1.5K + ₹20K) ----
  // Considered for EVERY eligible expense (not just generic), so the engine surfaces the high
  // value of completing a monthly milestone — esp. the final txn (full ₹500). Skipped for
  // Amex-excluded categories (fuel/insurance/rent/wallet/tax) which don't count.
  // Foreign rows are netted for the Amex markup in applyForexNetting, so a charge that
  // completes ₹580–₹870 of monthly MR can still beat 0%-forex cards.
  if (input.channel !== "upi" && input.channel !== "upi_normal") {
    const gB = amexExcluded(input.category || "", "amex_gold") ? null : goldMilestoneBonus(input, amt);
    if (gB && gB.inr > 0 && !options.some((o) => o.cardId === "amex_gold" && /milestone/i.test(o.label))) {
      options.push(mkOption(amt, {
        cardId: "amex_gold",
        label: "Amex Gold (fills 6-txn monthly milestone)",
        effectivePct: AMEX_BASE_PCT + (gB.inr / amt) * 100,
        baseRewardInr: amt * AMEX_BASE_PCT / 100,
        bonusRewardInr: gB.inr,
        pros: [gB.note],
        cons: ["Needs ≥₹1K per txn"],
        rationale: `Routing this to Amex Gold ${gB.note}`,
        steps: ["Pay with Amex Gold", "Counts toward the 6×₹1K monthly milestone"],
      }));
    }
    const mB = amexExcluded(input.category || "", "amex_mrcc") ? null : mrccMilestoneBonus(input, amt);
    if (mB && mB.inr > 0 && !options.some((o) => o.cardId === "amex_mrcc" && /MRCC/i.test(o.label))) {
      options.push(mkOption(amt, {
        cardId: "amex_mrcc",
        label: mB.label,
        effectivePct: AMEX_BASE_PCT + (mB.inr / amt) * 100,
        baseRewardInr: amt * AMEX_BASE_PCT / 100,
        bonusRewardInr: mB.inr,
        pros: [mB.note],
        cons: ["One big spend still counts as only 1 of 4 ≥₹1.5k txns"],
        rationale: mB.note,
        steps: ["Pay with Amex MRCC", "Counts toward the open monthly MRCC part"],
      }));
    }
  }

  // ---- GyFTR / HDFC debit: tracked on /debit & claims — not ranked vs credit stacks ----

  // Categories where chasing card rewards is wrong (hard routes already said debit/UPI).
  const rewardDeadCat = /fuel|petrol|diesel|insurance|\brent\b|\btax\b|govt|government|wallet|gift\s*card|investment|trading/.test(
    `${input.category || ""} ${input.merchant || ""}`.toLowerCase()
  );

  // ---- Universal ANNUAL-milestone push (SBI, IDFC, Amex PT/MRCC, BOB ₹5L, Live+ ₹2L) ----
  // Fold into ranking ONLY when completing or near-finish (close). Far-away "progress"
  // (e.g. BOB ₹5L with ₹1L left → +₹3 on a ₹302 Swiggy) must NOT outrank Amex ShopWise
  // fee-recovery / monthly Gold txn routes. Soft-note progress on existing rows only.
  // Never let thin annual progress outrank intentional 0% advice on fuel/rent/insurance/tax.
  // Foreign: still score completing unlocks — applyForexNetting subtracts markup.
  if (input.channel !== "upi" && input.channel !== "upi_normal") {
    for (const cardId of ["sbi_simplyclick", "idfc_indigo", "amex_plat_travel", "amex_mrcc", "bob_eterna", "hsbc_live_plus", "hdfc_regalia_gold"]) {
      if ((cardId === "amex_plat_travel" || cardId === "amex_mrcc") && amexExcluded(input.category || "", cardId)) continue;
      const mb = annualMilestoneBonus(cardId, input, amt);
      if (!mb || mb.inr < 0.5) continue;
      // A branch that already scored this milestone carries its note; other bonuses
      // (portal discounts, vouchers) on the same card must not block it.
      if (options.some((o) => o.cardId === cardId && (o.pros.includes(mb.note) || o.rationale.includes(mb.note)))) continue;
      if (rewardDeadCat && mb.kind !== "completing") continue;
      if (isForeign && mb.kind !== "completing") continue;
      if (cardId === "bob_eterna" && mb.threshold === 50000) continue;
      if (cardId === "hsbc_live_plus" && mb.threshold === 25000) continue;

      const ranksBonus = mb.kind === "completing" || mb.kind === "close";

      const existing = options
        .filter((o) => o.cardId === cardId && o.feasible !== false)
        .sort((a, b) => b.totalRewardInr - a.totalRewardInr)[0];
      if (existing) {
        existing.pros = [...existing.pros, mb.note];
        if (ranksBonus) {
          existing.bonusRewardInr += mb.inr;
          existing.totalRewardInr += mb.inr;
          existing.effectivePct = amt > 0 ? (existing.totalRewardInr / amt) * 100 : existing.effectivePct;
          if (!/milestone/i.test(existing.label)) {
            existing.label =
              mb.thresholds && mb.thresholds.length > 1
                ? `${existing.label} · +${mb.thresholds.map((t) => inr(t)).join(" + ")} milestones`
                : `${existing.label} · +${inr(mb.threshold)} milestone`;
          } else if (mb.thresholds && mb.thresholds.length > 1 && mb.kind === "completing") {
            existing.label = milestoneCompletesLabel(getCardById(cardId)?.short ?? cardId, mb);
          }
        }
        continue;
      }

      // Standalone annual-only rows: completing/close only (no far progress fillers).
      if (!ranksBonus) continue;
      const baseEval = genericCardEval(cardId, input, isForeign);
      const basePct = baseEval?.pct ?? 0;
      const eff = basePct + (mb.inr / amt) * 100;
      if (mb.kind === "close" && eff <= basePct + 0.2) continue;
      const short = getCardById(cardId)?.short ?? cardId;
      options.push(mkOption(amt, {
        cardId,
        label: milestoneCompletesLabel(short, mb).replace(" milestone", " annual milestone").replace(" milestones", " annual milestones"),
        effectivePct: eff,
        baseRewardInr: (amt * basePct) / 100,
        bonusRewardInr: mb.inr,
        pros: [mb.note],
        cons: mb.kind === "close"
          ? [`This spend alone won't unlock — need ≥${inr(mb.threshold - ytdForCard(cardId, input))} more`]
          : ["Annual-milestone value assumes you'll actually reach the threshold this cycle"],
        rationale: `Routing this to ${short}: ${mb.note}`,
        steps: [
          `Pay with ${short}`,
          mb.thresholds && mb.thresholds.length > 1
            ? `Unlocks ${mb.thresholds.map((t) => inr(t)).join(" + ")} annual milestones`
            : `Builds toward the ${inr(mb.threshold)} annual milestone`,
        ],
      }));
    }
  }

  // ---- Normal UPI (PhonePe / GPay) — always available, 0% (last resort) ----
  if (!isForeign && input.channel !== "upi_normal" && !options.some((o) => o.cardId === "upi")) {
    options.push(mkOption(amt, {
      cardId: "upi",
      label: "Normal UPI (PhonePe / GPay) — 0%",
      effectivePct: 0,
      baseRewardInr: 0,
      pros: [],
      cons: ["No card rewards — last resort, or for categories every card excludes"],
      rationale: "Direct bank UPI earns nothing. Only use if no card/route applies or the category is reward-excluded everywhere.",
      steps: [`Pay ${inr(amt)} via PhonePe / GPay UPI`],
    }));
  }

  // Ensure every active card has at least a reasoning entry so the user always
  // sees WHY a card (incl. Kiwi/Scapia/SBI) was not the top pick.
  const present = new Set(options.map((o) => o.cardId));
  const active = ["amex_gold", "amex_plat_travel", "amex_mrcc", "scapia", "idfc_indigo", "bob_eterna", "yes_kiwi", "sbi_simplyclick", "hsbc_live_plus", "hdfc_regalia_gold"];
  if (input.amazonPayIciciIssued !== false) active.push("amazon_pay_icici");

  for (const id of active) {
    if (present.has(id)) continue;
    // Don't inject filler cards that invent yield on fuel/rent/insurance/tax.
    if (rewardDeadCat) continue;
    // Don't inject a dead Kiwi row for in-app movie checkout (already skipped above).
    if (id === "yes_kiwi" && movieApp) continue;
    const g = genericCardEval(id, input, isForeign);
    if (!g) continue;
    const reward = amt * (g.pct / 100);
    options.push({
      cardId: id,
      label: g.label,
      effectivePct: g.pct,
      baseRewardInr: reward,
      bonusRewardInr: 0,
      totalRewardInr: reward,
      feasible: true,
      pros: [],
      cons: [g.reason],
      cashkaroSuggested: false,
      worstCasePct: g.pct,
      bestCasePct: g.pct,
      steps: [],
      rationale: g.reason,
    });
  }

  // ---- Amazon order-level offer (entered by the user at checkout) ----
  // e.g. "Cashback on orders above ₹1398 → ₹200 to Amazon Pay Wallet". These promos are
  // captured by paying via Amazon Pay, so we attach them to the Amazon Pay ICICI routes
  // (which is how you also bank the extra 5%). We can't know them, so the user inputs them.
  const amazonOrderCb = input.amazonOrderCashbackInr ?? 0;
  const isAmazonExpense = /amazon/.test(`${input.category} ${input.merchant}`.toLowerCase());
  if (amazonOrderCb > 0 && isAmazonExpense) {
    for (const o of options) {
      if (o.cardId !== "amazon_pay_icici") continue;
      o.bonusRewardInr += amazonOrderCb;
      o.totalRewardInr += amazonOrderCb;
      o.effectivePct = (o.totalRewardInr / amt) * 100;
      o.worstCasePct = o.effectivePct;
      o.bestCasePct = o.effectivePct;
      o.pros = [...o.pros, `+ ${inr(amazonOrderCb)} Amazon order offer (you entered)`];
    }
  }

  // Tag each option with liquidity + a redemption range, then rank by ₹ return
  // (matches the Return column). Liquidity is a near-tie breaker only — locked
  // BluChips/Scapia coins used to dunk a higher-₹ row below a lower cash row and
  // made the list look "out of order" vs the % shown.
  const LIQ_WEIGHT: Record<string, number> = { cash: 1.0, flexible: 0.9, locked: 0.7 };
  if (isForeign) applyForexNetting(options, amt);
  if (isForeign) applyVisaPowerTravel(options, input, amt);
  const unique = dedupeGiftCardOptions(options);
  // Keep distinct stacks per card (Agoda vs Booking vs Visa portal; CRED PVR vs Cinepolis).
  // Old bestByCard hid runner-up OTAs / GCs that share a cardId.
  const bestByRoute = new Map<string, RouteOption>();
  for (const o of unique) {
    const key = `${o.cardId}::${routeFamilyKey(o.label)}`;
    const prev = bestByRoute.get(key);
    if (!prev || o.totalRewardInr > prev.totalRewardInr || (o.totalRewardInr === prev.totalRewardInr && o.bonusRewardInr > prev.bonusRewardInr)) {
      bestByRoute.set(key, o);
    }
  }
  // Single gate for closed cards. Callers may still build a route for one (cheap, and
  // keeps each branch's logic simple); dropping them here is what guarantees a closed
  // card is never ranked, shown as an alternative, or able to trigger a tip.
  const deduped = [...bestByRoute.values()].filter((o) => isRoutableCard(o.cardId));
  for (const o of deduped) {
    o.liquidity = liquidityOf(o.cardId, o.label);
    const rng = pointsRange(o.cardId, o.label, o.totalRewardInr, o.effectivePct, amt);
    if (rng) o.redemptionRange = { worstPct: rng.worstPct, bestPct: rng.bestPct };
    // UPI-tagged spends: only RuPay CC UPI (Kiwi / IDFC) or bank UPI stay feasible.
    if (
      (input.channel === "upi" || input.channel === "upi_normal") &&
      o.cardId !== "yes_kiwi" &&
      o.cardId !== "idfc_indigo" &&
      o.cardId !== "upi" &&
      o.cardId !== "cash" &&
      o.feasible !== false
    ) {
      o.feasible = false;
      o.feasibilityNote = [
        o.feasibilityNote,
        "UPI rail — Amex/Visa/MC can't pay a UPI ID. Use IDFC RuPay or Kiwi RuPay, or ask for a card POS.",
      ]
        .filter(Boolean)
        .join(" · ");
    }
    // Credit limit. A card that can't carry the amount is not a route, however good its
    // rate — on a big-ticket spend the best-paying card is often simply too small, and
    // crowning it sends you to a counter for a guaranteed decline. `creditLimit` is the
    // sanctioned limit, not live headroom (we don't track outstanding balances), so a
    // near-limit spend is flagged rather than blocked.
    const limit = getCardById(o.cardId)?.creditLimit ?? 0;
    if (limit > 0 && amt > limit && o.feasible !== false) {
      o.feasible = false;
      o.feasibilityNote = [
        o.feasibilityNote,
        `${inr(amt)} exceeds this card's ${inr(limit)} limit — it will decline. Split the spend or use a higher-limit card.`,
      ]
        .filter(Boolean)
        .join(" · ");
    } else if (limit > 0 && amt > limit * 0.8 && o.feasible !== false) {
      o.cons = [
        ...o.cons,
        `Uses ${Math.round((amt / limit) * 100)}% of the ${inr(limit)} limit — may decline if anything is already outstanding, and spikes utilisation on your report.`,
      ];
    }
    if (!o.ifCardNotAllowed) {
      o.ifCardNotAllowed = cardDeclinedFallbackFor(input, amt, o.cardId);
    }
  }
  const score = (o: RouteOption) => o.totalRewardInr * (LIQ_WEIGHT[o.liquidity ?? "cash"] ?? 1);
  const ranked = [...deduped].sort((a, b) => {
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    // Primary: rupee return (same number the Return column shows)
    const dInr = b.totalRewardInr - a.totalRewardInr;
    // Near-tie = within 0.1% of the spend; a flat ₹ floor flipped visibly different % on small carts.
    const band = Math.max(1, amt * 0.001);
    if (Math.abs(dInr) > band) return dInr;
    // Near-ties: prefer more liquid rewards (cash > flexible MR > travel-locked)
    return score(b) - score(a);
  });

  // Amex is often declined on POS / checkout even when Visa/MC work — attach next-best non-Amex.
  const isAmex = (id: string) => id === "amex_gold" || id === "amex_plat_travel" || id === "amex_mrcc";
  for (const o of ranked) {
    if (!isAmex(o.cardId)) continue;
    const next = ranked.find(
      (r) =>
        r !== o &&
        r.feasible !== false &&
        !isAmex(r.cardId) &&
        r.cardId !== "giftcard" // GC funding still often needs a card; prefer a real plastic/UPI
    );
    if (!next) continue;
    const short = getCardById(next.cardId)?.short ?? (
      next.cardId === "yes_kiwi" ? "Kiwi" :
      next.cardId === "upi" ? "UPI" :
      next.cardId === "amazon_pay_icici" ? "Amazon Pay ICICI" :
      next.cardId
    );
    o.ifAmexNotAccepted = {
      label: `If Amex not accepted → ${short} (${next.effectivePct.toFixed(2)}%)`,
      cardId: next.cardId,
      routeLabel: next.label,
      effectivePct: next.effectivePct,
      steps: [
        `Skip Amex — many POS / checkouts reject Amex even when other cards work`,
        `Pay with ${short}: ${next.label}`,
        ...(next.steps.slice(0, 2)),
      ],
      rationale: `Amex acceptance is spotty on Indian POS and some apps. Next-best non-Amex in this ranking is ${short} at ${next.effectivePct.toFixed(2)}% (≈ ${inr(next.totalRewardInr)}).`,
    };
  }

  const best = ranked[0];
  const card = pickCard(best.cardId);
  const alternatives = ranked.slice(1); // full ranked list, with reasons

  // Milestone nudge: prefer real monthly Amex fee-recovery (Gold 6×₹1k / MRCC) over thin
  // far-away annual "build" noise. Don't tip when best already carries substantial milestone value.
  const bestFeedsMilestone =
    best.cardId === "yes_kiwi" ||
    best.bonusRewardInr > Math.max(1, amt * 0.05) ||
    /completes|welcome|fills monthly|still need|6-txn|4-txn|Batch ShopWise/i.test(
      `${best.label} ${best.pros.join(" ")}`
    );
  let milestoneTip: RecommendationResult["milestoneTip"];
  if (!bestFeedsMilestone) {
    const tipScore = (o: RouteOption): number => {
      const text = `${o.label} ${o.pros.join(" ")} ${o.rationale}`;
      let s = o.bonusRewardInr;
      if (/Batch ShopWise|Gold txn|6-txn|4-txn|fills monthly|MRCC/i.test(text)) s += 80;
      if (/Amex Gold|amex_gold|amex_mrcc/i.test(`${o.cardId} ${text}`)) s += 40;
      if (/welcome|completes/i.test(text)) s += 30;
      // Far annual progress is noise on small carts
      if (/Builds .+ left|pro-rata/i.test(text) && o.bonusRewardInr < Math.max(15, amt * 0.05)) s -= 100;
      return s;
    };
    let feeder: RouteOption | undefined = ranked
      .filter(
        (o) =>
          o.feasible &&
          o.cardId !== best.cardId &&
          (o.bonusRewardInr > 1 || /Batch ShopWise/i.test(o.label))
      )
      .sort((a, b) => tipScore(b) - tipScore(a))[0];
    if (feeder && tipScore(feeder) < 5) feeder = undefined;
    if (!feeder) {
      const kiwi = ranked.find((o) => o.feasible && o.cardId === "yes_kiwi" && o.effectivePct >= 2);
      if (kiwi && best.effectivePct - kiwi.effectivePct <= 2.5) feeder = kiwi;
    }
    // Explicit Amex fee-recovery tip when Live+/BOB win a tiny food cart but Gold still open
    const merch = (input.merchant || "").toLowerCase();
    const cat = (input.category || "").toLowerCase();
    if (!feeder && (merch.includes("swiggy") || cat === "swiggy" || merch.includes("zomato")) && amt < 1000) {
      const goldDone = input.goldThisMonthTxnsAt1k ?? input.goldMonthlyTxnsDone ?? 0;
      if (goldDone < 6) {
        const batch = ranked.find((o) => o.cardId === "amex_gold" && /Batch ShopWise/i.test(o.label));
        if (batch) feeder = batch;
      }
    }
    if (feeder) {
      const giveUp = Math.max(0, +(best.effectivePct - feeder.effectivePct).toFixed(2));
      const why = feeder.cardId === "yes_kiwi"
        ? "progresses your Kiwi Neon cycle toward the 3% / 4% / 5% YTD true-up milestones (minus CB already earned)"
        : /Batch ShopWise/i.test(feeder.label)
          ? "keeps Amex Gold fee-positive: one of 6× ≥₹1k ShopWise Swiggy days this month"
          : (feeder.pros.find((p) => /milestone|welcome|cycle|fills|completes|Gold txn|Builds/i.test(p)) || feeder.rationale || "progresses a milestone");
      milestoneTip = {
        cardId: feeder.cardId,
        label: feeder.label,
        effectivePct: feeder.effectivePct,
        giveUpPct: giveUp,
        note: `${why} — ${
          /Batch ShopWise/i.test(feeder.label)
            ? `buy a ₹1k Swiggy voucher now (~${feeder.effectivePct.toFixed(1)}% MR, no ShopWise fee + Gold progress). Live+ is better ₹/₹ on this tiny cart alone, but skipping Amex while fees are unpaid is the expensive mistake.`
            : `you'd earn ${feeder.effectivePct.toFixed(2)}% here (giving up ~${giveUp.toFixed(2)}% vs the top pick) but build toward a milestone bonus worth far more.`
        }`,
      };
    }
  }

  const effectiveRange = pointsRange(best.cardId, best.label, best.totalRewardInr, best.effectivePct, amt) ?? undefined;
  const claimTips = buildClaimTips(input, best, ranked);

  return {
    card,
    path: best.label,
    effectivePct: best.effectivePct,
    worstCasePct: best.worstCasePct,
    bestCasePct: best.bestCasePct,
    rewardInr: best.totalRewardInr,
    rationale: best.rationale,
    caveats: best.cons.filter(Boolean),
    cashkaroSuggested: best.cashkaroSuggested,
    best,
    alternatives,
    effectiveRange,
    milestoneTip,
    claimTips: claimTips.length ? claimTips : undefined,
    askLiveRates: giftCardAsk ? { giftCard: giftCardAsk } : undefined,
  };
}
