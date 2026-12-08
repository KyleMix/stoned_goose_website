// Build-side content validation. Parses every CMS-managed file under
// content/ against a zod schema mirroring public/admin/config.yml, so a bad
// commit (hand edit, bad merge, CMS regression) fails the deploy instead of
// shipping a broken page.
//
// Scope: CMS sources only. content/.generated (sync output) and
// content/feeds (fetched feeds) are machine-written and validated by their
// own scripts.
//
// Run: npm run content:validate (wired into prebuild).

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { z } from "zod";
import { isReservedSlug } from "../lib/reserved-slugs";
import { normalizeMenuItem } from "../content/epk";

const ROOT = process.cwd();
const errors: string[] = [];

function fail(file: string, message: string) {
  errors.push(`${relative(ROOT, file)}: ${message}`);
}

// ---------------------------------------------------------------- helpers

// Optional CMS fields arrive as null, "" or are absent. `opt` wraps a schema
// so all three pass; the inner schema only runs on real values.
function opt<T extends z.ZodTypeAny>(schema: T) {
  return z.union([schema, z.literal(""), z.null(), z.undefined()]);
}

const httpsUrl = z
  .string()
  .regex(/^https:\/\/\S+$/, "must be a full https:// address");

// Internal path (/shows), anchor (#sponsors), https URL, mailto or tel link.
const href = z
  .string()
  .regex(
    /^(\/\S*|#\S+|https:\/\/\S+|mailto:\S+|tel:\S+)$/,
    "must start with / for site pages or https:// for outside links",
  );

const videoUrlOrId = z
  .string()
  .regex(
    /^(https:\/\/\S+|[A-Za-z0-9_-]{11})$/,
    "must be a full https:// video link or an 11-character YouTube id",
  );

const parseableDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), {
  message: "must be a date the site can parse (the CMS date picker writes these)",
});

// "7:00 PM". Performer show times are turned into a real start time, so they
// have to parse rather than be free text.
const clockTime = z
  .string()
  .regex(/^\d{1,2}:\d{2} (AM|PM)$/, 'must be a time like "7:00 PM"');

const bool = z.boolean();
const str = z.string();

const navLink = z.object({ label: str, href }).strict();

// The block library (topSections / bottomSections / pages.sections).
// normaliseBlocks defaults every field, so only shape basics are enforced.
const BLOCK_TYPES = [
  "hero",
  "richText",
  "imageCaption",
  "videoEmbed",
  "ctaStrip",
  "mailingList",
  "upcomingShows",
  "latestSocial",
  "pressStrip",
  "rosterTeaser",
  "servicesOverview",
  "shopStrip",
] as const;

const block = z
  .object({ type: z.enum(BLOCK_TYPES) })
  .passthrough();
const blocks = opt(z.array(block));

const NO_EM_DASH_DIRS_EXCLUDED = [".generated", "feeds"];

// ---------------------------------------------------------------- schemas

const bumperList = opt(
  z.array(z.object({ eyebrow: str, body: str, footnote: opt(str) }).strict()),
);

const singletons: Record<string, z.ZodTypeAny> = {
  "home/index.json": z
    .object({
      hero: z
        .object({
          eyebrow: opt(str),
          headline: str.min(1),
          subhead: opt(str),
          primary: z.object({ label: opt(str), href: opt(href) }).strict(),
          secondary: z.object({ label: opt(str), href: opt(href) }).strict(),
        })
        .strict(),
      about: opt(
        z
          .object({
            eyebrow: opt(str),
            heading: opt(str),
            body: opt(str),
            ctaLabel: opt(str),
            ctaHref: opt(href),
          })
          .strict(),
      ),
      services: opt(z.object({ eyebrow: opt(str), heading: opt(str) }).strict()),
      contact: opt(
        z.object({ eyebrow: opt(str), heading: opt(str), body: opt(str) }).strict(),
      ),
      marqueeWords: opt(z.array(str)),
      bumpers: z
        .object({ clarification: bumperList, aside: bumperList, outro: bumperList })
        .strict(),
      mission: opt(
        z
          .object({ show: opt(bool), eyebrow: opt(str), heading: opt(str), body: opt(str) })
          .strict(),
      ),
      topSections: blocks,
      bottomSections: blocks,
    })
    .strict(),

  "site/index.json": z
    .object({
      name: str.min(1),
      shortName: str.min(1),
      tagline: opt(str),
      url: opt(httpsUrl),
      description: str.min(1),
      contact: z
        .object({
          email: str.regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "must be an email address"),
          phone: opt(str),
          phoneTel: opt(str.regex(/^\+[0-9]{7,15}$/, "must be digits with a leading +, e.g. +13605550123")),
          whatsapp: opt(str.regex(/^[0-9]{7,15}$/, "must be digits only, no plus")),
          smsEnabled: opt(bool),
          address: opt(str),
          locality: opt(str),
          region: opt(str),
        })
        .strict(),
      social: z
        .object({
          instagram: opt(httpsUrl),
          facebook: opt(httpsUrl),
          tiktok: opt(httpsUrl),
          youtube: opt(httpsUrl),
          patreon: opt(httpsUrl),
          eventbrite: opt(httpsUrl),
          fourthwall: opt(httpsUrl),
          youtubeChannelId: opt(str),
          facebookPageId: opt(str),
        })
        .strict(),
      podcasts: opt(
        z
          .object({ spotifyShowId: opt(str), applePodcastsId: opt(str), rssUrl: opt(httpsUrl) })
          .strict(),
      ),
      booking: opt(z.object({ calLink: opt(str) }).strict()),
      serviceAreas: opt(z.array(str)),
      press: opt(z.array(z.object({ quote: str, outlet: str, url: opt(httpsUrl) }).strict())),
      nav: opt(z.array(navLink)),
      footer: opt(
        z
          .object({
            locality: opt(str),
            creditLine: opt(str),
            creditHref: opt(href),
            columns: opt(z.array(z.object({ heading: str, items: z.array(navLink) }).strict())),
          })
          .strict(),
      ),
      seo: opt(
        z.object({ keywords: opt(z.array(str)), defaultOgImage: opt(str) }).strict(),
      ),
    })
    .strict(),

  "shows-copy/index.json": z
    .object({
      heading: str.min(1),
      subhead: opt(str),
      emptyState: opt(str),
      featuredSpecial: opt(
        z
          .object({
            title: opt(str),
            subtitle: opt(str),
            blurb: opt(str),
            videoUrl: opt(videoUrlOrId),
            poster: opt(str),
            posterAlt: opt(str),
            comedianHandle: opt(httpsUrl),
          })
          .strict(),
      ),
      presale: opt(
        z
          .object({
            active: opt(bool),
            code: opt(str),
            expiresAt: opt(parseableDate),
            venueName: opt(str),
          })
          .strict(),
      ),
      performerDefaults: opt(
        z
          .object({
            venue: opt(str),
            address: opt(str),
            city: opt(str),
            region: opt(str),
            doors: opt(clockTime),
            show: opt(clockTime),
          })
          .strict(),
      ),
      topSections: blocks,
      bottomSections: blocks,
    })
    .strict(),

  "watch-copy/index.json": z
    .object({
      heading: str.min(1),
      subhead: opt(str),
      emptyClipsLine: opt(str),
      youtubeVideos: opt(z.array(z.object({ url: videoUrlOrId, title: str }).strict())),
      topSections: blocks,
      bottomSections: blocks,
    })
    .strict(),

  "roster-copy/index.json": z
    .object({
      comedians: opt(z.object({ subhead: opt(str), kicker: opt(str) }).strict()),
      about: opt(
        z
          .object({
            heading: opt(str),
            subhead: opt(str),
            story: opt(str),
            oneLine: opt(str),
            crewHeading: opt(str),
            crewSubhead: opt(str),
          })
          .strict(),
      ),
      topSections: blocks,
      bottomSections: blocks,
    })
    .strict(),

  // /open-mics, coming soon. The Log Cabin mic is cancelled.
  "open-mic/index.json": z
    .object({
      eyebrow: opt(str),
      titleLead: opt(str),
      titleEmphasis: opt(str),
      titleTrail: opt(str),
      subhead: opt(str),
      host: opt(
        z
          .object({
            eyebrow: opt(str),
            heading: opt(str),
            body: opt(str),
            instagramLabel: opt(str),
            emailLabel: opt(str),
            emailSubject: opt(str),
            emailBody: opt(str),
            comicsNote: opt(str),
          })
          .strict(),
      ),
      topSections: blocks,
      bottomSections: blocks,
    })
    .strict(),

  // /epk page copy and config. Everything the page renders is required, so a
  // field cleared in the CMS fails the build rather than shipping a blank.
  "epk/index.json": (() => {
    const line = str.min(1);
    const lines = z.array(line).min(1);
    const point = z.array(z.object({ title: line, body: line }).strict());
    const group = z
      .object({ heading: line, hint: opt(str), notes: opt(z.array(line)) })
      .strict();
    return z
      .object({
        meta: z.object({ title: line, description: line }).strict(),
        hero: z
          .object({
            eyebrow: line,
            titleLead: line,
            titleEmphasis: line,
            body: line,
            priceLead: line,
            priceTrail: line,
            cta: line,
            facts: lines,
          })
          .strict(),
        why: z
          .object({ eyebrow: line, heading: line, intro: line, points: point.min(1) })
          .strict(),
        includes: z
          .object({
            eyebrow: line,
            heading: line,
            body: line,
            groups: z
              .array(z.object({ heading: line, items: point.min(1) }).strict())
              .min(1),
            startNote: line,
            taxNote: line,
          })
          .strict(),
        personalize: z
          .object({ eyebrow: line, heading: line, body: line, items: lines, note: line })
          .strict(),
        howItWorks: z
          .object({
            eyebrow: line,
            heading: line,
            steps: z
              .array(
                z
                  .object({ title: line, body: line, list: opt(z.array(line)), note: opt(str) })
                  .strict(),
              )
              .min(1),
          })
          .strict(),
        builder: z
          .object({
            eyebrow: line,
            heading: line,
            intro: line,
            groups: z
              .object({ kit: group, photos: group, video: group, extras: group, after: group })
              .strict(),
            choiceGroups: z.array(
              z.object({ id: line, legend: line, none: line }).strict(),
            ),
            bookedActsNote: line,
            requiresSessionNote: line,
            quantityLabel: line,
            fewerLabel: line,
            moreLabel: line,
          })
          .strict(),
        summary: z
          .object({
            heading: line,
            empty: line,
            subtotalLabel: line,
            totalLabel: line,
            note: line,
            mobileTotalLabel: line,
            mobileButton: line,
            selectionError: line,
          })
          .strict(),
        form: z
          .object({
            eyebrow: line,
            heading: line,
            intro: line,
            nameLabel: line,
            actNameLabel: line,
            emailLabel: line,
            phoneLabel: line,
            phoneHint: line,
            cityStateLabel: line,
            cityStatePlaceholder: line,
            performerTypeLabel: line,
            performerTypePlaceholder: line,
            performerTypes: z
              .object({ comedian: line, musician: line, actor: line, host: line, other: line })
              .strict(),
            hasPhotosLabel: line,
            hasVideoLabel: line,
            yesLabel: line,
            noLabel: line,
            noPhotosHint: line,
            noVideoHint: line,
            linkLabel: line,
            linkPlaceholder: line,
            notesLabel: line,
            notesPlaceholder: line,
            followUpLabel: line,
            followUpEmail: line,
            followUpCall: line,
            callWindowsLabel: line,
            consentLabel: line,
            // Buttons never say buy, checkout, or pay: this is an inquiry.
            submitLabel: line.refine(
              (v) => !/\b(buy|checkout|pay)\b/i.test(v),
              'the send button must not say "buy", "checkout" or "pay"',
            ),
            sendingLabel: line,
            errorText: line,
            rateLimitedText: line,
            noScriptText: line,
          })
          .strict(),
        confirmation: z
          .object({
            heading: line,
            body: line,
            followUpEmail: line,
            followUpCall: line,
            nextStepsHeading: line,
            nextStepsLead: line,
            nextSteps: lines,
            startNote: line,
          })
          .strict(),
        email: z
          .object({
            notificationSubject: line,
            confirmationSubject: line,
            greeting: line,
            intro: line,
            selectionsHeading: line,
            followUpHeading: line,
            nextStepsHeading: line,
            closing: line,
            signature: line,
          })
          .strict(),
        faq: z
          .object({
            eyebrow: line,
            heading: line,
            items: z
              .array(z.object({ q: line, a: line, untilWorkStarts: opt(bool) }).strict())
              .min(1),
          })
          .strict(),
        config: z
          .object({
            workStartDate: str.regex(/^\d{4}-\d{2}-\d{2}$/, "work start date must be YYYY-MM-DD"),
            responseTime: line,
            callTimeZoneLabel: line,
            callWindows: z
              .array(
                z
                  .object({
                    id: str.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "call window id must be lowercase-with-dashes"),
                    label: line,
                  })
                  .strict(),
              )
              .min(1, "at least one call window, or nobody can ask for a call"),
          })
          .strict(),
      })
      .strict();
  })(),

  // /epk menu. Prices are whole dollars; the page and the Worker both price
  // from this file. Cross-item rules (unique ids, choice groups, ranges) are
  // checked in validateEpkMenu below.
  "epk/menu.json": z
    .object({
      items: z
        .array(
          z
            .object({
              id: str.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "id must be lowercase-with-dashes"),
              group: z.enum(["kit", "photos", "video", "extras", "after", "later"]),
              name: str.min(1),
              description: str.min(1),
              price: z.number().int("price must be whole dollars").min(0),
              input: z.enum(["checkbox", "choice", "quantity", "info"]),
              available: bool,
              selectable: bool,
              defaultSelected: opt(bool),
              choiceGroup: opt(str),
              unit: opt(z.enum(["each", "year"])),
              min: opt(z.number().int().min(0)),
              max: opt(z.number().int().min(0)),
              bundle: opt(
                z
                  .object({
                    size: opt(z.number().int().min(2)),
                    price: opt(z.number().int().min(0)),
                  })
                  .strict(),
              ),
              requiresChoice: opt(str),
              percent: opt(z.number().int().min(1).max(100)),
              bookedActsOnly: opt(bool),
            })
            .strict(),
        )
        .min(1),
    })
    .strict(),

  "shop-copy/index.json": z
    .object({
      heading: str.min(1),
      subhead: opt(str),
      collectionUrl: opt(httpsUrl),
      storeUrl: opt(httpsUrl),
      categoryAssignments: opt(
        z.array(
          z
            .object({
              slug: str,
              // Mirrors SHOP_CATEGORIES in content/shop.ts and the select
              // options in public/admin/config.yml. All three move together.
              category: z.enum([
                "Shirts",
                "Hoodies",
                "Hats",
                "Pants",
                "Shorts",
                "Socks",
                "Bags",
                "Drinkware",
                "Stickers and Pins",
                "Accessories",
              ]),
            })
            .strict(),
        ),
      ),
    })
    .strict(),

  "contact-copy/index.json": z
    .object({
      eyebrow: opt(str),
      titleLead: opt(str),
      titleEmphasis: opt(str),
      body: opt(str),
      emailLabel: opt(str),
      phoneLabel: opt(str),
      textCtaLabel: opt(str),
      whatsappCtaLabel: opt(str),
      findUsLabel: opt(str),
      form: opt(
        z
          .object({
            submitLabel: opt(str),
            successText: opt(str),
            errorText: opt(str),
            nameLabel: opt(str),
            emailLabel: opt(str),
            messageLabel: opt(str),
            messagePlaceholder: opt(str),
          })
          .strict(),
      ),
    })
    .strict(),

  "sponsorships/index.json": z
    .object({
      stats: opt(z.array(z.object({ label: str, value: opt(str), detail: opt(str) }).strict())),
      tiers: opt(
        z.array(
          z.object({ name: str, price: str, deliverables: z.array(str) }).strict(),
        ),
      ),
      // Sponsor logos for the strip at the foot of /book. name and logo are
      // both required: a sponsor with no artwork cannot be rendered, and the
      // name is the image alt text.
      sponsors: opt(
        z.array(
          z.object({ name: str, logo: str, url: opt(str) }).strict(),
        ),
      ),
    })
    .strict(),

  "pro-clubs/index.json": z
    .object({
      disclaimer: opt(
        z.object({ eyebrow: opt(str), body: opt(str), footnote: opt(str) }).strict(),
      ),
      spotlight: opt(z.array(str)),
      hidden: opt(z.array(str)),
      clubs: z.array(
        z
          .object({
            name: str.min(1),
            slug: str.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be lowercase-with-dashes"),
            city: opt(str),
            website: httpsUrl,
            eventsUrl: httpsUrl,
            platform: z.enum(["seatengine", "tribe"]),
            includeText: opt(str),
            excludeText: opt(z.array(str)),
            logo: opt(str),
            active: opt(bool),
          })
          .strict(),
      ),
    })
    .strict(),
};

const collections: Record<string, z.ZodTypeAny> = {
  "event-flyers": z
    .object({
      title: str.min(1),
      slug: opt(str),
      eventbriteId: str.regex(/^\d+$/, "Eventbrite ID is the number at the end of the event link"),
      flyer: str.min(1),
      flyerAlt: opt(str),
      draft: opt(bool),
    })
    .strict(),

  performers: z
    .object({
      name: str.min(1),
      // The slug is the page /shows/<slug>. "og" and "uploads" are already
      // folders under /shows (share cards, CMS uploads), so a page there would
      // collide with them.
      slug: str
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "slug must be lowercase words joined by hyphens, e.g. matt-ross")
        .refine((s) => !["og", "uploads"].includes(s), "slug \"og\" and \"uploads\" are taken by /shows/og and /shows/uploads"),
      eventbriteId: opt(str.regex(/^\d+$/, "Eventbrite ID is the number at the end of the event link")),
      date: opt(str.regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")),
      priceDisplay: opt(str.regex(/^\$\d+(\.\d{2})?$/, 'price must be one base price, e.g. "$20"')),
      creditsLabel: opt(str),
      credits: opt(z.array(str)),
      bio: opt(str),
      images: opt(
        z.object({ cutout: opt(str), arch: opt(str), flyer: opt(str) }).strict(),
      ),
      draft: opt(bool),
    })
    .strict(),

  comedians: z
    .object({
      name: str.min(1),
      photo: opt(str),
      photoAlt: opt(str),
      instagram: opt(httpsUrl),
      facebook: opt(httpsUrl),
      website: opt(httpsUrl),
      bio: opt(str),
      reelUrl: opt(httpsUrl),
      credits: opt(z.array(str)),
      draft: opt(bool),
    })
    .strict(),

  members: z
    .object({
      name: str.min(1),
      role: str.min(1),
      index: str.regex(/^\d{2}$/, "display order must be two digits, e.g. 01"),
      photo: opt(str),
      photoAlt: opt(str),
      bio: opt(str),
      draft: opt(bool),
    })
    .strict(),

  services: z
    .object({
      title: str.min(1),
      metaTitle: opt(str),
      metaDescription: opt(str),
      summary: opt(str),
      whatYouGet: opt(z.array(str)),
      idealFor: opt(z.array(str)),
      process: opt(z.array(str)),
      pricing: opt(str),
      faqs: opt(z.array(z.object({ q: str, a: str }).strict())),
      draft: opt(bool),
    })
    .strict(),

  "pricing-tiers": z
    .object({
      name: opt(str),
      bestFor: opt(str),
      price: opt(str),
      items: opt(z.array(str)),
    })
    .strict(),

  shows: z
    .object({
      name: str.min(1),
      start: parseableDate,
      end: opt(parseableDate),
      url: opt(httpsUrl),
      ticketUrl: opt(httpsUrl),
      summary: opt(str),
      imageUrl: opt(str),
      imageAlt: opt(str),
      draft: opt(bool),
      venue: opt(
        z
          .object({
            name: opt(str),
            address: opt(str),
            city: opt(str),
            region: opt(str),
            country: opt(str),
          })
          .strict(),
      ),
      status: opt(z.enum(["ticketed", "free", "tba"])),
      ticketPrice: opt(str),
      doorTime: opt(str),
    })
    .strict(),

  "pro-shows": z
    .object({
      title: str.min(1),
      club: str.min(1),
      start: parseableDate,
      ticketUrl: opt(httpsUrl),
      featured: opt(bool),
      draft: opt(bool),
    })
    .strict(),

  "shop-products": z
    .object({
      name: opt(str),
      price: opt(str),
      url: opt(httpsUrl),
      image: opt(httpsUrl),
      imageAlt: opt(str),
      draft: opt(bool),
    })
    .strict(),

  tiktok: z
    .object({
      title: str.min(1),
      url: httpsUrl,
      poster: opt(str),
      posterAlt: opt(str),
      draft: opt(bool),
    })
    .strict(),

  pages: z
    .object({
      title: str.min(1),
      seoDescription: opt(str),
      ogImage: opt(str),
      draft: opt(bool),
      sections: blocks,
    })
    .strict(),
};

// ---------------------------------------------------------------- runners

function report(file: string, result: z.ZodSafeParseResult<unknown>) {
  if (result.success) return;
  for (const issue of result.error.issues) {
    const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
    fail(file, `${path}: ${issue.message}`);
  }
}

function validateSingletons() {
  for (const [rel, schema] of Object.entries(singletons)) {
    const file = join(ROOT, "content", rel);
    if (!existsSync(file)) {
      fail(file, "file is missing");
      continue;
    }
    try {
      report(file, schema.safeParse(JSON.parse(readFileSync(file, "utf8"))));
    } catch (e) {
      fail(file, `not valid JSON: ${(e as Error).message}`);
    }
  }
}

function collectionEntries(dir: string): Array<{ file: string; slug: string }> {
  const abs = join(ROOT, "content", dir);
  const out: Array<{ file: string; slug: string }> = [];
  if (!existsSync(abs)) return out;
  for (const item of readdirSync(abs, { withFileTypes: true })) {
    if (item.isDirectory()) {
      const index = join(abs, item.name, "index.json");
      if (existsSync(index)) out.push({ file: index, slug: item.name });
    } else if (item.isFile() && item.name.endsWith(".json")) {
      out.push({ file: join(abs, item.name), slug: item.name.replace(/\.json$/, "") });
    }
  }
  return out;
}

function validateCollections() {
  for (const [dir, schema] of Object.entries(collections)) {
    for (const { file, slug } of collectionEntries(dir)) {
      try {
        report(file, schema.safeParse(JSON.parse(readFileSync(file, "utf8"))));
      } catch (e) {
        fail(file, `not valid JSON: ${(e as Error).message}`);
      }
      if (dir === "pages" && isReservedSlug(slug)) {
        fail(file, `page slug "${slug}" is reserved by a built-in route`);
      }
    }
  }
}

// News is markdown with YAML frontmatter; check the fields the cards render.
function validateNews() {
  const dir = join(ROOT, "content", "news");
  if (!existsSync(dir)) return;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    let file: string | null = null;
    if (item.isDirectory()) {
      const p = join(dir, item.name, "index.md");
      if (existsSync(p)) file = p;
    } else if (item.name.endsWith(".md")) {
      file = join(dir, item.name);
    }
    if (!file) continue;
    const raw = readFileSync(file, "utf8");
    if (!raw.startsWith("---")) {
      fail(file, "missing frontmatter block");
      continue;
    }
    const end = raw.indexOf("\n---", 3);
    const head = end === -1 ? "" : raw.slice(3, end);
    for (const key of ["title", "date", "summary"]) {
      const m = head.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
      if (!m || m[1].trim().replace(/^['"]|['"]$/g, "").length === 0) {
        fail(file, `frontmatter is missing "${key}"`);
      } else if (key === "date") {
        const value = m[1].trim().replace(/^['"]|['"]$/g, "");
        if (Number.isNaN(Date.parse(value))) fail(file, `date "${value}" does not parse`);
      }
    }
  }
}

// The EPK menu's cross-item rules, which a per-item schema cannot see. Run on
// the normalized menu (content/epk.ts), exactly as the page and Worker see it.
function validateEpkMenu() {
  const file = join(ROOT, "content", "epk", "menu.json");
  const copyFile = join(ROOT, "content", "epk", "index.json");
  if (!existsSync(file) || !existsSync(copyFile)) return;
  let rawItems: Record<string, unknown>[];
  let copy: { builder?: { choiceGroups?: { id?: string }[] } };
  try {
    rawItems = (JSON.parse(readFileSync(file, "utf8")).items ?? []) as Record<string, unknown>[];
    copy = JSON.parse(readFileSync(copyFile, "utf8"));
  } catch {
    return; // Already reported by validateSingletons.
  }
  const items = rawItems.map(normalizeMenuItem);
  const seen = new Set<string>();
  const choiceGroups = new Set(items.filter((i) => i.choiceGroup).map((i) => i.choiceGroup as string));
  const labelled = new Set((copy.builder?.choiceGroups ?? []).map((g) => g.id));

  for (const item of items) {
    const at = `item "${item.id}"`;
    if (seen.has(item.id)) fail(file, `${at}: duplicate id`);
    seen.add(item.id);
    if (item.input === "choice" && !item.choiceGroup) fail(file, `${at}: a choice item needs a choice group`);
    if (item.input !== "choice" && item.choiceGroup) fail(file, `${at}: only choice items take a choice group`);
    if (item.choiceGroup && item.available && !labelled.has(item.choiceGroup)) {
      fail(file, `${at}: choice group "${item.choiceGroup}" has no label under EPK page copy, Kit builder, Pick-one groups`);
    }
    if (item.input === "quantity") {
      if (item.min === undefined || item.max === undefined) fail(file, `${at}: a quantity item needs a smallest and largest quantity`);
      else if (item.min > item.max) fail(file, `${at}: smallest quantity is above the largest`);
    }
    if (item.percent !== undefined && (item.input !== "checkbox" || item.price !== 0)) {
      fail(file, `${at}: a percent item is a checkbox with price 0`);
    }
    if (item.requiresChoice && !choiceGroups.has(item.requiresChoice)) {
      fail(file, `${at}: needs choice group "${item.requiresChoice}", which no item has`);
    }
    if (item.input === "info" && item.selectable) fail(file, `${at}: an info item cannot be pickable`);
    if (item.group === "after" && item.selectable) fail(file, `${at}: "after" items are information only`);
  }
}

// House rule: no em dashes anywhere in editable content.
function validateNoEmDashes() {
  const base = join(ROOT, "content");
  const walk = (dir: string) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, item.name);
      if (item.isDirectory()) {
        if (dir === base && NO_EM_DASH_DIRS_EXCLUDED.includes(item.name)) continue;
        walk(p);
      } else if (/\.(json|md|mdoc)$/.test(item.name)) {
        const raw = readFileSync(p, "utf8");
        const at = raw.indexOf("—");
        if (at !== -1) {
          const line = raw.slice(0, at).split("\n").length;
          fail(p, `contains an em dash at line ${line}. House rule: use a period, comma, or colon.`);
        }
      }
    }
  };
  walk(base);
}

validateSingletons();
validateCollections();
validateNews();
validateEpkMenu();
validateNoEmDashes();

if (errors.length > 0) {
  console.error(`[content-validate] ${errors.length} problem(s) found:\n`);
  for (const e of errors) console.error("  " + e);
  console.error("\n[content-validate] failing the build so this cannot ship.");
  process.exit(1);
}
console.log("[content-validate] all content files pass.");
