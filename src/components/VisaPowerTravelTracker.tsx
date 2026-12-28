"use client";

import Link from "next/link";
import { loadTransactions } from "@/lib/storage";
import { getCardById } from "@/lib/cards";
import {
  VISA_PT_END,
  VISA_PT_JETSETTER_INR,
  VISA_PT_JETSETTER_SPEND,
  VISA_PT_JETSETTER_TXNS,
  visaPtActive,
  visaPtProgress,
} from "@/lib/visaPowerTravel";
import { HudPanel } from "@/components/Hud";
import { ProgressBar } from "@/components/ProgressBar";

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export function VisaPowerTravelTracker({ today }: { today: string }) {
  if (!visaPtActive(today)) return null;
  const rows = visaPtProgress(loadTransactions(), today).filter((p) => p.txns > 0 || p.spend > 0);
  if (rows.length === 0) return null;
  const daysLeft = Math.max(0, Math.round((new Date(`${VISA_PT_END}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / 86400000));

  return (
    <HudPanel
      title="Visa Power Travel"
      action={
        <span className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
          {inr(VISA_PT_JETSETTER_INR)} Jetsetter · {daysLeft}d left
        </span>
      }
    >
      <div className="space-y-4">
        {rows.map((p) => {
          const txnsLeft = Math.max(0, VISA_PT_JETSETTER_TXNS - p.txns);
          const spendLeft = Math.max(0, VISA_PT_JETSETTER_SPEND - p.spend);
          return (
            <div key={p.cardId}>
              <div className="flex items-baseline justify-between gap-3">
                <Link href={`/cards/${p.cardId}`} className="text-sm text-fg hover:text-accent">
                  {getCardById(p.cardId)?.name ?? p.cardId}
                </Link>
                <span className="readout shrink-0 text-sm">
                  {Math.min(p.txns, VISA_PT_JETSETTER_TXNS)} / {VISA_PT_JETSETTER_TXNS} txns · {inr(p.spend)} / {inr(VISA_PT_JETSETTER_SPEND)}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <ProgressBar value={p.txns} total={VISA_PT_JETSETTER_TXNS} tone={p.met ? "success" : "info"} />
                <ProgressBar value={p.spend} total={VISA_PT_JETSETTER_SPEND} tone={p.met ? "success" : "info"} />
              </div>
              <div className={`mt-1 text-[12px] ${p.met ? "text-success" : "text-fg-muted"}`}>
                {p.met
                  ? `Jetsetter done — ${inr(VISA_PT_JETSETTER_INR)} to redeem on visapowertravel.com`
                  : `${txnsLeft} more foreign txns and ${inr(spendLeft)} more on this card by 31 Jan`}
              </div>
              {p.counted.length > 0 && (
                <div className="mt-1 text-[11px] text-fg-subtle">
                  Logged since portal reading:{" "}
                  {p.counted
                    .map((t) => `${new Date(t.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${t.merchant} ${inr(t.amount)}`)
                    .join(" · ")}
                </div>
              )}
            </div>
          );
        })}
        <p className="border-t border-border pt-2 text-[11px] text-fg-subtle">
          Visa pays 0.5% on foreign spends, +10% for an in-person phone tap abroad (Google Pay / Apple Pay / CRED / PhonePe), and
          {" "}{inr(VISA_PT_JETSETTER_INR)} once a card reaches 20 txns and ₹1L. Counts start from the portal reading; log foreign
          spends with channel “foreign” on{" "}
          <Link href="/transactions" className="text-accent hover:underline">
            Transactions
          </Link>
          . Keep them on one card.
        </p>
      </div>
    </HudPanel>
  );
}
