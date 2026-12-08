"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { epkConfig, epkCopy, epkMenu } from "@/content/epk";
import { site } from "@/content/site";
import { InquiryForm, type SentInquiry } from "@/components/epk/inquiry-form";
import { KitBuilder } from "@/components/epk/kit-builder";
import { EstimateList, EstimateTotal, KitSummary } from "@/components/epk/kit-summary";
import { callWindowLabels, nextSteps } from "@/lib/epk/messages";
import { defaultSelection, estimate, formatUsd, type Selection } from "@/lib/epk/pricing";

// Sections 4 and 5 of /epk: the kit builder and the inquiry form, sharing one
// selection, with the summary beside them.
//
// Desktop: two columns. The summary sits in the right column across both
// sections and sticks, so the estimate stays in view while the form is filled.
// Mobile: one column (builder, summary, form) and a bar pinned to the bottom
// with the running total, shown while the builder or form is on screen and
// the summary itself is not.
//
// After a successful send the whole block becomes the confirmation, with the
// server's numbers. Nothing about the inquiry goes in the URL.

export function EpkInquiry() {
  const [selection, setSelection] = useState<Selection>(() => defaultSelection(epkMenu));
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [sent, setSent] = useState<SentInquiry | null>(null);
  const est = useMemo(() => estimate(selection, epkMenu), [selection]);

  const wrapRef = useRef<HTMLDivElement>(null);
  const barVisible = usePinnedBar(wrapRef, !sent);

  function onSelectionChange(next: Selection) {
    setSelection(next);
    setSelectionError(null);
  }

  if (sent) {
    return <Confirmation sent={sent} fallback={est} />;
  }

  return (
    <div ref={wrapRef} className="pb-28 lg:pb-0">
      <div className="mx-auto grid max-w-[1400px] gap-12 px-5 md:px-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:gap-16">
        <section
          id="builder"
          aria-labelledby="builder-heading"
          className="scroll-mt-24 pt-20 md:pt-28 lg:col-start-1 lg:row-start-1"
        >
          <p className="t-eyebrow">{epkCopy.builder.eyebrow}</p>
          <h2 id="builder-heading" className="t-headline display-2 mt-4">
            {epkCopy.builder.heading}
          </h2>
          <p className="t-body mt-6 max-w-col text-base md:text-lg">{epkCopy.builder.intro}</p>
          <div className="mt-12">
            <KitBuilder selection={selection} onChange={onSelectionChange} />
          </div>
        </section>

        <aside
          aria-label={epkCopy.summary.heading}
          className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:pt-28"
        >
          <div className="lg:sticky lg:top-28">
            <KitSummary estimate={est} error={selectionError} />
          </div>
        </aside>

        <section
          id="inquiry"
          aria-labelledby="inquiry-heading"
          className="scroll-mt-24 border-t border-smoke pb-20 pt-16 md:pb-28 lg:col-start-1 lg:row-start-2"
        >
          <p className="t-eyebrow">{epkCopy.form.eyebrow}</p>
          <h2 id="inquiry-heading" className="t-headline display-2 mt-4">
            {epkCopy.form.heading}
          </h2>
          <p className="t-body mt-6 max-w-col text-base md:text-lg">{epkCopy.form.intro}</p>
          <noscript>
            <p className="t-body mt-6 text-base">
              {epkCopy.form.noScriptText}{" "}
              <a href={`mailto:${site.contact.email}`} className="underline underline-offset-4">
                {site.contact.email}
              </a>
            </p>
          </noscript>
          <div className="mt-10">
            <InquiryForm
              selection={selection}
              onSelectionError={setSelectionError}
              onSent={setSent}
            />
          </div>
        </section>
      </div>

      {barVisible ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-smoke bg-surface-tuxedo lg:hidden">
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4 px-5 py-3">
            <p>
              <span className="t-ui block text-smoke">{epkCopy.summary.mobileTotalLabel}</span>
              <span className="t-headline text-2xl">{formatUsd(est.total)}</span>
            </p>
            <a
              href="#kit-summary"
              className="inline-flex h-12 items-center bg-accent-gold px-5 t-ui text-surface-tuxedo transition-colors hover:bg-surface-ivory"
            >
              {epkCopy.summary.mobileButton}
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Whether the mobile bar shows: the builder/form block is on screen and the
 * summary is not. While it shows, the page's scroll padding grows by its
 * height so a focused field is never hidden behind it.
 */
function usePinnedBar(wrapRef: React.RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [inBlock, setInBlock] = useState(false);
  const [summaryInView, setSummaryInView] = useState(false);

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") return;
    const wrap = wrapRef.current;
    const summary = document.getElementById("kit-summary");
    if (!wrap || !summary) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === wrap) setInBlock(entry.isIntersecting);
        if (entry.target === summary) setSummaryInView(entry.isIntersecting);
      }
    });
    observer.observe(wrap);
    observer.observe(summary);
    return () => observer.disconnect();
  }, [wrapRef, enabled]);

  const visible = enabled && inBlock && !summaryInView;

  useEffect(() => {
    const root = document.documentElement;
    if (!visible) return;
    const previous = root.style.scrollPaddingBottom;
    root.style.scrollPaddingBottom = "6rem";
    return () => {
      root.style.scrollPaddingBottom = previous;
    };
  }, [visible]);

  return visible;
}

function Confirmation({ sent, fallback }: { sent: SentInquiry; fallback: ReturnType<typeof estimate> }) {
  const copy = epkCopy.confirmation;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const summaryEstimate = sent.estimate ?? fallback;
  const steps = sent.nextSteps ?? nextSteps(epkCopy, epkConfig, Date.now());
  const windows = callWindowLabels(sent.callWindows, epkConfig);

  useEffect(() => {
    const heading = headingRef.current;
    if (!heading) return;
    heading.focus();
    heading.scrollIntoView({ block: "start" });
  }, []);

  return (
    <section
      id="inquiry"
      aria-labelledby="epk-sent-heading"
      className="mx-auto max-w-[1400px] px-5 section-y md:px-10"
    >
      <div className="max-w-3xl">
        <p className="t-eyebrow">{epkCopy.form.eyebrow}</p>
        <h2
          id="epk-sent-heading"
          ref={headingRef}
          tabIndex={-1}
          className="t-headline display-1 mt-4 scroll-mt-28"
        >
          {copy.heading}
        </h2>
        <p className="t-body mt-6 text-base md:text-lg">{copy.body}</p>

        <div className="mt-10 border border-smoke p-6 md:p-8">
          <h3 className="t-subhead display-3">{epkCopy.summary.heading}</h3>
          <div className="mt-5">
            <EstimateList estimate={summaryEstimate} />
          </div>
          <EstimateTotal total={summaryEstimate.total} />
        </div>

        <p className="t-body mt-8 text-base">
          {sent.followUp === "call" ? `${copy.followUpCall} ${windows.join(", ")}. ${epkConfig.callTimeZoneLabel}` : copy.followUpEmail}
        </p>

        <h3 className="t-subhead display-3 mt-12">{copy.nextStepsHeading}</h3>
        <ol className="mt-6 space-y-3">
          {steps.map((step, i) => (
            <li key={step} className="flex items-baseline gap-4">
              <span className="t-ui text-accent-gold">{String(i + 1).padStart(2, "0")}</span>
              <span className="t-body text-base">{step}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
