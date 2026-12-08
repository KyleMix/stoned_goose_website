"use client";

import { epkCopy } from "@/content/epk";
import { formatUsd, type Estimate } from "@/lib/epk/pricing";

// The itemized estimate. The same list renders beside the builder (live), and
// in the confirmation after sending (the server's numbers).

export function EstimateList({ estimate }: { estimate: Estimate }) {
  const copy = epkCopy.summary;
  if (estimate.lines.length === 0) {
    return <p className="t-body text-sm">{copy.empty}</p>;
  }
  return (
    <div>
      <ul className="divide-y divide-smoke border-y border-smoke">
        {estimate.lines.map((line) => (
          <li key={line.id} className="grid grid-cols-[1fr_auto] gap-x-4 py-3">
            <span className="t-body text-sm">
              {line.name}
              {line.quantity > 1 ? ` x ${line.quantity}` : ""}
            </span>
            <span className="t-ui text-surface-ivory">{formatUsd(line.amount)}</span>
            {line.detail && line.quantity > 1 ? (
              <span className="t-fine col-span-2 text-xs">{line.detail}</span>
            ) : null}
          </li>
        ))}
      </ul>
      {estimate.adjustments.length > 0 ? (
        <dl className="mt-3 space-y-2">
          <div className="grid grid-cols-[1fr_auto] gap-x-4">
            <dt className="t-body text-sm">{copy.subtotalLabel}</dt>
            <dd className="t-ui text-surface-ivory">{formatUsd(estimate.subtotal)}</dd>
          </div>
          {estimate.adjustments.map((adj) => (
            <div key={adj.id} className="grid grid-cols-[1fr_auto] gap-x-4">
              <dt className="t-body text-sm">{adj.name}</dt>
              <dd className="t-ui text-surface-ivory">{formatUsd(adj.amount)}</dd>
              {adj.detail ? <dd className="t-fine col-span-2 text-xs">{adj.detail}</dd> : null}
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

/** The total, labelled in full: "Estimated total, before sales tax". */
export function EstimateTotal({
  total,
  live = false,
}: {
  total: number;
  /** Announce changes to screen readers (the builder's live summary). */
  live?: boolean;
}) {
  return (
    <div className="mt-6">
      <p className="t-ui text-smoke">{epkCopy.summary.totalLabel}</p>
      <p
        className="t-headline display-2 mt-2"
        {...(live ? { "aria-live": "polite" as const, "aria-atomic": true } : {})}
      >
        {formatUsd(total)}
      </p>
    </div>
  );
}

type SummaryProps = {
  estimate: Estimate;
  /** Shown when a send was refused for the selection. */
  error?: string | null;
};

/** The live summary beside the builder. Sticky on desktop. */
export function KitSummary({ estimate, error }: SummaryProps) {
  const copy = epkCopy.summary;
  return (
    <div
      id="kit-summary"
      tabIndex={-1}
      aria-labelledby="kit-summary-heading"
      role="region"
      className="scroll-mt-28 border border-smoke p-6 md:p-8"
    >
      <h3 id="kit-summary-heading" className="t-subhead display-3">
        {copy.heading}
      </h3>
      <div className="mt-5">
        <EstimateList estimate={estimate} />
      </div>
      <EstimateTotal total={estimate.total} live />
      <p className="t-fine mt-4 text-sm">{copy.note}</p>
      {error ? (
        <p role="alert" className="mt-4 text-sm text-accent-gold">
          {error}
        </p>
      ) : null}
    </div>
  );
}
