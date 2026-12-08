import type { Metadata } from "next";
import { epkBaseKit, epkConfig, epkCopy, epkMenu } from "@/content/epk";
import { PageHeader } from "@/components/page-header";
import { Surface } from "@/components/brand/surface";
import { CtaAnchor } from "@/components/cta-anchor";
import { JsonLd } from "@/components/json-ld";
import { EpkInquiry } from "@/components/epk/epk-inquiry";
import { UntilDate } from "@/components/epk/until-date";
import { isBeforeSiteDate } from "@/lib/dates";
import { formatUsd } from "@/lib/epk/pricing";
import { buildBreadcrumbs, buildEpkServiceSchema } from "@/lib/schema";

export const metadata: Metadata = {
  title: epkCopy.meta.title,
  description: epkCopy.meta.description,
  alternates: {
    canonical: "/epk",
  },
};

// /epk: performers build an electronic press kit from a base plus add-ons and
// send an inquiry. Not a checkout: nothing is charged here. We follow up, send
// an invoice, and the kit is booked once it is paid.
//
// Every word is in content/epk/index.json and every price in
// content/epk/menu.json, both editable at /admin. The form posts to the
// Worker (worker/epk-inquiry.ts), which re-checks and re-prices everything.
//
// Sections, in order: hero, why an EPK, what the Base Kit includes,
// personalization, how it works, kit builder and inquiry form, FAQ. The page
// is laid out to sell: why first, then what you get, then the builder. No
// page-level mark: the header carries the lockup, and this is a product page,
// not a brand moment.
export default function EpkPage() {
  const c = epkCopy;
  // Evaluated at build. UntilDate checks again in the browser, so the start
  // date lines disappear on the day without a rebuild.
  const startShown = isBeforeSiteDate(epkConfig.workStartDate);

  return (
    <>
      <JsonLd schema={buildBreadcrumbs("/epk")} />
      <JsonLd schema={buildEpkServiceSchema(epkMenu, c.meta.description)} />

      {/* 1. Hero */}
      <PageHeader
        eyebrow={c.hero.eyebrow}
        title={
          <>
            {c.hero.titleLead} <span className="text-accent-gold">{c.hero.titleEmphasis}</span>
          </>
        }
        body={c.hero.body}
      >
        <div className="mt-10 flex flex-col gap-8 sm:flex-row sm:items-end sm:gap-12">
          {epkBaseKit ? (
            <div>
              <p className="t-eyebrow">{c.hero.priceLead}</p>
              <p className="t-headline display-1 mt-2">{formatUsd(epkBaseKit.price)}</p>
              <p className="t-fine mt-1 text-sm">{c.hero.priceTrail}</p>
            </div>
          ) : null}
          <BuildCta label={c.hero.cta} cta="epk-hero-build" />
        </div>
        <ul className="mt-12 grid gap-x-8 gap-y-4 border-t border-smoke pt-6 sm:grid-cols-2 lg:grid-cols-4">
          {c.hero.facts.map((fact) => (
            <li key={fact} className="flex items-baseline gap-3">
              <span aria-hidden className="text-accent-gold">
                /
              </span>
              <span className="t-body text-base">{fact}</span>
            </li>
          ))}
        </ul>
      </PageHeader>

      {/* 2. Why an EPK */}
      <Surface
        tone="ivory"
        as="section"
        aria-labelledby="epk-why"
        className="section-y border-b border-smoke"
      >
        <div className="mx-auto max-w-[1400px] px-5 md:px-10">
          <div className="max-w-3xl">
            <p className="t-eyebrow">{c.why.eyebrow}</p>
            <h2 id="epk-why" className="t-headline display-2 mt-4">
              {c.why.heading}
            </h2>
            <p className="t-body mt-6 text-base md:text-lg">{c.why.intro}</p>
          </div>
          <ul className="mt-12 grid grid-cols-1 border-l border-t border-smoke md:grid-cols-2">
            {c.why.points.map((point) => (
              <li key={point.title} className="border-b border-r border-smoke p-8">
                <h3 className="t-subhead text-lg">{point.title}</h3>
                <p className="t-body mt-3 text-base md:text-lg">{point.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </Surface>

      {/* 3. What the Base Kit includes, in groups, with the price */}
      <Surface
        tone="tuxedo"
        as="section"
        aria-labelledby="epk-includes"
        className="section-y border-b border-smoke"
      >
        <div className="mx-auto max-w-[1400px] px-5 md:px-10">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-end lg:gap-16">
            <div className="lg:col-span-8">
              <p className="t-eyebrow">{c.includes.eyebrow}</p>
              <h2 id="epk-includes" className="t-headline display-2 mt-4">
                {c.includes.heading}
              </h2>
              <p className="t-body mt-6 max-w-2xl text-base md:text-lg">{c.includes.body}</p>
            </div>
            {epkBaseKit ? (
              <div className="border border-accent-gold p-8 lg:col-span-4">
                <p className="t-eyebrow">{c.hero.priceLead}</p>
                <p className="t-headline display-1 mt-2">{formatUsd(epkBaseKit.price)}</p>
                <p className="t-fine mt-1 text-sm">{c.hero.priceTrail}</p>
                <div className="mt-6">
                  <BuildCta label={c.hero.cta} cta="epk-includes-build" full />
                </div>
              </div>
            ) : null}
          </div>

          <div className="mt-12 grid grid-cols-1 border-l border-t border-smoke sm:grid-cols-2 lg:grid-cols-4">
            {c.includes.groups.map((group) => (
              <div key={group.heading} className="border-b border-r border-smoke p-6 md:p-8">
                <h3 className="t-eyebrow">{group.heading}</h3>
                <ul className="mt-6 space-y-6">
                  {group.items.map((item) => (
                    <li key={item.title}>
                      <p className="t-subhead text-base">{item.title}</p>
                      <p className="t-body mt-2 text-sm md:text-base">{item.body}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-baseline sm:justify-between">
            <UntilDate date={epkConfig.workStartDate} shownAtBuild={startShown}>
              <p className="t-subhead text-lg">{c.includes.startNote}</p>
            </UntilDate>
            <p className="t-fine text-sm">{c.includes.taxNote}</p>
          </div>
        </div>
      </Surface>

      {/* 4. Personalized to you */}
      <Surface
        tone="ivory"
        as="section"
        aria-labelledby="epk-personalize"
        className="section-y border-b border-smoke"
      >
        <div className="mx-auto max-w-[1400px] px-5 md:px-10">
          <div className="grid gap-12 md:grid-cols-12 md:gap-16">
            <div className="md:col-span-6">
              <p className="t-eyebrow">{c.personalize.eyebrow}</p>
              <h2 id="epk-personalize" className="t-headline display-2 mt-4">
                {c.personalize.heading}
              </h2>
              <p className="t-body mt-6 text-base md:text-lg">{c.personalize.body}</p>
            </div>
            <div className="md:col-span-6">
              <ul className="divide-y divide-smoke border-y border-smoke">
                {c.personalize.items.map((item) => (
                  <li key={item} className="t-subhead py-4 text-lg">
                    {item}
                  </li>
                ))}
              </ul>
              <p className="t-body mt-6 text-base">{c.personalize.note}</p>
            </div>
          </div>
        </div>
      </Surface>

      {/* 5. How it works */}
      <Surface
        tone="tuxedo"
        as="section"
        aria-labelledby="epk-how"
        className="section-y border-b border-smoke"
      >
        <div className="mx-auto max-w-[1400px] px-5 md:px-10">
          <p className="t-eyebrow">{c.howItWorks.eyebrow}</p>
          <h2 id="epk-how" className="t-headline display-2 mt-4">
            {c.howItWorks.heading}
          </h2>
          <ol className="mt-12 grid grid-cols-1 border-l border-t border-smoke sm:grid-cols-2 lg:grid-cols-4">
            {c.howItWorks.steps.map((step, i) => (
              <li key={step.title} className="flex flex-col border-b border-r border-smoke p-6 md:p-8">
                <span aria-hidden className="t-headline display-3">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="t-subhead mt-4 text-lg">{step.title}</h3>
                <p className="t-body mt-3 text-base">{step.body}</p>
                {"list" in step && step.list?.length ? (
                  <ul className="mt-3 space-y-1">
                    {step.list.map((item) => (
                      <li key={item} className="flex items-baseline gap-3">
                        <span aria-hidden className="text-smoke">
                          /
                        </span>
                        <span className="t-body text-base">{item}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {"note" in step && step.note ? (
                  <p className="t-fine mt-3 text-sm">{step.note}</p>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      </Surface>

      {/* 6. Kit builder and inquiry form */}
      <Surface tone="tuxedo" as="div" className="border-b border-smoke">
        <EpkInquiry />
      </Surface>

      {/* 7. FAQ */}
      <Surface tone="ivory" as="section" aria-labelledby="epk-faq" className="section-y">
        <div className="mx-auto max-w-[1400px] px-5 md:px-10">
          <div className="grid gap-12 md:grid-cols-12 md:gap-16">
            <div className="md:col-span-4">
              <p className="t-eyebrow">{c.faq.eyebrow}</p>
              <h2 id="epk-faq" className="t-headline display-2 mt-4">
                {c.faq.heading}
              </h2>
            </div>
            <dl className="divide-y divide-smoke border-y border-smoke md:col-span-8">
              {c.faq.items.map((item) => {
                const row = (
                  <div key={item.q} className="py-6">
                    <dt className="t-subhead text-lg">{item.q}</dt>
                    <dd className="t-body mt-3 text-base md:text-lg">{item.a}</dd>
                  </div>
                );
                return "untilWorkStarts" in item && item.untilWorkStarts ? (
                  <UntilDate key={item.q} date={epkConfig.workStartDate} shownAtBuild={startShown}>
                    {row}
                  </UntilDate>
                ) : (
                  row
                );
              })}
            </dl>
          </div>
        </div>
      </Surface>
    </>
  );
}

/** The gold "build your kit" button: rests gold, hovers ivory. */
function BuildCta({ label, cta, full = false }: { label: string; cta: string; full?: boolean }) {
  return (
    <CtaAnchor
      cta={cta}
      href="#builder"
      className={`group inline-flex h-12 w-full items-center justify-center gap-3 bg-accent-gold px-7 t-ui text-surface-tuxedo transition-colors hover:bg-surface-ivory${full ? "" : " sm:w-auto"}`}
    >
      {label}
      <span aria-hidden className="transition-transform group-hover:translate-y-0.5">
        ↓
      </span>
    </CtaAnchor>
  );
}
