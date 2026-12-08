// Text the EPK inquiry sends: the notification to us, the confirmation to the
// performer, and the "what happens next" lines the page shows after sending.
//
// Pure functions over a validated Inquiry, so the Worker builds both emails
// from server-side data only. Words come from content/epk/index.json.
//
// No "@/" imports: the Worker bundles this file too.

import type { EpkConfig, EpkCopy } from "../../content/epk";
import { isBeforeSiteDate } from "../dates";
import type { Inquiry } from "./inquiry";
import { formatUsd, type Estimate } from "./pricing";

/** One line per item, then subtotal, rush, and the estimated total. */
export function estimateLines(est: Estimate, copy: EpkCopy): string[] {
  const out: string[] = [];
  for (const line of est.lines) {
    const qty = line.quantity > 1 ? ` x ${line.quantity}` : "";
    const detail = line.detail && line.quantity > 1 ? ` (${line.detail})` : "";
    out.push(`- ${line.name}${qty}: ${formatUsd(line.amount)}${detail}`);
  }
  if (est.adjustments.length > 0) {
    out.push(`${copy.summary.subtotalLabel}: ${formatUsd(est.subtotal)}`);
    for (const adj of est.adjustments) {
      out.push(`- ${adj.name}: ${formatUsd(adj.amount)} (${adj.detail})`);
    }
  }
  out.push(`${copy.summary.totalLabel}: ${formatUsd(est.total)}`);
  return out;
}

/** Labels of the picked call windows, in config order. */
export function callWindowLabels(ids: string[], config: EpkConfig): string[] {
  return config.callWindows.filter((w) => ids.includes(w.id)).map((w) => w.label);
}

/** "Email me." or "Call me. Weekday evenings, Sunday daytime. All times Pacific." */
export function followUpLine(
  inquiry: Pick<Inquiry, "followUp" | "callWindows">,
  copy: EpkCopy,
  config: EpkConfig,
): string {
  if (inquiry.followUp === "email") return copy.form.followUpEmail;
  const windows = callWindowLabels(inquiry.callWindows, config).join(", ");
  return `${copy.form.followUpCall} ${windows}. ${config.callTimeZoneLabel}`;
}

/**
 * The next steps, in order. The start-date line drops out on and after
 * config.workStartDate (Pacific), so the copy never promises a date that has
 * already passed.
 */
export function nextSteps(copy: EpkCopy, config: EpkConfig, now: number): string[] {
  const steps = [
    `${copy.confirmation.nextStepsLead} ${config.responseTime}.`,
    ...copy.confirmation.nextSteps,
  ];
  if (isBeforeSiteDate(config.workStartDate, now)) {
    steps.push(copy.confirmation.startNote);
  }
  return steps;
}

/**
 * The confirmation email body, sent to the performer. Cloudflare Email Service
 * sends it as its own email; the formsubmit backup sends it as its autoresponse.
 */
export function confirmationText(
  inquiry: Inquiry,
  copy: EpkCopy,
  config: EpkConfig,
  now: number,
): string {
  const e = copy.email;
  return [
    `${e.greeting}, ${inquiry.name}.`,
    "",
    e.intro,
    "",
    `${e.selectionsHeading} (${inquiry.actName})`,
    ...estimateLines(inquiry.estimate, copy),
    "",
    e.followUpHeading,
    followUpLine(inquiry, copy, config),
    "",
    e.nextStepsHeading,
    ...nextSteps(copy, config, now).map((step) => `- ${step}`),
    "",
    e.closing,
    "",
    e.signature,
  ].join("\n");
}

/**
 * The notification to us, as the named fields formsubmit lays out in a table.
 * Every form field, the itemized kit, and the server-computed estimate.
 */
export function notificationFields(
  inquiry: Inquiry,
  copy: EpkCopy,
  config: EpkConfig,
): Record<string, string> {
  const f = copy.form;
  const types = f.performerTypes as Record<string, string>;
  return {
    [f.nameLabel]: inquiry.name,
    [f.actNameLabel]: inquiry.actName,
    // formsubmit reads the field named exactly "email" as the reply-to address
    // and the autoresponse recipient, so this one key is not a label.
    email: inquiry.email,
    [f.phoneLabel]: inquiry.phone || "(none)",
    [f.cityStateLabel]: inquiry.cityState,
    [f.performerTypeLabel]: types[inquiry.performerType] ?? inquiry.performerType,
    [f.hasPhotosLabel]: inquiry.hasPhotos ? f.yesLabel : f.noLabel,
    [f.hasVideoLabel]: inquiry.hasVideo ? f.yesLabel : f.noLabel,
    [f.linkLabel]: inquiry.link || "(none)",
    [f.notesLabel]: inquiry.notes || "(none)",
    [f.followUpLabel]: followUpLine(inquiry, copy, config),
    [copy.summary.heading]: estimateLines(inquiry.estimate, copy).join("\n"),
    [copy.summary.totalLabel]: formatUsd(inquiry.estimate.total),
  };
}

/**
 * The notification to us as plain text, for Cloudflare Email Service: the same
 * fields formsubmit lays out in a table, one per line. A field that runs over
 * several lines (the itemized kit) starts on the line after its label.
 */
export function notificationText(
  inquiry: Inquiry,
  copy: EpkCopy,
  config: EpkConfig,
): string {
  return Object.entries(notificationFields(inquiry, copy, config))
    .map(([key, value]) => {
      const label = key === "email" ? copy.form.emailLabel : key;
      return value.includes("\n") ? `${label}:\n${value}` : `${label}: ${value}`;
    })
    .join("\n");
}
