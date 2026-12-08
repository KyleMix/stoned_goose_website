# Stoned Goose Productions

Source for [stonedgooseproductions.com](https://www.stonedgooseproductions.com).

> Black-and-white editorial. Stoner haze. Late-night cable-bumper energy. Built clean.

## Stack

- **Next.js 15** App Router + React 18 + TypeScript (strict)
- **Tailwind CSS v3**, custom tokens (`ink`, `bone`, `hazard`, `haze`)
- **Framer Motion** for atmospheric motion
- **Static export** (`output: "export"`). Output is `/out`. No server.
- No CMS. Content lives in typed TS files under `/content`.

## Setup

Requires Node 20+.

```bash
npm install
npm run dev
```

Dev server runs at http://localhost:3000.

## Scripts

```bash
npm run dev        # local dev
npm run build      # static export to /out (runs prebuild syncs + postbuild feeds)
npm run lint       # next lint
npm run typecheck  # tsc --noEmit
npm run analyze    # ANALYZE=true next build, opens bundle-analyzer in browser
npm run sync       # umbrella: runs every sync:* script in sequence

# Build-time content feeds. Each script tolerates missing env vars and
# network failures so static builds always succeed (the previous JSON
# stays in place when a sync can't run).
npm run sync:shows        # Eventbrite organizer events
npm run sync:fourthwall   # products + imgproxy URLs from Fourthwall
```

`build`, `lint`, and `typecheck` must pass before any commit. A husky
pre-commit hook runs ESLint on staged TS/TSX via lint-staged.

## Deploy

### Vercel
Push to a connected branch. Vercel reads `next.config.mjs` and ships the static export. `vercel.json` handles old-slug redirects and OG image MIME headers.

### Cloudflare Pages
- Build command: `npm run build`
- Build output directory: `out`
- Node: `20`
- Old-slug redirects via `public/_redirects`. OG image MIME via `public/_headers`.

### Netlify
- Build command: `npm run build`
- Publish directory: `out`
- Same `_redirects` / `_headers` files as Cloudflare.

If the host honors none of those (rare), the meta-refresh stubs in `public/<old-slug>/index.html` still bounce visitors from old URLs to the new ones.

### Your own server (Docker, nginx, rsync)

See [`SERVER_DEPLOYMENT.md`](./SERVER_DEPLOYMENT.md). Three drop-in paths:

- **Docker Compose + Caddy** (auto-HTTPS, one command on a clean VPS): `docker compose --profile prod up -d --build`
- **Docker only** behind an existing proxy: `docker compose up -d --build site` (nginx on `127.0.0.1:8080`)
- **Host nginx + rsync** (no Docker): `DEPLOY_HOST=user@server ./deploy/deploy.sh`

All three serve the same `/out` directory. The nginx/Caddy configs under
[`deploy/`](./deploy/) mirror the redirects and headers in
`public/_redirects` and `public/_headers` so legacy slugs and OG image
MIME behave identically across hosts.

## Admin (`/admin`)

Owner-side CMS for editing site content from a browser, including phone.
Backed by [Sveltia CMS](https://github.com/sveltia/sveltia-cms), a git-based
visual editor. Schema lives in `public/admin/config.yml`. Editable content
files live under `content/` and the admin commits saves to GitHub. Static
export rules out a server-side API route, so auth runs through a small free
GitHub OAuth relay (the `sveltia-cms-auth` Cloudflare Worker); no backend
server and no per-build env var are required.

### One-time setup

See **"Editing with Sveltia CMS"** in
[`SERVER_DEPLOYMENT.md`](SERVER_DEPLOYMENT.md) for the full walkthrough. In
short:

1. Register a **GitHub OAuth App** (Authorization callback URL points at the
   auth Worker).
2. Deploy the free **`sveltia-cms-auth`** Cloudflare Worker; set the OAuth
   client id/secret as Worker secrets.
3. Put the Worker URL in `public/admin/config.yml` under `backend.base_url`.

### Daily use

Open `/admin` on the live site, click "Sign in with GitHub", edit content.
Each save commits to the repo on `main`. Cloudflare Pages picks up the push
and auto-deploys, so the change is live in about a minute or two.

`/admin` is `Disallow`ed in `robots.txt` and the page sets `noindex`. Images
uploaded through the admin are auto-resized by the `Optimize images` GitHub
Action before the host builds (see `.github/workflows/optimize-images.yml`).

## Repo layout

```
app/                  # App Router routes
  layout.tsx          # Shell: nav, footer, fonts, grain, JSON-LD, optional Plausible
  page.tsx            # Home
  sitemap.ts          # /sitemap.xml at build
  members/, comedians/, shows/, watch/, services/, services/[slug]/,
  shop/, sponsor/, submit/, contact/, not-found.tsx
  <route>/opengraph-image.tsx  # per-route OG card (templated)
components/           # Reusable React components
  hero.tsx, nav.tsx, footer.tsx, marquee.tsx, grain.tsx, page-header.tsx,
  bumper.tsx, rotating-bumper.tsx, reel-card.tsx, contact-form.tsx, form-field.tsx,
  services-overview.tsx, upcoming-shows-block.tsx, section-header.tsx
content/              # Typed content (single source of truth)
  site.ts             # Brand, contact, social, nav
  home.ts             # Hero, marquee, services list, bumper alternates, mission slot
  members.ts          # Crew + pillars (bio field optional)
  comedians.ts        # Roster + clarifying subhead
  shows.ts            # Featured special + upcomingShows
  watch.ts            # Reels + optional youtubeVideos
  services.ts         # 5 service detail pages + tiers
  shop.ts             # Fourthwall product list
  sponsorships.ts     # Tiers + stats
lib/
  og-template.tsx     # Shared ImageResponse for per-route OG cards
public/               # Static assets
  favicon.png, opengraph.jpg
  robots.txt          # Points at /sitemap.xml
  _redirects          # Cloudflare/Netlify redirects
  _headers            # Force image/png on extensionless OG routes
  sponsorship-one-sheet.txt
  <old-slug>/index.html   # Meta-refresh fallback for /about, /media, etc
  images/members/, images/comedians/, images/media/
vercel.json           # Vercel-only redirects + OG headers
docs/
  content-inventory.md       # Old-site copy archive
  interaction-motion-plan.md # Motion brief
AUDIT.md              # Site audit driving site/audit-fixes
SPEC.md               # Interview decisions
IMPLEMENTATION.md     # Phase A-D plan
CLAUDE.md             # House rules
```

## Design system

- **Color**: ink `#0A0A0A`, bone `#EFE9DD`, hazard `#F2EA00`. Hazard is the one accent. Periods, primary CTAs, hover states, and the rare phrase that earns it.
- **Type**: Fraunces (display, italic emphasis), Inter (body), JetBrains Mono (UI/eyebrows). Three families. No others.
- **Texture**: SVG grain overlay site-wide (`<Grain />`), halftone treatment on imagery via CSS, optional CRT scanlines on hero. No PNG masks.
- **Motion**: slow, atmospheric, deliberate. `prefers-reduced-motion` honored globally.

## Editing content

Two paths in, one source of truth.

1. **From the live site.** Add `?edit=1` to any URL once. A small "Edit"
   dock pins itself to the bottom-right and links straight into the CMS
   pages that back what you're looking at. Toggle off with `?edit=0`. The
   preference sticks in `localStorage`.
2. **From the admin.** Go to `/admin`, sign in with GitHub, edit. Each save
   commits to `main` and the host redeploys.

The full page-to-admin map lives in
[`docs/editing-content.md`](docs/editing-content.md). Schema lives in
`public/admin/config.yml`; the JSON it writes lives under `content/<name>/`;
thin TypeScript shims in `content/*.ts` re-export it with the typed shape
components import. Don't edit copy in components, it isn't there.

### Adding new pages and customising sections

Editor-created pages live at `/<slug>` (e.g. `/about`, `/faq`) and are
composed in the admin from a block library: hero, rich text, image, video,
CTA, mailing list, plus reusable blocks like Upcoming shows and Latest social.
Each major marketing page (home, shows, watch, roster, open-mic) also exposes
`Top sections` and `Bottom sections` arrays so the same blocks can be dropped
into the core pages without code. See [`docs/editor.md`](docs/editor.md) for
the step-by-step. New blocks are added in
[`components/blocks/`](components/blocks/) and wired through
[`components/section-renderer.tsx`](components/section-renderer.tsx) and the
section block `types` in `public/admin/config.yml`.

### Owner-pending content (flagged in source)

These fields ship empty or with TODO markers. Drop in real content to light them up.

| Admin surface | Field | What it does |
|---|---|---|
| Shows copy | `featuredSpecial.videoUrl` | When set, swaps "Coming soon" on `/shows` and `/watch` for the play CTA. |
| Crew members | `bio` | Renders a 2-3 sentence bio under the role on `/roster`. |
| Home page | `mission` | When the checkbox is on, shows a mission strip between bumpers on home. |
| Home page | `marqueeWords` | Verify or replace any stat. House rule: no invented stats. |
| Home page | `bumpers.*` | Three slot pools, three drafts each. One variant chosen per session. |
| Home page | `hero.italicLine` | Hero right-column italic. |
| Roster copy | `comedians.subhead` | "Our Friends." clarifier. Edit if a different framing fits better. |
| Watch copy | `youtubeVideos` | When populated, renders a grid of up to 5 linked YouTube videos in the Channel section on `/watch`. |
| Shop products | `image` | Products with an empty `image` are hidden from `/shop`. Paste Fourthwall imgproxy URLs to restore. |
| Sponsorships | `stats[].value` | Values flagged with TODO(owner). Confirm or replace. |

## Environment variables

```bash
# Optional. Set to your Plausible domain to enable analytics.
NEXT_PUBLIC_PLAUSIBLE_DOMAIN=stonedgooseproductions.com
```

Unset = no analytics ship. See `.env.example` for the rest.

### Integration cheat sheet

Every integration is a build-time pull or click-to-load embed. Tokens are
read by `sync:*` and `feeds:*` scripts only, never reach the client
bundle. Schedule rebuilds via GitHub Actions when token rotation matters.

| Service | Script | Auth | Token expiry | Owner setup |
|---|---|---|---|---|
| Eventbrite | `sync:shows` | Personal token | Long-lived | Generate in Eventbrite account settings |
| Fourthwall | `sync:fourthwall` | Basic auth | Long-lived | Fourthwall Open API credentials |
| Instagram | `feeds:instagram` | Long-lived user token | ~60 days | Meta for Developers app + Graph API. Refresh with `npm run refresh:instagram-token`. |
| YouTube | n/a | None (hand-curated links) | n/a | Paste up to 5 video URLs into `content/watch.ts` `youtubeVideos` |
| Facebook | `feeds:facebook` | Page token | ~60 days (extend to never-expiring) | Same Meta app as Instagram, Page-level perms. Page ID in `content/site.ts`. |
| Facebook Events | `sync:facebook-events` | Page token (same as above) | Same | Reuses the page token + `FACEBOOK_PAGE_ID` env var |
| TikTok | n/a | None (embeds) | n/a | Paste video URLs into `content/social.ts` `tiktokVideos` |
| Patreon | `sync:patreon` | None (RSS) | n/a | Paste public RSS URL into `PATREON_RSS_URL` |
| Plausible | n/a | Public domain | n/a | `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` |
| GSC / Bing | n/a | Verification meta tag | Long-lived | `NEXT_PUBLIC_GSC_VERIFICATION` / `NEXT_PUBLIC_BING_VERIFICATION` |
| IndexNow | postbuild | Random key | Long-lived | `INDEXNOW_KEY` (postbuild writes the key file into /out) |

### Social feeds (Instagram, Facebook)

Instagram and Facebook refresh on a single 6-hour cron via
`.github/workflows/refresh-feeds.yml`. The workflow runs each fetch
script under `continue-on-error`, so a single platform outage does not
block the other, and commits any diff to `content/feeds/*.json` with
`[skip ci]` so the push does not loop.

YouTube is no longer auto-fetched. Top 5 videos are hand-picked via
`content/watch.ts` `youtubeVideos`. No API key, no cron.

Required GitHub Actions secrets:

```
INSTAGRAM_ACCESS_TOKEN         long-lived IG user token (~60 day expiry)
FACEBOOK_PAGE_ACCESS_TOKEN     page-level access token (extend to never-expiring)
```

Page ID lives in `content/site.ts` (public value, safe to commit), not in
env. Set `site.social.facebookPageId` once and forget.

Manual run:

```bash
INSTAGRAM_ACCESS_TOKEN=xxx npm run feeds:instagram
FACEBOOK_PAGE_ACCESS_TOKEN=zzz npm run feeds:facebook
npm run feeds:all   # both in sequence
```

Manual cron trigger: `Actions → Refresh social feeds → Run workflow`.

Build-time validation: `lib/feeds.ts` parses each JSON through Zod on
import. A malformed feed file fails the build with a clear field-path
error so API drift surfaces immediately.

Full token-setup walkthrough lives at [`docs/feeds.md`](docs/feeds.md).

### Instagram token rotation

Long-lived IG tokens last ~60 days and can be refreshed any time after the
first 24 hours for another 60 days.

```bash
INSTAGRAM_ACCESS_TOKEN=<current> npm run refresh:instagram-token
gh secret set INSTAGRAM_ACCESS_TOKEN --body '<new token>'
```

When the token dies, the next `refresh-feeds.yml` run will write
`content/feeds/instagram.error.log` (gitignored) and the cached posts go
stale. The "Feed Stale Render" Plausible event also fires on the home
page so the staleness shows up in analytics.

### Newsletter (open follow-up decision)

`formsubmit` collects emails into the owner's inbox. That's a list, not a
sender. When the owner is ready to actually broadcast, three open-source-
friendly options to evaluate (none is wired up yet):

- **Buttondown** (paid, simple, hosted)
- **Kit / ConvertKit** (paid, marketing focus)
- **Listmonk** (self-host, MIT, requires a server, breaks the static-only
  posture; would need a build-time API call from a sync script)

The static-export constraint means the only zero-server option is Listmonk
called from a sync script. Decide before wiring.

## Forms

All forms route through `components/contact-form.tsx`, which posts to `formsubmit.co/ajax/${site.contact.email}`. A hidden `_honey` field acts as the spam honeypot.

The exception is the /epk inquiry form (`components/epk/inquiry-form.tsx`). It posts to `/api/epk-inquiry` on the Worker, which re-checks and re-prices the kit server side, saves the inquiry to D1, and emails it through Resend, with formsubmit as the backup and retries if both are down. See SERVER_DEPLOYMENT.md, "EPK inquiry endpoint".

## Lighthouse

Lighthouse CI runs on every PR via `.github/workflows/lighthouse.yml` and
fails when any of Performance, Accessibility, Best Practices, or SEO drops
below 90. Reports upload as a workflow artifact.

To run locally against the static export:

```bash
npm run build
npx --yes @lhci/cli@0.14.x autorun --config=./.lighthouserc.json
```

Targets: 90+ across Performance, Accessibility, Best Practices, SEO.

Latest scores get logged here per route. Update after each Lighthouse CI run.

| Route | Perf | A11y | BP | SEO | Run |
|---|---|---|---|---|---|
| `/` | TBD | TBD | TBD | TBD | TBD |
| `/shows` | TBD | TBD | TBD | TBD | TBD |
| `/services` | TBD | TBD | TBD | TBD | TBD |
| `/watch` | TBD | TBD | TBD | TBD | TBD |
| `/contact` | TBD | TBD | TBD | TBD | TBD |

### Lighthouse, UI polish pass (2026-04-28)

The polish-pass branch (`claude/ui-polish-mobile-logo-001`) ships favicon
+ apple-touch-icon + manifest + per-route OG corner mark, plus the mobile
composition pass. Lighthouse cannot be measured from the codespace
container directly (no Chrome shipped), so authoritative numbers come
from the `.github/workflows/lighthouse.yml` run that fires on every PR.

| Route | Perf | A11y | BP | SEO | Run |
|---|---|---|---|---|---|
| `/` | TBD (PR CI) | TBD | TBD | TBD | UI polish PR |
| `/shows` | TBD | TBD | TBD | TBD | UI polish PR |
| `/services` | TBD | TBD | TBD | TBD | UI polish PR |
| `/watch` | TBD | TBD | TBD | TBD | UI polish PR |
| `/contact` | TBD | TBD | TBD | TBD | UI polish PR |

If any score lands below 90 the workflow will fail loud; investigate the
artifact before merging.

### Latest static-export verification (2026-04-28, UI polish pass)

- `npm run build` green, all routes including new `/manifest.webmanifest`
  + `/brand/*` assets land in `/out`.
- `npm run lint` and `npm run typecheck` green.
- Per-route OG cards render with the 88px Stoned Goose mark in the
  top-right corner (data-URI embedded at build time, no fs hit per render).
- Old static-slug meta-refresh stubs (`/about`, `/media`,
  `/comic-submissions`, `/sponsorships`, `/book-a-show`) intact, plus
  `_redirects` (Cloudflare/Netlify) and `vercel.json` redirects.
- Manifest references the favicon set; `theme-color` and
  `apple-mobile-web-app-capable` ship in every route's `<head>`.

### Latest static-export verification (2026-04-27)

Run from the build container against `npm run build` output served by `npx serve out`.

- `npm run build` — green, 33 routes generated (10 pages + 5 service slugs + 10 OG cards + 8 service slug variants).
- `npm run lint` — green, zero warnings.
- `npm run typecheck` — green.
- Smoke checks via `curl`:
  - `/`, `/shows`, `/services`, `/watch`, `/shop`, `/sitemap.xml` all 200.
  - Per-route `/<path>/opengraph-image` 200 with PNG response.
  - `out/about/index.html` ships meta-refresh to `/members/`; `out/_redirects`
    ships 308s for all five legacy slugs.
  - Layout `LocalBusiness` JSON-LD present on every page.
  - `Service` + `BreadcrumbList` JSON-LD present on `/services/<slug>`.
  - `Event` JSON-LD scaffolded on `/shows`, currently empty (no shows on calendar).
- `out/sitemap.xml` enumerates 15 URLs (10 statics + 5 service slugs).

## Project docs

- `AUDIT.md`: snapshot audit driving the `site/audit-fixes` branch.
- `SPEC.md`: interview decisions captured before implementation.
- `IMPLEMENTATION.md`: phased plan (A quick wins, B content, C UX, D polish).
- `CLAUDE.md`: house rules.
