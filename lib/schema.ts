// Centralized schema.org JSON-LD objects and factories.
//
// Everything here is typed against schema-dts (Google's TypeScript types for
// schema.org). A malformed object fails `npm run typecheck`, which is how we
// validate our structured data. Pair any object built here with the <JsonLd>
// server component (components/json-ld.tsx) to render it.
//
// Rule: the markup must match what the page actually renders. Never assert data
// the page does not show. When the CMS lacks a field, omit it rather than fake
// a value.

import type {
  BreadcrumbList,
  ComedyEvent,
  EventStatusType,
  ItemList,
  LocalBusiness,
  Offer,
  Place,
  Product as SchemaProduct,
  Service,
  VideoObject,
  WithContext,
} from "schema-dts";
import type { Show } from "@/content/shows";
import type { Product } from "@/content/shop";
import type { NormalizedVideo } from "@/lib/videos";
import { site } from "@/content/site";
import type { EpkMenuItem } from "@/content/epk";
import { priceLabel } from "@/lib/epk/pricing";

// Canonical production origin. Hard-coded so the @id graph node and absolute
// URLs stay stable regardless of the build environment.
const SITE_URL = "https://www.stonedgooseproductions.com";

// Stable @id for the Organization node. ComedyEvent.organizer references this
// so search engines resolve the show's organizer to the same entity emitted in
// the root layout on every page.
export const ORGANIZATION_ID = `${SITE_URL}/#organization`;

// 1. ORGANIZATION / LOCALBUSINESS
// Loaded in the root layout, so it renders on every page. One merged entity:
// LocalBusiness subclasses Organization, so this single node carries both
// roles. Brand facts (name, description, contact, social, service areas) come
// from the CMS-managed site config so the schema can never drift from the
// on-page NAP data; only legal/founding facts the CMS does not model are
// hardcoded here.
export const organization: WithContext<LocalBusiness> = {
  "@context": "https://schema.org",
  "@type": "LocalBusiness",
  "@id": ORGANIZATION_ID,
  name: site.name,
  legalName: "Stoned Goose Productions LLC",
  url: site.url,
  logo: `${SITE_URL}/brand/SGP_Lockup_Gold.png`,
  image: `${SITE_URL}/opengraph.jpg`,
  description: site.description,
  foundingLocation: "Olympia, WA",
  address: {
    "@type": "PostalAddress",
    addressLocality: site.contact.locality,
    addressRegion: site.contact.region,
    addressCountry: "US",
  },
  areaServed: [...site.serviceAreas],
  // Asserted at the entity level as well as on the contactPoint below, because
  // the home page now prints both on the page. Sourced from the CMS site
  // config, same as everything else here, so the markup cannot drift from the
  // rendered NAP data.
  email: site.contact.email,
  telephone: site.contact.phoneTel,
  founder: [
    { "@type": "Person", name: "Kyle Mixon" },
    { "@type": "Person", name: "Joseph Humphrey" },
    { "@type": "Person", name: "Brendan Meeks" },
  ],
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "bookings",
    email: site.contact.email,
    telephone: site.contact.phoneTel,
  },
  sameAs: [
    site.social.instagram,
    site.social.facebook,
    site.social.tiktok,
    site.social.youtube,
    site.social.patreon,
    site.social.eventbrite,
    site.social.fourthwall,
  ],
};

// 2. COMEDYEVENT
// -----------------------------------------------------------------------------

// Absolutize a CMS image path so the markup carries a fully-qualified URL.
function absoluteUrl(path: string): string {
  return path.startsWith("http") ? path : `${SITE_URL}${path}`;
}

// Pull a clean numeric amount out of a display price like "$10" or "$12.50".
// Returns null for ranges, "Free", or anything we cannot assert as one price.
function parsePrice(raw: string | undefined): string | null {
  if (!raw) return null;
  const match = raw.trim().match(/^\$?(\d+(?:\.\d{1,2})?)$/);
  return match ? match[1] : null;
}

// The CMS Show model has no cancelled/postponed flag yet, so every synced show
// is EventScheduled. When that field lands, map it here (EventCancelled /
// EventPostponed / EventRescheduled) rather than defaulting blindly.
function eventStatusFor(_show: Show): EventStatusType {
  return "https://schema.org/EventScheduled";
}

// Build a ComedyEvent from a Keystatic show. Returns the object WITHOUT an
// @context so it can nest inside the shows-index ItemList; wrap it yourself for
// a standalone per-show emit. Fields the CMS does not carry are omitted, never
// faked, so the markup matches what the page renders.
export function buildComedyEvent(show: Show): ComedyEvent {
  const event: ComedyEvent = {
    "@type": "ComedyEvent",
    name: show.name,
    eventStatus: eventStatusFor(show),
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    organizer: { "@id": ORGANIZATION_ID },
  };

  if (show.start) event.startDate = show.start;
  if (show.end) event.endDate = show.end;
  if (show.summary) event.description = show.summary;
  if (show.imageUrl) event.image = [absoluteUrl(show.imageUrl)];
  if (show.flyer) event.image = [absoluteUrl(show.flyer.src)];

  // A headliner attached by lib/performer-match.ts: name them as the
  // performer, and use the arch headshot and the flyer the card renders in
  // place of Eventbrite's cropped banner.
  const performer = show.performer;
  if (performer) {
    event.performer = { "@type": "Person", name: performer.name };
    // Headliners have their own page; that is the event's canonical URL.
    if (show.slug) event.url = `${SITE_URL}/shows/${show.slug}`;
    const images = [performer.images.arch, performer.images.flyer]
      .filter((src): src is string => Boolean(src))
      .map(absoluteUrl);
    if (images.length > 0) event.image = images;
  }

  // Only emit a Place when there is a real venue name. A bare "TBD" asserts a
  // location the page does not actually show.
  if (show.venue?.name) {
    const place: Place = {
      "@type": "Place",
      name: show.venue.name,
      address: {
        "@type": "PostalAddress",
        ...(show.venue.address ? { streetAddress: show.venue.address } : {}),
        ...(show.venue.city ? { addressLocality: show.venue.city } : {}),
        ...(show.venue.region ? { addressRegion: show.venue.region } : {}),
        addressCountry: show.venue.country ?? "US",
      },
    };
    event.location = place;
  }

  // Offer only when there is a place to buy or RSVP. Price is included only when
  // it parses to a single clean amount; otherwise we keep the offer but drop the
  // price rather than ship a malformed value. For a headliner that amount is
  // the base price from the CMS, the same one the card prints before
  // "+ Eventbrite fees", never Eventbrite's fee inclusive total.
  const offerUrl = show.ticketUrl ?? show.url;
  if (offerUrl) {
    const price =
      show.ticketPrice?.trim().toLowerCase() === "free" ? "0" : parsePrice(show.ticketPrice);
    const offer: Offer = {
      "@type": "Offer",
      url: offerUrl,
      availability: "https://schema.org/InStock",
      priceCurrency: "USD",
      ...(price ? { price } : {}),
    };
    event.offers = offer;
  }

  return event;
}

// 3. VIDEOOBJECT
// -----------------------------------------------------------------------------

// Build a VideoObject for a featured YouTube clip from the normalized shape
// (see lib/videos.ts), so curated and synced-feed clips are described
// identically. uploadDate is emitted only when the source actually knows it,
// rather than faked to satisfy the rich-result requirement.
export function buildVideoObject(video: NormalizedVideo): WithContext<VideoObject> {
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: video.title,
    description: video.description,
    thumbnailUrl: [video.thumbnailUrl],
    contentUrl: video.watchUrl,
    embedUrl: video.embedUrl,
    ...(video.uploadDate ? { uploadDate: video.uploadDate } : {}),
  };
}

// Wrap a set of shows as a single ItemList of ComedyEvents for the shows index.
// Callers must guard on a non-empty list: per spec, emit nothing when there are
// no shows rather than an empty ItemList.
export function buildShowsItemList(shows: Show[]): WithContext<ItemList> {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: shows.map((show, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: buildComedyEvent(show),
    })),
  };
}

// 4. BREADCRUMBLIST
// -----------------------------------------------------------------------------

// Friendly labels for the fixed top-level routes. Anything not listed (a
// dynamic detail slug) falls back to a title-cased slug unless the caller
// passes an explicit lastLabel.
const BREADCRUMB_LABELS: Record<string, string> = {
  shows: "Shows",
  "open-mics": "Open Mics",
  watch: "Watch",
  about: "About",
  book: "Book Us",
  sponsor: "Sponsor a Show",
  epk: "Electronic Press Kit",
  shop: "Shop",
  contact: "Contact",
};

function titleCaseSlug(slug: string): string {
  return slug
    .split("-")
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");
}

// Build a BreadcrumbList from a route path (e.g. "/shop/metal-goose"), always
// rooted at Home. Detail pages should pass `lastLabel` with the real visible
// title (a comedian name, product name, page title) so the final crumb matches
// what the page shows instead of a title-cased slug guess.
export function buildBreadcrumbs(
  path: string,
  lastLabel?: string,
): WithContext<BreadcrumbList> {
  const segments = path.split("/").filter(Boolean);
  const crumbs: Array<{ name: string; url: string }> = [
    { name: "Home", url: `${SITE_URL}/` },
  ];

  let acc = "";
  segments.forEach((seg, i) => {
    acc += `/${seg}`;
    const isLast = i === segments.length - 1;
    const name =
      isLast && lastLabel ? lastLabel : BREADCRUMB_LABELS[seg] ?? titleCaseSlug(seg);
    crumbs.push({ name, url: `${SITE_URL}${acc}` });
  });

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };
}

// 5. PRODUCT
// -----------------------------------------------------------------------------

// Product markup for shop detail pages. The offer points at the Fourthwall
// product URL where checkout actually happens. Price is asserted only when it
// parses to one clean amount; availability only when the sync knows at least
// one variant is purchasable (manual products without variants stay silent on
// availability rather than guessing).
export function buildProductSchema(product: Product): WithContext<SchemaProduct> {
  const images =
    product.images && product.images.length > 0
      ? product.images.map((i) => absoluteUrl(i.url))
      : product.image
        ? [absoluteUrl(product.image)]
        : [];

  const schema: WithContext<SchemaProduct> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    url: `${SITE_URL}/shop/${product.slug}`,
    brand: { "@id": ORGANIZATION_ID },
    ...(images.length > 0 ? { image: images } : {}),
    ...(product.description ? { description: product.description } : {}),
  };

  const price = parsePrice(product.price);
  if (product.url && price) {
    const anyAvailable =
      product.variants && product.variants.length > 0
        ? product.variants.some((v) => v.available)
        : null;
    schema.offers = {
      "@type": "Offer",
      url: product.url,
      price,
      priceCurrency: "USD",
      ...(anyAvailable === null
        ? {}
        : {
            availability: anyAvailable
              ? "https://schema.org/InStock"
              : "https://schema.org/OutOfStock",
          }),
    };
  }

  return schema;
}

// 6. EPK SERVICE
// -----------------------------------------------------------------------------

// The electronic press kit on /epk, as a Service with one Offer per item the
// page lists with a price. Built from the same menu the page renders, so the
// markup cannot drift from it: coming-later items (available: false) are left
// out, as they are off the page.
//
// Every price is before sales tax, which the page says, so each Offer states
// valueAddedTaxIncluded: false. Per-unit and yearly items say so with a unit
// text; the percent-priced rush has no fixed price and is described, not
// priced. The page takes inquiries, not orders, so no Offer claims a checkout
// URL or availability.
export function buildEpkServiceSchema(
  menu: readonly EpkMenuItem[],
  description: string,
): WithContext<Service> {
  const listed = menu.filter((item) => item.available);
  const base = listed.find((item) => item.id === "base-kit");

  const offerFor = (item: EpkMenuItem): Offer => {
    const offer: Offer = {
      "@type": "Offer",
      name: item.name,
      description: item.description,
      url: `${SITE_URL}/epk`,
      seller: { "@id": ORGANIZATION_ID },
    };
    if (item.percent !== undefined) {
      return { ...offer, description: `${item.description} ${priceLabel(item)}.` };
    }
    const unitText =
      item.unit === "year" ? "per year" : item.unit === "each" || item.input === "quantity" ? "each" : undefined;
    return {
      ...offer,
      price: item.price,
      priceCurrency: "USD",
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: item.price,
        priceCurrency: "USD",
        valueAddedTaxIncluded: false,
        ...(unitText ? { unitText } : {}),
      },
    };
  };

  return {
    "@context": "https://schema.org",
    "@type": "Service",
    "@id": `${SITE_URL}/epk#service`,
    name: "Electronic Press Kit",
    serviceType: "Electronic press kit",
    description,
    url: `${SITE_URL}/epk`,
    provider: { "@id": ORGANIZATION_ID },
    ...(base ? { offers: offerFor(base) } : {}),
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Electronic Press Kit menu",
      itemListElement: listed.map(offerFor),
    },
  };
}
