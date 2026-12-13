import type { AppState } from "./storage";
import { getCardById } from "./cards";

/** Each Amex monthly bonus is 1,000 MR. */
const BONUS_MR = 1000;
/** Amex counts milestone spend by posting date (from 15 Nov 2026); online charges post in 1–3 days. */
const POSTING_BUFFER_DAYS = 4;

export type AmexGoal = {
  id: "gold_6x1k" | "mrcc_4x1500" | "mrcc_20k";
  cardId: "amex_gold" | "amex_mrcc";
  title: string;
  done: number;
  target: number;
  unit: "txns" | "inr";
  met: boolean;
  /** False when the bonus can't be earned this month (e.g. ₹20K enrolment marked off). */
  active: boolean;
  valueInr: number;
  next: string;
  ideas: string[];
};

export type AmexMonthlyPlan = {
  goals: AmexGoal[];
  /** Last day a qualifying charge should be made so it posts inside this month. */
  safeBy: string;
  daysToSafe: number;
  openValueInr: number;
};

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export function buildAmexMonthlyPlan(st: AppState, today: string): AmexMonthlyPlan {
  const [y, m, d] = today.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const safeDay = lastDay - POSTING_BUFFER_DAYS;
  const safeBy = `${today.slice(0, 8)}${String(safeDay).padStart(2, "0")}`;
  const daysToSafe = safeDay - d;

  const mrValue = getCardById("amex_gold")?.pointValue ?? 0.58;
  const bonusInr = BONUS_MR * mrValue;
  const goals: AmexGoal[] = [];

  if (getCardById("amex_gold")?.status === "active") {
    const done = Math.min(6, st.goldThisMonthTxnsAt1k ?? 0);
    const left = 6 - done;
    const swiggyMoney = st.swiggyMoneyBalance ?? 0;
    goals.push({
      id: "gold_6x1k",
      cardId: "amex_gold",
      title: "Gold — 6 transactions of ₹1,000+",
      done,
      target: 6,
      unit: "txns",
      met: left === 0,
      active: true,
      valueInr: bonusInr,
      next: left === 0 ? "Done for this month" : `${left} more charge${left === 1 ? "" : "s"} of at least ₹1,000`,
      ideas:
        left === 0
          ? []
          : [
              swiggyMoney >= 3000
                ? `You already hold ${inr(swiggyMoney)} Swiggy Money — use bills below before buying more vouchers`
                : `Buy ${left} × ₹1,000 Swiggy vouchers on ShopWise with Gold, as separate orders — 5.8% plus the bonus, about 15% on your usual Swiggy spend`,
              "Family electricity, broadband, DTH or annual prepaid plans of ₹1,000+ — Gold is the only Amex that earns on utilities",
              "Any other ₹1,000+ card purchase where Amex is accepted",
            ],
    });
  }

  if (getCardById("amex_mrcc")?.status === "active") {
    const txDone = Math.min(4, st.mrccThisCycleTxnsAt1500 ?? 0);
    const txLeft = 4 - txDone;
    const amt = st.mrccThisCycleAmount ?? 0;
    const amtLeft = Math.max(0, 20000 - amt);
    const enrolled = st.benefitClaims?.amex_mrcc_20k_enroll !== false;

    goals.push({
      id: "mrcc_4x1500",
      cardId: "amex_mrcc",
      title: "MRCC — 4 transactions of ₹1,500+",
      done: txDone,
      target: 4,
      unit: "txns",
      met: txLeft === 0,
      active: true,
      valueInr: bonusInr,
      next: txLeft === 0 ? "Done for this month" : `${txLeft} more charge${txLeft === 1 ? "" : "s"} of at least ₹1,500`,
      ideas:
        txLeft === 0
          ? []
          : [
              "Card purchases of ₹1,500+ where Amex works — large stores, electronics, pharmacies, hospital bills (Live+ pays 0% at hospitals)",
              "Flights on airlines other than IndiGo, or hotels booked direct",
              "Not utilities, fuel, insurance or rent — MRCC earns nothing and they may not count",
            ],
    });

    const bothOpen = enrolled && txLeft > 0 && amtLeft > 0;
    goals.push({
      id: "mrcc_20k",
      cardId: "amex_mrcc",
      title: "MRCC — ₹20,000 in the month",
      done: amt,
      target: 20000,
      unit: "inr",
      met: amtLeft === 0,
      active: enrolled,
      valueInr: bonusInr,
      next: !enrolled
        ? "Marked not enrolled on Benefit claims — re-enrol in the Amex app to earn this"
        : amtLeft === 0
          ? "Done for this month"
          : txLeft === 1
            ? `${inr(amtLeft)} more — one charge of at least ${inr(Math.max(1500, amtLeft))} completes both MRCC bonuses`
            : `${inr(amtLeft)} more on MRCC`,
      ideas:
        !enrolled || amtLeft === 0
          ? []
          : [
              "Rupee-billed trading-account purchases (USD billing adds ~4.1% forex — only worth it for the charge that completes ₹20K)",
              "A ShopWise voucher for a purchase you've already planned (Amazon / Myntra / BookMyShow) — not to park money",
              ...(bothOpen ? [] : ["Any MRCC purchase counts toward the amount, whatever its size"]),
            ],
    });
  }

  const openValueInr = goals.filter((g) => g.active && !g.met).reduce((a, g) => a + g.valueInr, 0);
  return { goals, safeBy, daysToSafe, openValueInr };
}
