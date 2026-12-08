// Site config shim. Reads the CMS-managed JSON written by the admin
// at /admin and re-exports the typed shape components have always imported.

import siteData from "./site/index.json";

export type PressItem = {
  quote: string;
  outlet: string;
  url?: string;
};

export type NavLink = {
  label: string;
  href: string;
};

export type FooterColumn = {
  heading: string;
  items: NavLink[];
};

type SiteShape = {
  name: string;
  shortName: string;
  tagline: string;
  url: string;
  description: string;
  contact: {
    email: string;
    phone: string;
    phoneTel: string;
    whatsapp: string | null;
    smsEnabled: boolean;
    address: string;
    locality: string;
    region: string;
  };
  social: {
    instagram: string;
    facebook: string;
    tiktok: string;
    youtube: string;
    patreon: string;
    eventbrite: string;
    fourthwall: string;
    youtubeChannelId: string;
    facebookPageId: string;
  };
  podcasts: {
    spotifyShowId: string | null;
    applePodcastsId: string | null;
    rssUrl: string | null;
  };
  booking: {
    /** Cal.com link like "username/intro-call". Null hides the call embed. */
    calLink: string | null;
  };
  serviceAreas: readonly string[];
};

// Defaults applied when the CMS JSON has not been edited yet. They mirror
// what used to be hardcoded in this file so the site keeps working before the
// first save from /admin.
// Five links. "Book us" is not in here: it is the header's one gold button,
// rendered separately so it never reads as a peer of the others.
// Shop used to be footer-only, on the reasoning that it sells to fans and this
// site exists to reach clients. It is in the header now: a merch shop nobody
// can find from the top of the page is a merch shop nobody buys from, and it
// still sits last, after the four links that do the booking work.
const DEFAULT_NAV: NavLink[] = [
  { label: "Shows", href: "/shows" },
  { label: "About", href: "/about" },
  { label: "Open Mic", href: "/open-mics" },
  { label: "Watch", href: "/watch" },
  { label: "EPK", href: "/epk" },
  { label: "Shop", href: "/shop" },
];

const DEFAULT_FOOTER: {
  locality: string;
  creditLine: string;
  creditHref: string;
  columns: FooterColumn[];
} = {
  locality: "Olympia, WA",
  creditLine: "Website Design by Kyle Mixon.",
  creditHref: "",
  // Two columns, not three. "Home" is the logo, "Contact" is the address block
  // beside these columns, and "Tickets." was a second name for Shows.
  // "Open Mic" is a coming soon page until we find the next room.
  columns: [
    {
      heading: "Pages",
      items: [
        { label: "Shows", href: "/shows" },
        { label: "About", href: "/about" },
        { label: "Open Mic", href: "/open-mics" },
        { label: "Watch", href: "/watch" },
        { label: "EPK", href: "/epk" },
        { label: "Shop", href: "/shop" },
      ],
    },
    {
      heading: "Work with us",
      items: [
        { label: "Book us", href: "/book" },
        { label: "Sponsor a show", href: "/sponsor" },
      ],
    },
  ],
};

// Normalize the JSON shape so the types and defaults match what call sites
// expect. Empty strings on optional fields are coerced to null.
const raw = siteData as unknown as {
  name: string;
  shortName: string;
  tagline: string;
  url: string;
  description: string;
  contact: {
    email: string;
    phone: string;
    phoneTel: string;
    whatsapp?: string;
    smsEnabled?: boolean;
    address: string;
    locality: string;
    region: string;
  };
  social: SiteShape["social"];
  podcasts?: {
    spotifyShowId?: string;
    applePodcastsId?: string;
    rssUrl?: string;
  } | null;
  booking?: {
    calLink?: string;
  } | null;
  serviceAreas?: string[] | null;
  press?: PressItem[];
  nav?: NavLink[];
  footer?: {
    locality?: string;
    creditLine?: string;
    creditHref?: string;
    columns?: FooterColumn[];
  };
  seo?: {
    keywords?: string[];
    defaultOgImage?: string;
  };
};

// Optional CMS fields arrive as null (or are absent) when an editor clears
// them. Every optional object/list gets a guard here so a legal save in
// /admin can never crash the build at import time.
export const site: SiteShape = {
  name: raw.name,
  shortName: raw.shortName,
  tagline: raw.tagline ?? "",
  url: raw.url ?? "",
  description: raw.description,
  contact: {
    email: raw.contact.email,
    phone: raw.contact.phone ?? "",
    phoneTel: raw.contact.phoneTel ?? "",
    whatsapp: raw.contact.whatsapp ? raw.contact.whatsapp : null,
    smsEnabled: raw.contact.smsEnabled ?? true,
    address: raw.contact.address ?? "",
    locality: raw.contact.locality ?? "",
    region: raw.contact.region ?? "",
  },
  social: raw.social,
  podcasts: {
    spotifyShowId: raw.podcasts?.spotifyShowId ? raw.podcasts.spotifyShowId : null,
    applePodcastsId: raw.podcasts?.applePodcastsId ? raw.podcasts.applePodcastsId : null,
    rssUrl: raw.podcasts?.rssUrl ? raw.podcasts.rssUrl : null,
  },
  booking: {
    calLink: raw.booking?.calLink ? raw.booking.calLink : null,
  },
  serviceAreas: raw.serviceAreas ?? [],
};

export const press: PressItem[] = raw.press ?? [];

export const nav: NavLink[] =
  raw.nav && raw.nav.length > 0 ? raw.nav : DEFAULT_NAV;

export const footer = {
  locality: raw.footer?.locality?.length ? raw.footer.locality : DEFAULT_FOOTER.locality,
  creditLine: raw.footer?.creditLine?.length ? raw.footer.creditLine : DEFAULT_FOOTER.creditLine,
  creditHref: raw.footer?.creditHref?.length ? raw.footer.creditHref : DEFAULT_FOOTER.creditHref,
  columns:
    raw.footer?.columns && raw.footer.columns.length > 0
      ? raw.footer.columns
      : DEFAULT_FOOTER.columns,
};

export const seo = {
  keywords: raw.seo?.keywords ?? [],
  defaultOgImage:
    raw.seo?.defaultOgImage && raw.seo.defaultOgImage.length > 0
      ? raw.seo.defaultOgImage
      : null,
};
