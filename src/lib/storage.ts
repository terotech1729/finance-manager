import type { Transaction, Investment, Holding, Contribution } from "./types";
import type { Note } from "./notes";
import type { Trip } from "./travel/itinerary/trips";
import { thisMonthKey, newId, statementCycleRange, todayLocal } from "./utils";
import { calQuarterKey, getCardById, REGALIA_ISSUE_DATE } from "./cards";
import { applyRegaliaMonthly, sbiFeeWaiverEligible } from "./spendTracking";
import { amexMonthTxns } from "./amexMonthly";

/** Scapia Federal lounge / airport privileges — ₹20k per billing cycle (statement day 24 → 25…24). */
export const SCAPIA_LOUNGE_CYCLE_INR = 20000;
export const SCAPIA_STATEMENT_DAY = 24;

const KEYS = {
  TXNS: "ccm.transactions.v1",
  STATE: "ccm.state.v1",
  INVESTMENTS: "ccm.investments.v1",
  HOLDINGS: "ccm.holdings.v1",
  NOTES: "ccm.notes.v1",
  TRIPS: "ccm.trips.v1",
  /** Account the cached data belongs to — guards against one user seeing another's numbers. */
  OWNER: "ccm.owner.v1",
} as const;

export type AppState = {
  // Per-card cycle tracking
  ptccEligibleSpend: number;
  mrccCycleSpend: number;
  bobYtdSpend: number;
  bobCycleSpend5x: number;
  /** BOB spend in the CURRENT calendar quarter — decides NEXT quarter's unlimited lounge. */
  bobQuarterSpend: number;
  /** BOB spend in the PRECEDING calendar quarter — decides THIS quarter's lounge access. */
  bobPriorQuarterSpend: number;
  sbiYtdSpend: number; // SimplyCLICK ONLINE voucher tracker (₹1L / ₹2L)
  sbiFeeWaiverSpend: number; // Eligible retail toward annual-fee reversal (fee-anniversary year)
  idfcYtdSpend: number;
  hsbcLivePlusYtdSpend: number;
  livePlusAccelCashbackUsedThisMonth: number;
  /** Regalia Gold spend in the current card year (from issue date) — ₹4L waiver, ₹5L / ₹7.5L vouchers. */
  regaliaYtdSpend: number;
  /** Regalia Gold spend this calendar quarter — ₹1.5L voucher and ₹60K lounge gate. */
  regaliaQuarterSpend: number;
  /** Regalia Gold spend at the 5X brands this calendar month (bonus stops at ~₹50K). */
  regalia5xMonthSpend: number;
  /** SmartBuy accelerated bonus RP earned this calendar month (cap 4,000). */
  regaliaSmartBuyBonusRp: number;
  regaliaIssueDate: string;
  regaliaYearKey?: string;
  regaliaQuarterKey?: string;
  /** Scapia spend in current statement cycle (25→24); lounge unlock at ₹20k. */
  scapiaMonthlySpend: number;
  kiwiNeonCycleSpend: number;
  // Calendar-month / cycle milestone counters
  goldThisMonthTxnsAt1k: number;
  mrccThisCycleTxnsAt1500: number;
  mrccThisCycleAmount: number;
  goldShopwiseUsedThisMonth: number;
  /** Idle Swiggy Money from ShopWise vouchers (spend here before buying more). */
  swiggyMoneyBalance: number;
  bobBogoUsedThisMonth: boolean; // BOB Eterna District BOGO movie used this calendar month
  livePlusBogoUsedThisMonth: boolean; // HSBC Live+ District/BMS cinema BOGO used this calendar month
  // Welcome windows
  bobEternaIssueDate: string;
  bobWelcomeUnlocked: boolean;
  amazonPayIciciIssueDate: string;
  hsbcLivePlusIssueDate: string;
  hsbcWelcomeClaimed: boolean; // ₹1k welcome @ ₹25k/30d already credited
  // SBI SimplyCLICK period anchors (not calendar year)
  sbiFeeAnniversaryDate: string; // last / next fee post date (YYYY-MM-DD); waiver year runs from day after
  sbiOnlineYearStart: string; // start of current ONLINE voucher year (from statement reset)
  /** Amex MRCC renewal-fee post date; the ₹1.5L waiver year runs from here to the next fee. */
  mrccFeeDate: string;
  /** Amex Gold renewal-fee post date (no waiver on Gold — kept for the fee calendar). */
  goldFeeDate: string;
  // Amazon Pay balance (idle gift-card money)
  amazonPayBalance: number;
  // Amazon Pay ICICI one-time welcome coupons already used (offer ids)
  amazonWelcomeClaimed: string[];
  // Live gift-card discount overrides, keyed by "STORE:Merchant" → % off (you enter from CRED/CheQ app)
  giftCardRateOverrides: Record<string, number>;
  // Credit-card bill / repayment tracker, keyed by "cardId:YYYY-MM"
  bills: Record<string, { billAmount: number; paid: boolean }>;
  // Calendar month the monthly counters belong to (auto-resets when the month rolls over).
  monthKey: string;
  /** Scapia billing-cycle key (`start_end`) for lounge-spend reset. */
  scapiaCycleKey?: string;
  // Calendar year for IDFC / HSBC Live+ annual counters (SBI uses its own keys below).
  yearKey?: string;
  // Amex Plat Travel membership year (boundary 3 Dec) for eligible-spend reset.
  ptccYearKey?: string;
  /** Calendar-quarter key (e.g. "2026-Q3") for the BOB lounge counter rollover. */
  bobQuarterKey?: string;
  // Kiwi Neon membership year (boundary 1 Apr) for cycle-spend reset.
  kiwiYearKey?: string;
  /** Date of the last statement-reported Neon spend applied by migration (see KIWI_NEON_SEED). */
  kiwiNeonSeed?: string;
  /** Any Regalia Gold transaction logged — the one-off first-transaction ₹250 is then used up. */
  regaliaHasTxn?: boolean;
  // SBI online-voucher year key (from sbiOnlineYearStart MD).
  sbiOnlineYearKey?: string;
  // SBI fee-waiver year key (from sbiFeeAnniversaryDate MD).
  sbiFeeYearKey?: string;
  // Amex MRCC fee-waiver year key (from mrccFeeDate MD). Absent on pre-Nov-2026 state.
  mrccFeeYearKey?: string;
  // Reward balances
  amexMrPooled: number;
  indigoBluChips: number;
  scapiaCoins: number;
  sbiRp: number;
  bobRp: number;
  kiwiCashback: number;
  kiwiLifetimeEarned: number;
  credCoins: number;
  cheqChips: number;
  // Card states
  amazonPayIciciIssued: boolean;
  primeMember: boolean;
  // Milestone hits
  milestonesHit: string[]; // [`${cardId}:${threshold}`]
  // Lounge usage YTD
  ptccLoungesUsed: number;
  ptccLoungesUsedThisQuarter: number;
  // Debit / GyFTR (HDFC Visa Platinum debit — not credit)
  hdfcDebitIssueDate: string;
  gyftrBalance: number;
  hdfcDebitCashbackPts: number; // NetBanking cashback points ≈ ₹1
  hdfcDebitWelcomeGyftrClaimed: boolean; // ₹500/₹750 new-account GyFTR already received
  /**
   * Qualifying debit spend this calendar quarter, for the ₹10k lounge gate.
   * "Qualifying" excludes credit-card bill payments and MCC 6010/6011/6012/6211/7995 —
   * HDFC states this explicitly, so routing a card bill through the debit card builds
   * nothing toward the gate.
   */
  hdfcDebitQuarterSpend: number;
  hdfcDebitQuarterKey: string;
  /** Lounge vouchers claimed off the link HDFC sends once the gate is cleared. */
  hdfcDebitLoungeUsed: number;
  /** Bill payments routed through SBI Unipay this calendar month, for the ₹1L milestone. */
  sbiUnipayMonthSpend: number;
  gyftrVouchers: { id: string; description: string; valueInr: number; expires: string; redeemed?: boolean; source?: string }[];
  /** Manual claim checklist (/claims) — benefit id → claimed. */
  benefitClaims: Record<string, boolean>;
};

/** Kiwi Neon eligible spend as reported in the Kiwi app; applied once on load per date. */
export const KIWI_NEON_SEED = { date: "2026-12-14", spend: 116163 };

export const DEFAULT_STATE: AppState = {
  // Amex app PT: 1,82,961. MRCC: new waiver year from the 28 Nov 2026 fee (paid).
  ptccEligibleSpend: 182961,
  mrccCycleSpend: 0,
  bobYtdSpend: 0,
  bobCycleSpend5x: 0,
  // Jul–Sep 2026 to date: ₹2,892 short of the ₹75k gate for Oct–Dec lounge access.
  bobQuarterSpend: 72108,
  // Apr–Jun 2026 cleared the ₹40k gate that applied then, so lounge is live this quarter.
  bobPriorQuarterSpend: 40000,
  // Stamps the quarter the two figures above belong to. Without it, a first load in a
  // LATER quarter takes the `!st.bobQuarterKey` branch, which sets the key without
  // rolling over — leaving Jul–Sep spend mislabelled as the current quarter and the
  // lounge gate resolved against the wrong figure. Every other seeded period counter
  // carries its key for the same reason.
  bobQuarterKey: "2026-Q3",
  // From SBI Jul-2026 ONLINE SPENDS SUMMARY (voucher year starting ~22 May 2026).
  sbiYtdSpend: 32762,
  // Eligible retail since day after Oct-2025 fee (excl. tax/rent/fees); ~₹616 short of ₹1L waiver.
  sbiFeeWaiverSpend: 99384,
  idfcYtdSpend: 508923,
  hsbcLivePlusYtdSpend: 0,
  livePlusAccelCashbackUsedThisMonth: 0,
  regaliaYtdSpend: 0,
  regaliaQuarterSpend: 0,
  regalia5xMonthSpend: 0,
  regaliaSmartBuyBonusRp: 0,
  regaliaIssueDate: REGALIA_ISSUE_DATE,
  regaliaQuarterKey: "2026-Q4",
  scapiaMonthlySpend: 0, // derived from logged Scapia txns in current 25→24 cycle
  kiwiNeonCycleSpend: KIWI_NEON_SEED.spend,
  kiwiNeonSeed: KIWI_NEON_SEED.date,
  goldThisMonthTxnsAt1k: 0,
  mrccThisCycleTxnsAt1500: 4,
  mrccThisCycleAmount: 9600,
  goldShopwiseUsedThisMonth: 0,
  swiggyMoneyBalance: 0,
  bobBogoUsedThisMonth: false,
  livePlusBogoUsedThisMonth: false,
  bobEternaIssueDate: "2026-05-27",
  bobWelcomeUnlocked: false,
  amazonPayIciciIssueDate: "2026-05-25",
  hsbcLivePlusIssueDate: "2026-07-20",
  hsbcWelcomeClaimed: false,
  sbiFeeAnniversaryDate: "2025-10-21",
  sbiOnlineYearStart: "2026-05-22",
  // Both Amex renewal fees posted on the 28 Nov 2026 statement and were paid.
  mrccFeeDate: "2026-11-28",
  goldFeeDate: "2026-11-28",
  amazonPayBalance: 3338,
  amazonWelcomeClaimed: [],
  giftCardRateOverrides: {},
  bills: {},
  monthKey: "2026-05",
  yearKey: "2026",
  ptccYearKey: "2025",
  kiwiYearKey: "2026",
  sbiOnlineYearKey: "2026",
  sbiFeeYearKey: "2025",
  amexMrPooled: 128532,
  indigoBluChips: 14172,
  scapiaCoins: 7205,
  sbiRp: 2457,
  bobRp: 0,
  kiwiCashback: 1316,
  kiwiLifetimeEarned: 9825,
  credCoins: 1531012,
  cheqChips: 3846,
  amazonPayIciciIssued: true,
  primeMember: true,
  milestonesHit: ["idfc_indigo:200000", "idfc_indigo:500000"],
  ptccLoungesUsed: 1,
  ptccLoungesUsedThisQuarter: 1,
  hdfcDebitIssueDate: "",
  gyftrBalance: 750,
  hdfcDebitCashbackPts: 0,
  hdfcDebitWelcomeGyftrClaimed: true,
  hdfcDebitQuarterSpend: 0,
  hdfcDebitQuarterKey: "2026-Q4",
  hdfcDebitLoungeUsed: 0,
  sbiUnipayMonthSpend: 0,
  gyftrVouchers: [
    {
      id: "gyftr-hdfc-dc-750",
      description: "HDFC Debit new-account campaign (5× ≥₹500 POS/ecom)",
      valueInr: 750,
      expires: "",
      redeemed: false,
      source: "hdfc_visa_platinum_debit",
    },
  ],
  benefitClaims: {},
};

function isClient(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

/**
 * Where a write came from:
 *  - "local"  → this tab edited data; cloud sync should push it.
 *  - "remote" → a cloud pull / another tab replaced data; UI must re-read, but
 *               pushing it back would just echo the same blob.
 */
export type ChangeOrigin = "local" | "remote";

// Change notification — cloud sync + every data page subscribe to this.
const changeListeners = new Set<(origin: ChangeOrigin) => void>();
let suppressChange = false;
/** @deprecated Prefer onStorageChange — kept for cloudSync start/stop. */
export function setStorageOnChange(fn: (() => void) | null): void {
  changeListeners.clear();
  if (fn) changeListeners.add(fn);
}
/** Subscribe to state/txn writes. Returns unsubscribe. */
export function onStorageChange(fn: (origin: ChangeOrigin) => void): () => void {
  changeListeners.add(fn);
  return () => { changeListeners.delete(fn); };
}
function fireChange(origin: ChangeOrigin = "local"): void {
  if (suppressChange) return;
  for (const fn of [...changeListeners]) {
    try { fn(origin); } catch { /* ignore */ }
  }
}

/**
 * Announce that localStorage was replaced from outside this tab (cloud pull or
 * another tab). Mounted pages re-read; cloud sync ignores it so we don't push
 * the blob we just received straight back.
 */
export function notifyRemoteDataApplied(): void {
  fireChange("remote");
}

// ----- Membership-period keys (drive automatic counter resets) -----
function calYearKey(d = new Date()): string { return String(d.getFullYear()); }
function ptYearKey(d = new Date()): string {
  // Amex Plat Travel membership year boundary: 3 Dec.
  const y = d.getFullYear();
  return String(d >= new Date(y, 11, 3) ? y : y - 1);
}
function kiwiNeonYearKey(d = new Date()): string {
  // Kiwi Neon membership year boundary: 1 Apr.
  const y = d.getFullYear();
  return String(d >= new Date(y, 3, 1) ? y : y - 1);
}
/** Period key from an anniversary MM-DD (or full ISO date). Year = start year of current period. */
function anniversaryYearKey(anniversaryIso: string, d = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(anniversaryIso.trim());
  if (!m) return calYearKey(d);
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  const y = d.getFullYear();
  const boundary = new Date(y, mm - 1, dd);
  return String(d >= boundary ? y : y - 1);
}

/** Non-spend rows that Scapia excludes from the ₹20k lounge gate. */
function scapiaCountsTowardLounge(t: Transaction): boolean {
  if (!t.amount || t.amount <= 0) return false;
  const blob = `${t.merchant || ""} ${t.category || ""} ${t.notes || ""}`.toLowerCase();
  if (/\b(emi|interest|finance\s*charge|late\s*fee|annual\s*fee|joining\s*fee|gst\s*on\s*fee)\b/.test(blob)) {
    return false;
  }
  return true;
}

function sumScapiaSpendInRange(txns: Transaction[], start: string, end: string): number {
  let sum = 0;
  for (const t of txns) {
    if (t.cardId !== "scapia" || !scapiaCountsTowardLounge(t)) continue;
    const d = (t.date || "").slice(0, 10);
    if (d >= start && d <= end) sum += t.amount;
  }
  return sum;
}

function sumScapiaSpendInCycle(txns: Transaction[], cycleKey: string): number {
  const [start, end] = cycleKey.split("_");
  if (!start || !end) return 0;
  return sumScapiaSpendInRange(txns, start, end);
}

/**
 * Scapia lounge / airport privileges: ₹20k spend in the current billing cycle
 * (statement day 24 → window 25th … 24th). Privileges activate on the *next* statement date.
 */
export function getScapiaBillingCycleSpend(
  txns: Transaction[] = typeof window !== "undefined" ? loadTransactions() : [],
  on: Date | string = todayLocal(),
  statementDay = SCAPIA_STATEMENT_DAY
): {
  spend: number;
  start: string;
  end: string;
  key: string;
  unlocked: boolean;
  left: number;
} {
  const range = statementCycleRange(statementDay, on);
  const spend = sumScapiaSpendInRange(txns, range.start, range.end);
  return {
    spend,
    start: range.start,
    end: range.end,
    key: range.key,
    unlocked: spend >= SCAPIA_LOUNGE_CYCLE_INR,
    left: Math.max(0, SCAPIA_LOUNGE_CYCLE_INR - spend),
  };
}

/**
 * Prefer logged Scapia txns in the current 25→24 cycle; fall back to the settings
 * counter only when nothing has ever been logged on Scapia.
 */
export function resolveScapiaCycleSpend(
  st: AppState,
  txns: Transaction[] = typeof window !== "undefined" ? loadTransactions() : [],
  on: Date | string = todayLocal()
): number {
  const hasScapiaLog = txns.some((t) => t.cardId === "scapia");
  if (hasScapiaLog) return getScapiaBillingCycleSpend(txns, on).spend;
  return st.scapiaMonthlySpend ?? 0;
}

export function loadState(): AppState {
  if (!isClient()) return DEFAULT_STATE;
  const raw = localStorage.getItem(KEYS.STATE);
  if (!raw) return DEFAULT_STATE;
  let st: AppState;
  try {
    st = { ...DEFAULT_STATE, ...JSON.parse(raw) };
    if (!st.benefitClaims || typeof st.benefitClaims !== "object") st.benefitClaims = {};
  } catch {
    return DEFAULT_STATE;
  }

  // Auto-reset period counters when their period rolls over, so milestones aren't
  // perpetually treated as "done" (the root cause of Amex monthly starvation).
  const mk = thisMonthKey();
  const yk = calYearKey();
  const pk = ptYearKey();
  const kk = kiwiNeonYearKey();
  const sbiOnlineStart = st.sbiOnlineYearStart || DEFAULT_STATE.sbiOnlineYearStart;
  const sbiFeeAnn = st.sbiFeeAnniversaryDate || DEFAULT_STATE.sbiFeeAnniversaryDate;
  // Fee-waiver year starts the day AFTER the fee posts (spend after 21 Oct counts to next waiver).
  const feeBoundary = (() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sbiFeeAnn.trim());
    if (!m) return sbiFeeAnn;
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    const dd = String(dt.getDate()).padStart(2, "0");
    return `${dt.getFullYear()}-${mm}-${dd}`;
  })();
  const sok = anniversaryYearKey(sbiOnlineStart);
  const sfk = anniversaryYearKey(feeBoundary);
  let changed = false;

  // One-time migrate old calendar-year SBI default when statement fields first merge.
  // Gated on the anniversary fields being absent, not on the spend value alone: matching
  // ₹91,614 by itself would silently reset a real balance that happened to land on that
  // figure. Only pre-merge state lacks `sbiOnlineYearStart`.
  if (st.sbiYtdSpend === 91614 && !st.sbiOnlineYearStart) {
    st.sbiYtdSpend = DEFAULT_STATE.sbiYtdSpend;
    st.sbiFeeWaiverSpend = DEFAULT_STATE.sbiFeeWaiverSpend;
    st.sbiFeeAnniversaryDate = DEFAULT_STATE.sbiFeeAnniversaryDate;
    st.sbiOnlineYearStart = DEFAULT_STATE.sbiOnlineYearStart;
    changed = true;
  }

  // Amex monthly milestones: this month's log is the source of truth (ShopWise logs one
  // txn per voucher), so stale seeded or hand-set counters can't linger.
  {
    const hasRegalia = loadTransactions().some((t) => t.cardId === "hdfc_regalia_gold" && t.amount > 0);
    if (hasRegalia && !st.regaliaHasTxn) { st.regaliaHasTxn = true; changed = true; }
  }
  {
    const { gold, mrcc } = amexMonthTxns(loadTransactions(), todayLocal());
    const goldN = Math.min(6, gold.filter((t) => t.amount >= 1000).length);
    const mrccN = Math.min(4, mrcc.filter((t) => t.amount >= 1500).length);
    const mrccAmt = mrcc.reduce((a, t) => a + t.amount, 0);
    if (st.goldThisMonthTxnsAt1k !== goldN || st.mrccThisCycleTxnsAt1500 !== mrccN || st.mrccThisCycleAmount !== mrccAmt) {
      st.goldThisMonthTxnsAt1k = goldN;
      st.mrccThisCycleTxnsAt1500 = mrccN;
      st.mrccThisCycleAmount = mrccAmt;
      changed = true;
    }
  }

  // MONTHLY (calendar month) — only reset calendar-month fields.
  // Do NOT reset mrccCycleSpend here: that tracks fee-waiver annual progress (₹1.5L).
  // Do NOT reset scapiaMonthlySpend here — Scapia lounge uses statement cycle (25→24).
  if (!st.monthKey) { st.monthKey = mk; changed = true; }
  else if (st.monthKey !== mk) {
    st.monthKey = mk;
    st.goldThisMonthTxnsAt1k = 0;
    st.mrccThisCycleTxnsAt1500 = 0;
    st.mrccThisCycleAmount = 0;
    st.goldShopwiseUsedThisMonth = 0;
    st.bobBogoUsedThisMonth = false;
    st.livePlusBogoUsedThisMonth = false;
    st.bobCycleSpend5x = 0;
    st.livePlusAccelCashbackUsedThisMonth = 0;
    st.regalia5xMonthSpend = 0;
    st.regaliaSmartBuyBonusRp = 0;
    // SBI Rewardz milestone is per calendar month, so the counter it is measured
    // against has to restart with the month or the bonus looks already-earned.
    st.sbiUnipayMonthSpend = 0;
    changed = true;
  }
  // Scapia lounge cycle (statement day 24 → spend window 25…24)
  {
    const sk = statementCycleRange(SCAPIA_STATEMENT_DAY).key;
    const txns = loadTransactions();
    const hasLog = txns.some((t) => t.cardId === "scapia");
    if (!st.scapiaCycleKey) {
      st.scapiaCycleKey = sk;
      if (hasLog) st.scapiaMonthlySpend = sumScapiaSpendInCycle(txns, sk);
      else if ((st.scapiaMonthlySpend ?? 0) === 44009) st.scapiaMonthlySpend = 0; // drop old calendar demo seed
      changed = true;
    } else if (st.scapiaCycleKey !== sk) {
      st.scapiaCycleKey = sk;
      st.scapiaMonthlySpend = hasLog ? sumScapiaSpendInCycle(txns, sk) : 0;
      changed = true;
    } else if (hasLog) {
      const summed = sumScapiaSpendInCycle(txns, sk);
      if (summed !== (st.scapiaMonthlySpend ?? 0)) {
        st.scapiaMonthlySpend = summed;
        changed = true;
      }
    }
  }
  // BOB Eterna lounge gate — calendar quarter. On rollover this quarter's total becomes
  // the "prior quarter" figure that decides the new quarter's access, and the live counter
  // restarts. Don't zero both: the prior figure is what keeps lounge showing as active.
  {
    const qk = calQuarterKey();
    if (!st.bobQuarterKey) {
      st.bobQuarterKey = qk;
      changed = true;
    } else if (st.bobQuarterKey !== qk) {
      st.bobPriorQuarterSpend = st.bobQuarterSpend ?? 0;
      st.bobQuarterSpend = 0;
      st.bobQuarterKey = qk;
      changed = true;
    }
  }
  // HDFC debit lounge gate — also a calendar quarter, but resolved within the SAME
  // quarter rather than the preceding one, so there is no prior-quarter figure to carry.
  // Both the spend and the voucher count restart: the vouchers are issued per quarter.
  {
    const qk = calQuarterKey();
    if (!st.hdfcDebitQuarterKey) {
      st.hdfcDebitQuarterKey = qk;
      changed = true;
    } else if (st.hdfcDebitQuarterKey !== qk) {
      st.hdfcDebitQuarterSpend = 0;
      st.hdfcDebitLoungeUsed = 0;
      st.hdfcDebitQuarterKey = qk;
      changed = true;
    }
  }
  // Regalia Gold — calendar quarter (voucher + lounge gate) and card year from issue date.
  {
    // The first build seeded a guessed issue date; the card was actually issued on 12 Dec.
    if (st.regaliaIssueDate === "2026-12-09") {
      st.regaliaIssueDate = REGALIA_ISSUE_DATE;
      st.regaliaYearKey = undefined;
      changed = true;
    }
    const qk = calQuarterKey();
    if (!st.regaliaQuarterKey) { st.regaliaQuarterKey = qk; changed = true; }
    else if (st.regaliaQuarterKey !== qk) {
      st.regaliaQuarterSpend = 0;
      st.regaliaQuarterKey = qk;
      changed = true;
    }
    const rk = anniversaryYearKey(st.regaliaIssueDate || REGALIA_ISSUE_DATE);
    if (!st.regaliaYearKey) { st.regaliaYearKey = rk; changed = true; }
    else if (st.regaliaYearKey !== rk) {
      st.regaliaYtdSpend = 0;
      st.regaliaYearKey = rk;
      changed = true;
    }
  }
  // ANNUAL — calendar year (IDFC / HSBC Live+ only; SBI has its own anniversary keys)
  if (!st.yearKey) { st.yearKey = yk; changed = true; }
  else if (st.yearKey !== yk) {
    st.yearKey = yk;
    st.idfcYtdSpend = 0;
    st.hsbcLivePlusYtdSpend = 0;
    changed = true;
  }
  // Amex Plat Travel membership year (3 Dec). A closed card has no new membership year,
  // so only advance the key — zeroing the counters would wipe the historical figures the
  // card page still shows for past PT transactions.
  if (!st.ptccYearKey) { st.ptccYearKey = pk; changed = true; }
  else if (st.ptccYearKey !== pk) {
    st.ptccYearKey = pk;
    if (getCardById("amex_plat_travel")?.status === "active") {
      st.ptccEligibleSpend = 0;
      st.ptccLoungesUsed = 0;
      st.ptccLoungesUsedThisQuarter = 0;
    }
    changed = true;
  }
  // Amex MRCC fee-waiver year. State saved before this key existed still holds the
  // 2025-26 year's spend (the fee for it posted 28 Nov 2026), so start the new year
  // from logged MRCC spend on or after the fee date instead of carrying it over.
  {
    const feeDate = st.mrccFeeDate || DEFAULT_STATE.mrccFeeDate;
    const fk = anniversaryYearKey(feeDate);
    if (!st.mrccFeeYearKey) {
      st.mrccFeeYearKey = fk;
      st.mrccCycleSpend = loadTransactions()
        .filter((t) => t.cardId === "amex_mrcc" && (t.date || "").slice(0, 10) >= feeDate)
        .reduce((a, t) => a + (t.amount || 0), 0);
      changed = true;
    } else if (st.mrccFeeYearKey !== fk) {
      st.mrccFeeYearKey = fk;
      st.mrccCycleSpend = 0;
      changed = true;
    }
  }
  // Kiwi Neon membership year (1 Apr)
  if (!st.kiwiYearKey) { st.kiwiYearKey = kk; changed = true; }
  else if (st.kiwiYearKey !== kk) {
    st.kiwiYearKey = kk;
    st.kiwiNeonCycleSpend = 0;
    changed = true;
  }
  if (st.kiwiNeonSeed !== KIWI_NEON_SEED.date) {
    st.kiwiNeonSeed = KIWI_NEON_SEED.date;
    st.kiwiNeonCycleSpend = KIWI_NEON_SEED.spend;
    changed = true;
  }
  // SBI online voucher year (~22 May from statement reset May→Jun 2026)
  if (!st.sbiOnlineYearKey) { st.sbiOnlineYearKey = sok; changed = true; }
  else if (st.sbiOnlineYearKey !== sok) {
    st.sbiOnlineYearKey = sok;
    st.sbiYtdSpend = 0;
    changed = true;
  }
  // SBI fee-waiver year (day after fee anniversary, currently ~22 Oct)
  if (!st.sbiFeeYearKey) { st.sbiFeeYearKey = sfk; changed = true; }
  else if (st.sbiFeeYearKey !== sfk) {
    st.sbiFeeYearKey = sfk;
    st.sbiFeeWaiverSpend = 0;
    changed = true;
  }

  if (changed) localStorage.setItem(KEYS.STATE, JSON.stringify(st));

  // Drop stale milestone claims where till-date spend is still below the threshold
  // (keeps Recommend aligned with the Milestones page).
  {
    const spendByCard: Record<string, number> = {
      amex_plat_travel: st.ptccEligibleSpend ?? 0,
      amex_mrcc: st.mrccCycleSpend ?? 0,
      sbi_simplyclick: st.sbiYtdSpend ?? 0,
      idfc_indigo: st.idfcYtdSpend ?? 0,
      bob_eterna: st.bobYtdSpend ?? 0,
      hsbc_live_plus: st.hsbcLivePlusYtdSpend ?? 0,
      hdfc_regalia_gold: st.regaliaYtdSpend ?? 0,
    };
    const before = st.milestonesHit ?? [];
    const cleaned = before.filter((key) => {
      const [cardId, thrRaw] = key.split(":");
      const thr = Number(thrRaw);
      if (!cardId || !Number.isFinite(thr)) return true;
      const spent = spendByCard[cardId];
      if (spent == null) return true;
      return spent >= thr;
    });
    if (cleaned.length !== before.length) {
      st.milestonesHit = cleaned;
      localStorage.setItem(KEYS.STATE, JSON.stringify(st));
    }
  }

  return st;
}

/**
 * Derive log-based milestone/spend counters without writing to localStorage.
 * Prefer this before ranking so recommend never trusts a stale counter cache.
 * NOTE: only reflects spend logged in the app (not pre-app seeded statement history).
 */
export function deriveCountersFromLog(st: AppState = loadState(), txns: Transaction[] = loadTransactions()): AppState {
  const mk = thisMonthKey();
  const yk = calYearKey();
  const pk = ptYearKey();
  const kk = kiwiNeonYearKey();
  const sbiOnlineStart = st.sbiOnlineYearStart || DEFAULT_STATE.sbiOnlineYearStart;
  const sbiFeeAnn = st.sbiFeeAnniversaryDate || DEFAULT_STATE.sbiFeeAnniversaryDate;
  const feeBoundaryMd = (() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sbiFeeAnn.trim());
    if (!m) return sbiFeeAnn;
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  })();
  const sok = anniversaryYearKey(sbiOnlineStart);
  const sfk = anniversaryYearKey(feeBoundaryMd);
  const scapiaCycle = statementCycleRange(SCAPIA_STATEMENT_DAY);
  const bqk = calQuarterKey();
  const regaliaIssue = st.regaliaIssueDate || REGALIA_ISSUE_DATE;
  const rgk = anniversaryYearKey(regaliaIssue);
  const mrccFeeDate = st.mrccFeeDate || DEFAULT_STATE.mrccFeeDate;
  const mfk = anniversaryYearKey(mrccFeeDate);
  const next: AppState = {
    ...st,
    ptccEligibleSpend: 0,
    mrccCycleSpend: 0,
    mrccThisCycleAmount: 0,
    mrccThisCycleTxnsAt1500: 0,
    bobYtdSpend: 0,
    bobCycleSpend5x: 0,
    // Only the live quarter is re-derivable from the log; bobPriorQuarterSpend is carried
    // over from state because the log may not reach back into the previous quarter.
    bobQuarterSpend: 0,
    sbiYtdSpend: 0,
    sbiFeeWaiverSpend: 0,
    idfcYtdSpend: 0,
    hsbcLivePlusYtdSpend: 0,
    livePlusAccelCashbackUsedThisMonth: 0,
    regaliaYtdSpend: 0,
    regaliaQuarterSpend: 0,
    regalia5xMonthSpend: 0,
    regaliaSmartBuyBonusRp: 0,
    scapiaMonthlySpend: 0,
    scapiaCycleKey: scapiaCycle.key,
    goldThisMonthTxnsAt1k: 0,
    goldShopwiseUsedThisMonth: 0,
    kiwiNeonCycleSpend: 0,
  };

  for (const t of txns) {
    if (!t.cardId || !t.amount) continue;
    const d = new Date(t.date);
    const inMonth = t.date.slice(0, 7) === mk;
    const inYear = t.date.slice(0, 4) === yk;
    const inPt = ptYearKey(d) === pk;
    const inKiwi = kiwiNeonYearKey(d) === kk;
    const inSbiOnline = anniversaryYearKey(sbiOnlineStart, d) === sok;
    const inSbiFee = anniversaryYearKey(feeBoundaryMd, d) === sfk;
    const day = (t.date || "").slice(0, 10);
    const inScapiaCycle = day >= scapiaCycle.start && day <= scapiaCycle.end;
    const inBobQuarter = calQuarterKey(d) === bqk;
    const inRegaliaYear = anniversaryYearKey(regaliaIssue, d) === rgk;
    const amt = t.amount;
    switch (t.cardId) {
      case "amex_plat_travel": if (inPt) next.ptccEligibleSpend += amt; break;
      case "amex_mrcc":
        // Fee-waiver progress = membership year from the renewal-fee date.
        if (anniversaryYearKey(mrccFeeDate, d) === mfk) next.mrccCycleSpend += amt;
        if (inMonth) {
          next.mrccThisCycleAmount += amt;
          if (amt >= 1500) next.mrccThisCycleTxnsAt1500 = Math.min(4, next.mrccThisCycleTxnsAt1500 + 1);
        }
        break;
      case "bob_eterna":
        next.bobYtdSpend += amt;
        // 5× headroom is monthly; approximate with all BOB spends this month.
        if (inMonth) next.bobCycleSpend5x += amt;
        if (inBobQuarter) next.bobQuarterSpend += amt;
        break;
      case "sbi_simplyclick":
        if (inSbiOnline) next.sbiYtdSpend += amt;
        if (inSbiFee && sbiFeeWaiverEligible(t.category || "", t.merchant || "")) next.sbiFeeWaiverSpend += amt;
        break;
      case "idfc_indigo": if (inYear) next.idfcYtdSpend += amt; break;
      case "hsbc_live_plus": {
        if (inYear) next.hsbcLivePlusYtdSpend += amt;
        if (inMonth && ((t.effectivePct ?? 0) >= 9 || (t.rewardInr ?? 0) >= amt * 0.09)) {
          next.livePlusAccelCashbackUsedThisMonth += Math.min(amt * 0.1, t.rewardInr || amt * 0.1);
        }
        break;
      }
      case "scapia":
        if (inScapiaCycle && scapiaCountsTowardLounge(t)) next.scapiaMonthlySpend += amt;
        break;
      case "amex_gold":
        if (inMonth && amt >= 1000) next.goldThisMonthTxnsAt1k = Math.min(6, next.goldThisMonthTxnsAt1k + 1);
        if (inMonth && t.path === "shopwise") next.goldShopwiseUsedThisMonth += amt;
        break;
      case "yes_kiwi": if (inKiwi) next.kiwiNeonCycleSpend += amt; break;
      case "hdfc_regalia_gold":
        if (inRegaliaYear) next.regaliaYtdSpend += amt;
        if (inBobQuarter) next.regaliaQuarterSpend += amt;
        if (inMonth) applyRegaliaMonthly(next, amt, t.category || "", t.merchant || "");
        break;
    }
  }
  if (next.bobYtdSpend >= 50000) next.bobWelcomeUnlocked = true;
  return next;
}

/** Live+ welcome progress: sum of Live+ txns dated within [issue, issue+30d]. */
export function getLivePlusWelcomeSpend(st: AppState = loadState(), txns: Transaction[] = loadTransactions()): number {
  const issue = st.hsbcLivePlusIssueDate;
  if (!issue) return 0;
  const start = new Date(issue).getTime();
  if (!Number.isFinite(start)) return 0;
  const end = start + 30 * 24 * 60 * 60 * 1000;
  let sum = 0;
  for (const t of txns) {
    if (t.cardId !== "hsbc_live_plus" || !t.amount) continue;
    const ms = new Date(t.date).getTime();
    if (ms >= start && ms <= end) sum += t.amount;
  }
  return sum;
}

/**
 * Rebuild spend / milestone counters from the transaction log and persist.
 * WARNING: this overwrites annual till-dates (PT / MRCC / SBI / IDFC / etc.) with
 * log-only sums. Use only when you intend to discard statement-seeded / manually
 * edited Milestones numbers. Loyalty balances and issuance dates are kept.
 */
export function recomputeCounters(): AppState {
  const next = deriveCountersFromLog();
  saveState(next);
  return next;
}

export function saveState(s: AppState): void {
  if (!isClient()) return;
  localStorage.setItem(KEYS.STATE, JSON.stringify(s));
  fireChange();
}

export function loadTransactions(): Transaction[] {
  if (!isClient()) return [];
  const raw = localStorage.getItem(KEYS.TXNS);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveTransactions(t: Transaction[]): void {
  if (!isClient()) return;
  localStorage.setItem(KEYS.TXNS, JSON.stringify(t));
  fireChange();
}

export function addTransaction(t: Transaction): Transaction[] {
  const all = loadTransactions();
  all.unshift(t);
  saveTransactions(all);
  return all;
}

export function updateTransaction(id: string, patch: Partial<Transaction>): Transaction[] {
  const all = loadTransactions().map((t) => (t.id === id ? { ...t, ...patch, id: t.id } : t));
  saveTransactions(all);
  return all;
}

export function deleteTransaction(id: string): Transaction[] {
  const all = loadTransactions().filter((t) => t.id !== id);
  saveTransactions(all);
  return all;
}

export function loadInvestments(): Investment[] {
  if (!isClient()) return [];
  const raw = localStorage.getItem(KEYS.INVESTMENTS);
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
}

export function saveInvestments(arr: Investment[]): void {
  if (!isClient()) return;
  localStorage.setItem(KEYS.INVESTMENTS, JSON.stringify(arr));
  fireChange();
}

export function addInvestment(inv: Investment): Investment[] {
  const all = loadInvestments();
  all.unshift(inv);
  saveInvestments(all);
  return all;
}

export function deleteInvestment(id: string): Investment[] {
  const all = loadInvestments().filter((i) => i.id !== id);
  saveInvestments(all);
  return all;
}

// ---------------- Notes ----------------
// Deliberately outside AppState: notes have no cycle or rollover behaviour, so they
// shouldn't pass through recomputeCounters or the monthly reset.

export function loadNotes(): Note[] {
  if (!isClient()) return [];
  const raw = localStorage.getItem(KEYS.NOTES);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveNotes(arr: Note[]): void {
  if (!isClient()) return;
  localStorage.setItem(KEYS.NOTES, JSON.stringify(arr));
  fireChange();
}

/** Insert or update by id, always refreshing updatedAt. */
export function upsertNote(note: Note): Note[] {
  const all = loadNotes();
  const idx = all.findIndex((n) => n.id === note.id);
  const stamped = { ...note, updatedAt: new Date().toISOString() };
  if (idx === -1) all.unshift(stamped);
  else all[idx] = stamped;
  saveNotes(all);
  return all;
}

export function deleteNote(id: string): Note[] {
  const all = loadNotes().filter((n) => n.id !== id);
  saveNotes(all);
  return all;
}

// ---------------- Trip itineraries ----------------

export function loadTrips(): Trip[] {
  if (!isClient()) return [];
  const raw = localStorage.getItem(KEYS.TRIPS);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTrips(arr: Trip[]): void {
  if (!isClient()) return;
  localStorage.setItem(KEYS.TRIPS, JSON.stringify(arr));
  fireChange();
}

export function upsertTrip(trip: Trip): Trip[] {
  const all = loadTrips();
  const idx = all.findIndex((t) => t.id === trip.id);
  const stamped = { ...trip, updatedAt: new Date().toISOString() };
  if (idx === -1) all.unshift(stamped);
  else all[idx] = stamped;
  saveTrips(all);
  return all;
}

export function deleteTrip(id: string): Trip[] {
  const all = loadTrips().filter((t) => t.id !== id);
  saveTrips(all);
  return all;
}

// ---------------- Holdings (positions) ----------------
// Each holding is one asset; SIPs / top-ups accumulate as contributions so the
// same smallcase/fund/stock remains a single line that grows over time.

export function holdingInvested(h: Holding): number {
  return (h.contributions ?? []).reduce((a, c) => a + (c.amount || 0), 0);
}

// Current value of a holding — for property, simply what it's worth today.
export function holdingValue(h: Holding): number {
  return h.currentValue ?? holdingInvested(h);
}

// Whether the user has supplied a value (so we can show P/L instead of just cost).
export function holdingHasValue(h: Holding): boolean {
  return h.currentValue != null;
}

/**
 * Property is a worth figure you maintain, not a traded position. With the loan side gone
 * its contributions are no longer a meaningful cost basis — a ₹16L down payment against a
 * ₹80L flat would read as a 400% gain — so it's counted in net worth but kept out of the
 * profit-and-loss maths.
 */
export function holdingTracksPnl(h: Holding): boolean {
  return h.type !== "real_estate";
}

/**
 * Fold the old property shape into the ordinary one: the value you maintained as
 * `realEstate.propertyValue` becomes `currentValue`, and the loan, lender, EMI, rate and
 * tenure are dropped. Runs on load so existing entries fix themselves.
 */
function migrateRealEstate(h: Holding): Holding {
  if (!h.realEstate) return h;
  const { realEstate, ...rest } = h;
  return {
    ...rest,
    currentValue: h.currentValue ?? realEstate.propertyValue,
  };
}

function migrateInvestmentsToHoldings(legacy: Investment[]): Holding[] {
  const map = new Map<string, Holding>();
  // Oldest first so contribution order reads naturally.
  const ordered = [...legacy].sort((a, b) => a.date.localeCompare(b.date));
  for (const inv of ordered) {
    const name = (inv.asset || "").trim() || `${inv.type} (unnamed)`;
    const key = `${inv.type}::${name.toLowerCase()}::${(inv.platform || "").toLowerCase()}`;
    let h = map.get(key);
    if (!h) {
      h = { id: newId(), name, type: inv.type, platform: inv.platform, contributions: [], notes: inv.notes };
      map.set(key, h);
    }
    h.contributions.push({ id: inv.id || newId(), date: inv.date, amount: inv.amount, paymentMethod: inv.paymentMethod, note: inv.notes });
  }
  return [...map.values()];
}

export function loadHoldings(): Holding[] {
  if (!isClient()) return [];
  const raw = localStorage.getItem(KEYS.HOLDINGS);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as Holding[]).map(migrateRealEstate) : [];
    } catch {
      return [];
    }
  }
  // One-time migration of legacy flat investments into grouped holdings.
  const legacy = loadInvestments();
  if (legacy.length === 0) return [];
  const migrated = migrateInvestmentsToHoldings(legacy);
  saveHoldings(migrated);
  return migrated;
}

export function saveHoldings(arr: Holding[]): void {
  if (!isClient()) return;
  localStorage.setItem(KEYS.HOLDINGS, JSON.stringify(arr));
  fireChange();
}

export function addHolding(h: Holding): Holding[] {
  const all = loadHoldings();
  all.unshift(h);
  saveHoldings(all);
  return all;
}

export function updateHolding(id: string, patch: Partial<Holding>): Holding[] {
  const all = loadHoldings().map((h) => (h.id === id ? { ...h, ...patch } : h));
  saveHoldings(all);
  return all;
}

export function deleteHolding(id: string): Holding[] {
  const all = loadHoldings().filter((h) => h.id !== id);
  saveHoldings(all);
  return all;
}

export function addContribution(holdingId: string, c: Contribution): Holding[] {
  const all = loadHoldings().map((h) =>
    h.id === holdingId ? { ...h, contributions: [...(h.contributions ?? []), c] } : h
  );
  saveHoldings(all);
  return all;
}

export function deleteContribution(holdingId: string, contribId: string): Holding[] {
  const all = loadHoldings().map((h) =>
    h.id === holdingId ? { ...h, contributions: (h.contributions ?? []).filter((c) => c.id !== contribId) } : h
  );
  saveHoldings(all);
  return all;
}

/**
 * Has this browser ever held real user data?
 *
 * `loadState()` can never answer this: with nothing stored it returns DEFAULT_STATE,
 * which ships with seeded personal figures and is indistinguishable from a real state
 * blob. Cloud sync needs the distinction so that signing in on a fresh account — or
 * straight after a reset — doesn't upload the seed as if it were your data.
 */
export function hasLocalData(): boolean {
  if (typeof localStorage === "undefined") return false;
  return [KEYS.STATE, KEYS.TXNS, KEYS.INVESTMENTS, KEYS.HOLDINGS, KEYS.NOTES, KEYS.TRIPS].some(
    (k) => localStorage.getItem(k) !== null
  );
}

export function exportAll(): string {
  return JSON.stringify({
    state: loadState(),
    transactions: loadTransactions(),
    investments: loadInvestments(),
    holdings: loadHoldings(),
    notes: loadNotes(),
    trips: loadTrips(),
  }, null, 2);
}

export function importAll(json: string, silent = false): boolean {
  try {
    const parsed = JSON.parse(json);
    if (silent) suppressChange = true;
    try {
      if (parsed.state) saveState({ ...DEFAULT_STATE, ...parsed.state });
      if (Array.isArray(parsed.transactions)) saveTransactions(parsed.transactions);
      if (Array.isArray(parsed.investments)) saveInvestments(parsed.investments);
      if (Array.isArray(parsed.notes)) saveNotes(parsed.notes);
      if (Array.isArray(parsed.trips)) saveTrips(parsed.trips);
      if (Array.isArray(parsed.holdings)) {
        saveHoldings(parsed.holdings);
      } else if (Array.isArray(parsed.investments) && parsed.investments.length > 0) {
        // Older payload without holdings: build them from the flat investments.
        saveHoldings(migrateInvestmentsToHoldings(parsed.investments));
      }
    } finally {
      if (silent) suppressChange = false;
    }
    // A silent import still has to wake the UI — it just must not trigger a push.
    if (silent) notifyRemoteDataApplied();
    return true;
  } catch {
    return false;
  }
}

export function clearAll(): void {
  if (!isClient()) return;
  localStorage.removeItem(KEYS.STATE);
  localStorage.removeItem(KEYS.TXNS);
  localStorage.removeItem(KEYS.INVESTMENTS);
  localStorage.removeItem(KEYS.HOLDINGS);
  localStorage.removeItem(KEYS.NOTES);
  localStorage.removeItem(KEYS.TRIPS);
}

/** User id whose data is currently cached on this device (null = unknown / local-only). */
export function getCachedOwner(): string | null {
  if (!isClient()) return null;
  return localStorage.getItem(KEYS.OWNER);
}

export function setCachedOwner(userId: string | null): void {
  if (!isClient()) return;
  if (userId) localStorage.setItem(KEYS.OWNER, userId);
  else localStorage.removeItem(KEYS.OWNER);
}
