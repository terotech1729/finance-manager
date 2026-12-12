import type { AppState } from "./storage";
import { getCardById } from "./cards";
import { isSmartBuySpend, regalia5xBrand, regaliaSmartBuyKind, smartBuyBonusRp } from "./regalia";

/**
 * Advance (sign 1) or undo (sign −1) Regalia Gold's monthly accelerator counters:
 * 5X-brand spend and SmartBuy bonus RP.
 */
export function applyRegaliaMonthly(next: AppState, amt: number, category = "", merchant = "", sign: 1 | -1 = 1): void {
  if (regalia5xBrand(merchant, category)) {
    next.regalia5xMonthSpend = Math.max(0, (next.regalia5xMonthSpend ?? 0) + sign * amt);
    return;
  }
  if (!isSmartBuySpend(merchant, category)) return;
  const sb = regaliaSmartBuyKind(merchant, category);
  if (!sb) return;
  next.regaliaSmartBuyBonusRp = Math.max(0, (next.regaliaSmartBuyBonusRp ?? 0) + sign * smartBuyBonusRp(amt, sb.multiple));
}

/** A catalogue card that hasn't been issued yet — "applied" or "future". */
export function isUnissuedCard(cardId: string): boolean {
  const s = getCardById(cardId)?.status;
  return s === "applied" || s === "future";
}

/**
 * SBI SimplyCLICK annual-fee waiver: eligible retail only.
 * Typically excludes fuel, rent, tax/govt, wallets/GCs, EMI, insurance, cash advances.
 */
export function sbiFeeWaiverEligible(category = "", merchant = ""): boolean {
  const c = `${category} ${merchant}`.toLowerCase();
  if (/fuel|petrol|diesel|hpcl|bpcl|iocl|indian\s*oil/.test(c)) return false;
  if (/\brent\b|landlord|nobroker|redgirraffe/.test(c)) return false;
  if (/\btax\b|govt|government|income\s*tax|gst\s*payment|municipality|property\s*tax/.test(c)) return false;
  if (/wallet|gift\s*card|gyftr|smartbuy\s*gc/.test(c)) return false;
  if (/\bemi\b|loan\s*repay|balance\s*transfer|cash\s*advance/.test(c)) return false;
  if (/insurance|policybazaar|\blic\b/.test(c)) return false;
  return true;
}

/**
 * Apply a real card spend to the milestone/cycle counters for that card.
 * Shared by the manual transaction logger and the bill-reconciliation tool.
 * UPI / cash / gift-card / "other" are independent and pass through with no effect.
 */
export function applyCardSpend(
  next: AppState,
  cardId: string,
  amt: number,
  rewardInr: number,
  effectivePct?: number,
  category?: string,
  merchant?: string
): void {
  // A card you haven't been issued yet can't accrue anything, so spend logged against it
  // must not advance milestone counters. Deliberately NOT gated on `isRoutableCard`:
  // that would also exclude "closed", and since `reverseCardSpend` has no such guard,
  // editing an old closed-card transaction would subtract on the reverse and skip the
  // re-apply, silently draining the historical total.
  if (isUnissuedCard(cardId)) return;

  if (cardId === "amex_plat_travel") next.ptccEligibleSpend += amt;
  if (cardId === "amex_mrcc") {
    next.mrccCycleSpend += amt;
    next.mrccThisCycleAmount += amt;
    if (amt >= 1500) next.mrccThisCycleTxnsAt1500 = Math.min(4, next.mrccThisCycleTxnsAt1500 + 1);
  }
  if (cardId === "bob_eterna") {
    next.bobYtdSpend += amt;
    next.bobCycleSpend5x += amt;
    next.bobQuarterSpend = (next.bobQuarterSpend ?? 0) + amt;
    if (next.bobYtdSpend >= 50000) next.bobWelcomeUnlocked = true;
  }
  if (cardId === "sbi_simplyclick") {
    next.sbiYtdSpend += amt;
    if (sbiFeeWaiverEligible(category, merchant)) next.sbiFeeWaiverSpend += amt;
  }
  if (cardId === "idfc_indigo") next.idfcYtdSpend += amt;
  if (cardId === "hsbc_live_plus") {
    next.hsbcLivePlusYtdSpend += amt;
    if ((effectivePct ?? 0) >= 9 || rewardInr >= amt * 0.09) {
      next.livePlusAccelCashbackUsedThisMonth += Math.min(rewardInr || amt * 0.1, amt * 0.1);
    }
  }
  if (cardId === "scapia") next.scapiaMonthlySpend += amt;
  if (cardId === "hdfc_regalia_gold") {
    next.regaliaYtdSpend = (next.regaliaYtdSpend ?? 0) + amt;
    next.regaliaQuarterSpend = (next.regaliaQuarterSpend ?? 0) + amt;
    applyRegaliaMonthly(next, amt, category, merchant);
  }
  if (cardId === "amex_gold" && amt >= 1000) next.goldThisMonthTxnsAt1k = Math.min(6, next.goldThisMonthTxnsAt1k + 1);
  if (cardId === "yes_kiwi") {
    next.kiwiNeonCycleSpend += amt;
    next.kiwiCashback += rewardInr / 0.25;
    next.kiwiLifetimeEarned += rewardInr;
  }
}

const clamp0 = (n: number) => (n < 0 ? 0 : n);

/**
 * Undo the milestone/cycle effect of a previously-applied card spend.
 */
export function reverseCardSpend(
  next: AppState,
  cardId: string,
  amt: number,
  rewardInr: number,
  effectivePct?: number,
  category?: string,
  merchant?: string
): void {
  if (cardId === "amex_plat_travel") next.ptccEligibleSpend = clamp0(next.ptccEligibleSpend - amt);
  if (cardId === "amex_mrcc") {
    next.mrccCycleSpend = clamp0(next.mrccCycleSpend - amt);
    next.mrccThisCycleAmount = clamp0(next.mrccThisCycleAmount - amt);
    if (amt >= 1500) next.mrccThisCycleTxnsAt1500 = clamp0(next.mrccThisCycleTxnsAt1500 - 1);
  }
  if (cardId === "bob_eterna") {
    next.bobYtdSpend = clamp0(next.bobYtdSpend - amt);
    next.bobCycleSpend5x = clamp0(next.bobCycleSpend5x - amt);
    next.bobQuarterSpend = clamp0((next.bobQuarterSpend ?? 0) - amt);
    next.bobWelcomeUnlocked = next.bobYtdSpend >= 50000;
  }
  if (cardId === "sbi_simplyclick") {
    next.sbiYtdSpend = clamp0(next.sbiYtdSpend - amt);
    if (sbiFeeWaiverEligible(category, merchant)) {
      next.sbiFeeWaiverSpend = clamp0(next.sbiFeeWaiverSpend - amt);
    }
  }
  if (cardId === "idfc_indigo") next.idfcYtdSpend = clamp0(next.idfcYtdSpend - amt);
  if (cardId === "hsbc_live_plus") {
    next.hsbcLivePlusYtdSpend = clamp0(next.hsbcLivePlusYtdSpend - amt);
    if ((effectivePct ?? 0) >= 9 || rewardInr >= amt * 0.09) {
      next.livePlusAccelCashbackUsedThisMonth = clamp0(
        next.livePlusAccelCashbackUsedThisMonth - Math.min(rewardInr || amt * 0.1, amt * 0.1)
      );
    }
  }
  if (cardId === "scapia") next.scapiaMonthlySpend = clamp0(next.scapiaMonthlySpend - amt);
  if (cardId === "hdfc_regalia_gold") {
    next.regaliaYtdSpend = clamp0((next.regaliaYtdSpend ?? 0) - amt);
    next.regaliaQuarterSpend = clamp0((next.regaliaQuarterSpend ?? 0) - amt);
    applyRegaliaMonthly(next, amt, category, merchant, -1);
  }
  if (cardId === "amex_gold" && amt >= 1000) next.goldThisMonthTxnsAt1k = clamp0(next.goldThisMonthTxnsAt1k - 1);
  if (cardId === "yes_kiwi") {
    next.kiwiNeonCycleSpend = clamp0(next.kiwiNeonCycleSpend - amt);
    next.kiwiCashback = clamp0(next.kiwiCashback - rewardInr / 0.25);
    next.kiwiLifetimeEarned = clamp0(next.kiwiLifetimeEarned - rewardInr);
  }
}

/** Amex program thresholds — used for counting milestone txns, not for forcing voucher face. */
export const GOLD_TXN_MIN_INR = 1000;
export const GOLD_TXN_TARGET = 6;
export const MRCC_TXN_MIN_INR = 1500;
export const MRCC_TXN_TARGET = 4;

export type ShopwiseBalanceKind = "swiggy" | "amazon_pay" | "none";

export type ShopwiseVoucherLog = {
  cardId: string;
  /** Number of separate ShopWise voucher purchases. */
  units: number;
  /** Face value of each voucher (₹). Any amount; milestone count only if ≥ card threshold. */
  facePerUnit: number;
  balanceKind?: ShopwiseBalanceKind;
};

export type ShopwiseVoucherResult = {
  ok: boolean;
  units: number;
  facePerUnit: number;
  totalInr: number;
  qualifyingTxns: number;
  goldDone: number;
  goldLeft: number;
  mrccTxnsDone: number;
  mrccTxnsLeft: number;
  mrccAmount: number;
  swiggyMoneyBalance: number;
  amazonPayBalance: number;
  message?: string;
};

/**
 * Log ShopWise voucher purchases on an Amex card.
 * Units × face are user-entered; Gold counts each unit with face ≥₹1k (cap 6),
 * MRCC counts each unit with face ≥₹1.5k (cap 4) and adds total to cycle amount.
 */
export function recordShopwiseVouchers(
  next: AppState,
  log: ShopwiseVoucherLog
): ShopwiseVoucherResult {
  const units = Math.max(0, Math.floor(Number(log.units) || 0));
  const facePerUnit = Math.max(0, Math.round(Number(log.facePerUnit) || 0));
  const totalInr = units * facePerUnit;
  const snapshot = (): ShopwiseVoucherResult => ({
    ok: false,
    units: 0,
    facePerUnit,
    totalInr: 0,
    qualifyingTxns: 0,
    goldDone: next.goldThisMonthTxnsAt1k ?? 0,
    goldLeft: Math.max(0, GOLD_TXN_TARGET - (next.goldThisMonthTxnsAt1k ?? 0)),
    mrccTxnsDone: next.mrccThisCycleTxnsAt1500 ?? 0,
    mrccTxnsLeft: Math.max(0, MRCC_TXN_TARGET - (next.mrccThisCycleTxnsAt1500 ?? 0)),
    mrccAmount: next.mrccThisCycleAmount ?? 0,
    swiggyMoneyBalance: next.swiggyMoneyBalance ?? 0,
    amazonPayBalance: next.amazonPayBalance ?? 0,
  });

  if (units < 1 || facePerUnit < 1) {
    return { ...snapshot(), message: "Enter units and face ₹ per voucher" };
  }

  next.goldShopwiseUsedThisMonth = (next.goldShopwiseUsedThisMonth ?? 0) + totalInr;

  let qualifyingTxns = 0;
  if (log.cardId === "amex_gold") {
    qualifyingTxns = facePerUnit >= GOLD_TXN_MIN_INR ? units : 0;
    next.goldThisMonthTxnsAt1k = Math.min(
      GOLD_TXN_TARGET,
      (next.goldThisMonthTxnsAt1k ?? 0) + qualifyingTxns
    );
  } else if (log.cardId === "amex_mrcc") {
    qualifyingTxns = facePerUnit >= MRCC_TXN_MIN_INR ? units : 0;
    next.mrccThisCycleAmount = (next.mrccThisCycleAmount ?? 0) + totalInr;
    next.mrccCycleSpend = (next.mrccCycleSpend ?? 0) + totalInr;
    next.mrccThisCycleTxnsAt1500 = Math.min(
      MRCC_TXN_TARGET,
      (next.mrccThisCycleTxnsAt1500 ?? 0) + qualifyingTxns
    );
  } else if (log.cardId === "amex_plat_travel") {
    next.ptccEligibleSpend = (next.ptccEligibleSpend ?? 0) + totalInr;
  }

  const balanceKind = log.balanceKind ?? "none";
  if (balanceKind === "swiggy") {
    next.swiggyMoneyBalance = (next.swiggyMoneyBalance ?? 0) + totalInr;
  } else if (balanceKind === "amazon_pay") {
    next.amazonPayBalance = (next.amazonPayBalance ?? 0) + totalInr;
  }

  return {
    ok: true,
    units,
    facePerUnit,
    totalInr,
    qualifyingTxns,
    goldDone: next.goldThisMonthTxnsAt1k ?? 0,
    goldLeft: Math.max(0, GOLD_TXN_TARGET - (next.goldThisMonthTxnsAt1k ?? 0)),
    mrccTxnsDone: next.mrccThisCycleTxnsAt1500 ?? 0,
    mrccTxnsLeft: Math.max(0, MRCC_TXN_TARGET - (next.mrccThisCycleTxnsAt1500 ?? 0)),
    mrccAmount: next.mrccThisCycleAmount ?? 0,
    swiggyMoneyBalance: next.swiggyMoneyBalance ?? 0,
    amazonPayBalance: next.amazonPayBalance ?? 0,
  };
}
