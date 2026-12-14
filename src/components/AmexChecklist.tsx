"use client";

import Link from "next/link";
import { loadTransactions, type AppState } from "@/lib/storage";
import { buildAmexMonthlyPlan } from "@/lib/amexMonthly";
import { HudPanel } from "@/components/Hud";
import { ProgressBar } from "@/components/ProgressBar";

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export function AmexChecklist({ state, today }: { state: AppState; today: string }) {
  const plan = buildAmexMonthlyPlan(state, today, loadTransactions());
  if (plan.goals.length === 0) return null;
  const allMet = plan.goals.every((g) => g.met || !g.active);
  const safeLabel = new Date(`${plan.safeBy}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

  return (
    <HudPanel
      title="Amex this month"
      action={
        <span className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
          {allMet
            ? "all bonuses done"
            : plan.daysToSafe >= 0
              ? `${inr(plan.openValueInr)} open · charge by ${safeLabel}`
              : `${inr(plan.openValueInr)} open · may post next month`}
        </span>
      }
    >
      <div className="space-y-4">
        {plan.goals.map((g) => {
          const tone = g.met ? "success" : !g.active ? "danger" : plan.daysToSafe < 5 ? "warning" : "info";
          return (
            <div key={g.id} className={g.active ? "" : "opacity-60"}>
              <div className="flex items-baseline justify-between gap-3">
                <Link href={`/cards/${g.cardId}`} className="text-sm text-fg hover:text-accent">
                  {g.title}
                </Link>
                <span className="readout shrink-0 text-sm">
                  {g.unit === "inr" ? `${inr(g.done)} / ${inr(g.target)}` : `${g.done} / ${g.target}`}
                  <span className="ml-2 text-[11px] text-fg-muted">{inr(g.valueInr)}</span>
                </span>
              </div>
              <div className="mt-1.5">
                <ProgressBar value={g.done} total={g.target} tone={tone} />
              </div>
              <div className={`mt-1 text-[12px] ${g.met ? "text-success" : "text-fg-muted"}`}>{g.next}</div>
              {g.counted && g.counted.length > 0 && (
                <div className="mt-1 text-[11px] text-fg-subtle">
                  Counted:{" "}
                  {g.counted
                    .map((t) => `${new Date(t.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${t.merchant} ${inr(t.amount)}`)
                    .join(" · ")}
                </div>
              )}
              {g.ideas.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[11px] text-fg-subtle">
                  {g.ideas.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        <p className="border-t border-border pt-2 text-[11px] text-fg-subtle">
          Amex counts these by posting date, so charges made after {safeLabel} may land in next month. Counts come from
          this month&apos;s Amex entries on{" "}
          <Link href="/transactions" className="text-accent hover:underline">
            Transactions
          </Link>
          {" "}— log every Amex charge there.
        </p>
      </div>
    </HudPanel>
  );
}
