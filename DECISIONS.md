# DECISIONS.md

Autonomous judgment calls made during the 2026-07-03 full-site pass, with one-line rationales. Items the pass deliberately did not touch are under "Deferred - needs human review".

## Decisions

- Phase 1: Converted 20 photographic PNG/JPEG portraits and posters (>=60 KB, >=25% savings) to WebP q82 and updated every reference (content JSON, shows-copy, generated indexes). Originals deleted from the working tree but preserved in git history. Public images: 4.10 MB -> 1.18 MB.
- Phase 1: Deleted `public/images/media/halloween.png` and `matt-loes.png` (and their WebP conversions): zero references anywhere in the repo; legacy from the pre-redesign /watch page.
- Phase 1: Removed the `xlsx` dependency: zero imports across app/, components/, lib/, scripts/.
- Phase 1: Trimmed font loading to used weights only (Fraunces 400 normal+italic, Inter 400/500/600, JetBrains Mono unchanged). No `font-light/bold/black` utilities exist in the codebase and headings render at 400 via Tailwind preflight's `font-weight: inherit`.
- Phase 1: Kept Lenis smooth scroll and the `@fullcalendar/*` deps: Lenis is a deliberate design choice that already respects reduced motion, and FullCalendar feeds the intentionally dark `_calendar` route (see Deferred).
- Phase 1: Left `EditOverlay` eagerly bundled: it is ~2 kB of plain React with no heavy deps, so a lazy split would cost more in indirection than it saves.

- Replaced the stale AUDIT.md (written against the old /members + /services IA at main@fb950f6) with a fresh audit of the current site; the old version remains in git history.
- The task brief said "Keystatic CMS"; the repo actually uses Sveltia CMS (Decap-compatible) at /admin reading content/*/index.json. All CMS-compatibility rules were applied to the Sveltia config and content JSON instead.

- Phase 3: Merged the duplicate Organization + LocalBusiness schema nodes into one LocalBusiness entity (LocalBusiness subclasses Organization) sourced from the CMS site config, so schema and on-page NAP can never drift. The site layout no longer emits its own LocalBusiness.
- Phase 3: Shortened the default title to "Stoned Goose Productions · Olympia Comedy Production" (52 chars) and trimmed meta descriptions to 155 chars at word boundaries via a shared helper; the full CMS description still feeds schema.org and page copy.
- Phase 3: Fixed the `_headers` OG rule: exported OG images carry a build-hash suffix (opengraph-image-<hash>), which the old `/*/opengraph-image` pattern never matched. Updated vercel.json mirror to match. Removed the rule for the retired /services route.
- Phase 3: Removed `/shows#id` fragment entries from the sitemap: crawlers collapse fragments, so they were noise.
- Phase 3: Added Product + Offer schema to shop detail pages (price only when it parses cleanly, availability only when variant data exists).
- Phase 3: Skipped a generated opengraph-image for the homepage: it intentionally uses the brand photo at /opengraph.jpg, which outperforms a text-only generated card.

- Phase 4: The hero now renders a "Next on stage" ticket strip when `upcomingShows[0]` exists. It renders nothing today (calendar empty) and lights up automatically when a show is entered, putting the ticket CTA above the fold per the brief.
- Phase 4: /shows empty state promoted Eventbrite to the primary (hazard) CTA, added a mailing-list anchor link, and cross-links to /watch, /roster, /open-mics so the ticket path never dead-ends.
- Phase 4: Shop grid no longer hides the 15 imageless products; they render typographic placeholder cards (photographed products sort first per category) so every SKU stays shoppable.
- Phase 4: Draft services are filtered from the /book list, sitemap, and next-service navigation; their URLs stay live with the existing draft banner.
- Phase 4: Cart operations now surface a visible role=alert error in the drawer instead of only console.error; the Leaflet map renders a text fallback if the runtime fails to load.
- Phase 4: Added an optional name field to the general quote form.

- Phase 5: Rewrote the contact form success/error strings in the CMS to match the site register ("Message sent. A human reads these. You'll hear back."), reworded the unverifiable "fastest-growing comedy platform" sponsor claim, cleaned the lucky-dime mic note, fixed the "3-4" en dash range, trimmed leading spaces and tracking params from watch video entries, deduplicated shop category assignments.
- Phase 5: Fixed three open-mic source records the normalization layer was papering over: Ballard Mandarin city set to Seattle (from its own address), "8201 launge" -> "8201 Lounge", "Conercopia" -> "Cornercopia". Quality report now 0 errors, 15 warnings (was 1 error, 17 records).
- Phase 5: External link crawl could not run from this sandbox: the environment's network policy denies general egress (CONNECT 403 from the gateway for non-allowlisted hosts; 274 of 280 URLs unreachable including google.com). The repo's lychee GitHub workflow already link-checks in CI with full egress; rely on that run.

- Phase 6: Deleted three components with zero importers (comedy-calendar, the orphaned news-feed renderer, feed-freshness); all recoverable from git history. Kept pro-shows-calendar and the @fullcalendar deps because the dark-launched `_calendar` route uses them.
- Phase 6: Removed the unused `RESERVED_SLUG_ERROR` export, added a reserved-slugs sync test (every app/(site) route folder must be in RESERVED_SLUGS), and wired `npm run test` into CI, which previously never ran the smoke tests.
- Phase 6: Left the husky pre-commit hook as lint-staged only; adding a pre-push typecheck is a workflow-preference call for the owner (CI already enforces typecheck).

- Open mics retirement: /open-mics is now only the Log Cabin Comedy Open Mic, our own Monday room. The Pacific Northwest map (85 crowd-sourced records, Leaflet, marker clustering, the submit and update dialogs, the Google Sheet sync and the quality report) and the Open Mic Explorer app announcement were both removed at the owner's direction. Times, venue and motto come off the poster the owner supplied; the old CMS record said "biweekly" and the poster says every Monday, so the poster won.
- Open mics retirement: dropped `leaflet`, `leaflet.markercluster` and their types. /open-mics fell from ~180 kB first load to 142 kB, and the map bundle left the shared chunks.
- Open mics retirement: the app's store-required pages (/open-mics/privacy, /open-mics/terms, the static /open-mics/delete-account) and its deep-link files (/.well-known/apple-app-site-association, assetlinks.json) went with it. Safe because the app never shipped: there is no store listing pointing at those URLs. They are deliberately not redirected, since aiming a privacy policy at a show listing is worse than a 404. /open-mics/map IS redirected 308 to /open-mics in all three host configs, because that URL had real traffic.
- Open mics retirement: `ShowInfoBlock` gained an optional `recurring` prop. A weekly room has no single date, and a "next Monday" computed at build time freezes into a static export and goes stale in a week. The prop fills the date and time slots without adding or reordering any, so the mandated sequence (date, venue, doors and show time, price, ticket link) is unchanged.
- Open mics retirement: the mic page states no cover charge. The poster does not name a price, and the house rule forbids inventing one, so the CMS price field is empty and renders no price row at all.

## Deferred - needs human review

- **Publishing the /calendar route (pro shows).** A synced, ticketed calendar of 60+ regional pro shows exists behind the underscore-private `app/(site)/_calendar` folder, deliberately unpublished via `lib/navigation.ts`. Publishing it would change site IA and surface scraped third-party content (with known HTML-entity bugs in titles). That is an owner-level product decision, so it stays dark; the entity-decoding bug is noted so titles are clean whenever it ships.
- **Populating `content/shows` with real upcoming shows.** The ticket path is empty because no shows exist in the CMS. Inventing shows would violate the no-invented-content rule; only the owner or the Eventbrite sync (needs `EVENTBRITE_PRIVATE_TOKEN`) can fill it.
- **Fourthwall product images for the 15 hidden products.** Requires pasting real image URLs from Fourthwall; cannot be fabricated.
- **Turnstile / CAPTCHA on forms.** Forms POST client-side to formsubmit.co, which cannot verify Cloudflare Turnstile tokens, and formsubmit's own captcha breaks the AJAX flow. Real spam protection means moving submission to a Worker (or formsubmit's hashed endpoint + reCAPTCHA). Honeypots stay in place; the endpoint swap is an infrastructure decision for the owner.
- **Per-mic "last verified" dates in the Open Mic Explorer.** Requires a freshness field and a verification workflow (tracked in OPEN_MICS_DATA_QUALITY.md); displaying a made-up date would violate the no-invented-content rule.
- **/book/collaboration copy.** The live page has TODO placeholders filtered at render and a one-line FAQ. Needs real copy from the owner; marking it draft would pull a live URL.
- **ComedyEvent `performer` and show time zones.** Adding performers needs a lineup field in the show CMS model (schema change), and asserting correct startDate offsets needs verified Pacific-offset timestamps once real shows exist. Both are data-model decisions for the owner; `lib/schema.ts` documents the mapping to add.

---

# CMS editor pass (Sveltia), 2026-07-03

Judgment calls made during the /admin editor hardening pass. Findings and
statuses live in CMS_AUDIT.md; this is the why.

## Decisions

- Phase 1: Guarded the shims (site.ts, home.ts, shows.ts, members.ts, comedians.ts, sponsorships.ts) instead of marking every rendered field required in config. Rationale: a field an editor is allowed to clear must never crash the build; required flags stay reserved for fields that are editorially mandatory (show name and start, open mic venue and city).
- Phase 1: Pinned Sveltia CMS to 0.170.0 in public/admin/index.html (was floating unpkg latest). A CMS that changes under the editor with no commit in this repo is a support hazard. Bump procedure documented inline.
- Phase 1: Shows now slug from name plus start date ({{fields.name}}-{{fields.start | date('YYYY-MM-DD')}}) and store as <slug>/index.json like every other collection. Safe because content/shows had zero entries. start became required: the slug needs it, and a dateless show cannot sort into the upcoming list. Sveltia supports these Static-CMS-style slug transformations.
- Phase 1: Made open_mics venue and city required. All 90 real entries already have both, and the slug template builds filenames from them.
- Phase 1: Normalized the 4 open-mic entries missing "frequency" to "weekly" via migration script, matching the fallback the shim was already applying. Files and config now agree without silent correction.
- Phase 1: Removed the dead Keystatic-era data-shape branches (discriminant/value handling in lib/blocks.ts, content/shows.ts presale, content/home.ts mission) after verifying zero content files contain a "discriminant" key.
- Phase 1: Kept sponsorships.stats and site.podcasts in the config even though nothing renders them. Sveltia rewrites the whole file on save, so deleting the config fields would silently drop that stored data on the next save. Both are owner-marked future slots.
- Phase 1: Kept ADMIN_PLAN.md; it is self-marked as historical and documents why Sveltia replaced the Keystatic plan.
- Phase 2: Rewrote every label and hint in plain language with concrete examples (link formats, image sizes, date behavior). Verified via a config diff script that all 645 field name paths survived unchanged, so no stored data is orphaned.
- Phase 2: pro_shows.club switched from a free-typed string to a relation widget picking from the pro-clubs list (value stays the club slug string, so existing and synced data are unaffected). Sveltia supports relation lookups into file collections with wildcard paths.
- Phase 2: Field order now follows editorial priority (what an editor always fills comes first; technical fields like map coordinates, SEO overrides, and future slots sink to the bottom).
- Phase 2: Added default sort (shows and news by date descending, members by display order), view filters (drafts, ticket status, featured), and view groups (open mics by day and city). An "upcoming vs past" filter is not expressible in Sveltia view_filters (patterns are static regexes, no date math), so ticket-status filters plus date sort stand in. Logged under deferred.
- Phase 2: news.date became a date-only picker (YYYY-MM-DD). News cards never show a time, and the collection is empty, so nothing to migrate.
- Phase 2: pro_shows slug now includes the start date, matching shows. No entries exist on disk, so no renames.
- Phase 2: Kept identifier-from-folder quirks for pricing tiers and shop products (name field stays optional with a "leave blank" hint) rather than backfilling name fields into 21 JSON files that the folder slug already identifies.
- Phase 3: URL fields got https patterns with plain-language error messages; internal link fields accept /page, #anchor, https://, mailto: or tel:. Contact email, dialing number, and WhatsApp fields validate their exact formats. All 163 config patterns compile-checked, and every existing content value passes them.
- Phase 3: open mic signupUrl deliberately accepts either a real link or written instructions ("Host makes the list"). The rendering layer (classifySignup) already supports instruction text and renders it as a note, so the config and the new validator mirror that exactly instead of forcing a data migration that would change on-page presentation.
- Phase 3: Fixed one real data bug the validator caught: the Woodinville "Rooney's" mic had an empty venue field; set venue to the mic name (no invented facts, same fallback the display layer used).
- Phase 3: Added scripts/validate-content.ts (zod) validating every CMS file: singleton shapes, collection entries, news frontmatter, reserved page slugs, and a repo-wide em dash scan over editable content. Wired into prebuild before indexing and into npm test, so a bad commit fails the deploy on Cloudflare and in CI. Proven by negative test: corrupting site.json fails the run with three readable errors.
- Phase 3: Created the five missing media folders (uploads, news, tiktok, shows, clubs) with .gitkeep so per-field upload targets all exist and land where the shims expect. Public path mapping verified per field: bare filenames for shims that prefix (/images/comedians, members, tiktok, shows) and absolute paths for the rest.
- Phase 3: Navigation and footer stay editable rather than excluded: content/site.ts falls back to the built-in menu when the list is emptied, hrefs are pattern-validated, and the hint warns the editor. Excluding them entirely would push routine menu edits back to code changes, which defeats the point of the CMS.
- Phase 4: CMS commits now carry a "content:" prefix via backend.commit_messages (create/update/delete/upload), so editor activity is distinguishable from code commits at a glance. No [skip ci] marker: a CMS commit must trigger a deploy, that is the whole pipeline.
- Phase 4: The OAuth relay Worker (stonedgoosecms.kylewmixon.workers.dev) could not be reached from this sandbox; the environment denies general outbound traffic. Its committed configuration (base_url, documented callback URL, ALLOWED_DOMAINS guidance) was reviewed statically and is consistent. A one-time live login test after merge is listed as deferred. The auth provider was not changed.
- Phase 4: Hardened the setup docs: ALLOWED_DOMAINS should list exact hostnames only. The previous docs suggested adding *.pages.dev, which would allow every Cloudflare Pages site on the internet to bounce logins through the relay; the recommendation now is one explicit preview hostname if needed.
- Phase 4: Documented and verified the local editing path: with npm run dev, the editor lives at /admin/index.html (checked: 200 in dev; bare /admin only resolves on the deployed static host) and Sveltia's built-in Work with Local Repository mode needs no auth. No local_backend config or proxy is required with Sveltia.
- Phase 4: Deploy trigger traced: save -> content: commit on main -> Cloudflare build -> prebuild validate + reindex -> static export. Because every page is statically generated per build, new content appears with no revalidation hooks. The optimize-images workflow adds a second deploy after heavy uploads; acceptable and documented.
- Phase 5: The end-to-end test entries (one per collection, saved exactly as Sveltia writes them, including null for cleared optional fields) exposed two real bugs that only a genuine CMS save would hit: the shims' JSON type casts failed to compile against null-valued fields, and the news frontmatter parser turned "key: null" into the literal string "null". Both fixed (null-tolerant casts plus coercions; YAML null spellings treated as absent). This validated the whole pass: the editor's first real save would previously have broken the deploy.
- Phase 5: Corrected the TikTok collection description after render verification: clips appear in the home Latest strip (and the Latest social posts block), not on /watch as the old docs claimed. The shim now also prefers the typed title over de-slugging the folder name.
- Phase 5: CMS_GUIDE.md is the canonical editor guide; the three older overlapping docs (docs/EDITING.md, docs/editor.md, docs/editing-content.md) got a pointer banner instead of deletion, since they hold detail (block library tables, workflows) still worth keeping.


## Deferred - needs human review (CMS pass)

- **Live OAuth login test.** The sandbox cannot reach stonedgoosecms.kylewmixon.workers.dev (network egress denied), so the sign-in loop needs one manual pass after merge: open /admin privately, sign in, save a trivial edit, confirm a content: commit lands and deploys.
- **ALLOWED_DOMAINS on the auth Worker.** Lives in the Cloudflare dashboard, not the repo. Confirm it lists exactly www.stonedgooseproductions.com (plus one explicit preview hostname if you edit from previews). SERVER_DEPLOYMENT.md now documents why wildcards are risky.
- **Upcoming-vs-past show filter in the editor.** Sveltia view_filters take static patterns only; date-relative filters are not supported in 0.170.0. Ticket-status filters plus default date sort stand in. Revisit on future Sveltia releases.


---

# EPK inquiry page (/epk), 2026-12-08

## Decisions

- The brief said to reuse the open mic sign-up's patterns. That sign-up (and its D1-backed Worker) was retired with the open mic, so the form reuses the site's remaining form primitives (`components/form-field.tsx`, the `_honey` honeypot, formsubmit) instead.
- Server side is the existing Worker, not a new service: `POST /api/epk-inquiry` validates, recomputes the total from the same `content/epk/menu.json` the page renders, and relays through formsubmit.co (the owner chose this over adding a mail provider). Browser totals are never trusted; the confirmation and both emails use the server's numbers. This overrides the old "the Worker holds no server logic" rule in CLAUDE.md, which is updated: still no HTML from the Worker.
- Recipient is `vars.EPK_INQUIRY_TO` in wrangler.jsonc (owner-supplied), not a secret and not hard-coded in code.
- Spam: honeypot, a 2.5 second time trap in the browser, Origin check, 16 KB body cap, and a Cloudflare rate limiting binding (5 per minute per IP) with a per-instance fallback.
- The menu lives in CMS-editable JSON with a normalizer, because Sveltia saves cleared fields as null or "" and a `percent: null` must not turn an item into a percent item. The content validator cross-checks the menu's rules (choice groups, references, ranges) so a bad CMS edit fails the build instead of shipping a menu the server rejects.
- Rush is 25 percent of every other picked item, rounded half up to the dollar (Math.round), and an inquiry of rush alone is rejected.
- City and state, performer type, and the two "already have photos / video" answers are required; link and notes are optional; phone is required only when the act asks for a call.
- The Jan 1, 2027 start lines (includes note, one FAQ item, the last next step in the confirmation and the email) hide themselves from that day on, Pacific, in the browser and in the Worker, without a rebuild.
- The 1-camera Filmed Set copy says "at a Stoned Goose show, or our open mic once it is back" instead of the brief's "Monday open mic": the Monday mic was cancelled in October 2026 and CLAUDE.md forbids bringing it back.
- No page-level mark on /epk: the header carries the lockup, and the page sells to performers (an audience), so the badge does not belong.

## Deferred - needs human review (EPK)

- **formsubmit activation.** formsubmit emails an activation link the first time a new form posts to an inbox. Done by the owner on 2026-12-08.
- **Rate limiter namespace.** `namespace_id: "1001"` must not collide with another rate limiter in the Cloudflare account.
- **Hosting.** The endpoint only exists on the Workers deploy. Pages, Vercel and the self-hosted options serve the page with a submit that fails over to the email link.
- **Scheduling link.** `components/epk/inquiry-form.tsx` marks where a scheduling link goes (`SCHEDULING LINK GOES HERE`). No scheduler was integrated, per the brief.

## Revision, owner feedback (2026-12-08)

- Page reorganized to sell first: hero with quick facts, why an EPK, what the Base Kit gets you (with a price card), personalization, how it works, builder and form, FAQ. Same five colors and type roles; the layout is new to this page.
- The booker list is now front and center: the Base Kit includes a spot on the EPK list we send to bookers and managers filling spots and festivals (owner-stated fact).
- One-sheet PDF folded into the Base Kit (in the zip and as a download on the EPK page). Removed the 3 camera Filmed Set, the booking form and avails calendar, and performer documents. Clips are $10 each with no bundle.
- New extras are not added until the owner sets prices: no invented prices.
- Second revision: owner approved the Base Kit additions (contact and booking block, custom link preview, bio in two lengths, QR code, pitch email template, festival heads-ups by email) and four extras at owner-set prices (bio written for you $40, retouching your own photos $10 each, social banner set $30, YouTube thumbnails $20 each). "What you get" is grouped into Your page, Your files, Getting you booked, The service. "How it works" is four steps, with what the act sends folded into step 3.

## Reliable delivery (2026-12-08)

formsubmit.co went down (Cloudflare 521 on every path), came back, then slowed to 13 to 15 seconds a request, past the Worker's 10 second relay timeout. Each time, performers saw "That didn't send." A form that takes money cannot lose a lead to one outside service.

- Every valid inquiry is saved to D1 (`stonedgoose-epk`, `migrations/0001_epk_inquiries.sql`) before any email. Saved means the performer sees success at once.
- The emails go out after the response (`ctx.waitUntil`), through formsubmit, with a 25 second timeout. A slow formsubmit no longer shows as a failure.
- A 5-minute cron retries what is still owed, backing off to once a day, 8 attempts in all, then `gave-up`. Rows hold a 10-minute lease while being delivered so two runs never send the same inquiry. A formsubmit post that times out but was delivered anyway gets sent again on retry: a duplicate notification is preferred over a lost one.
- Free plan only: the owner does not want to pay for anything now. Cloudflare Email Service (Workers Paid) was built and tested as a sender, then left unconfigured. The code uses it when the `EPK_EMAIL` binding is present; SERVER_DEPLOYMENT.md has the steps.
- Resend added as the main sender (owner approved the new service and its secret). After the save-first change went live, formsubmit answered every relay from the Worker with 429 or a timeout, so leads were saved but no email reached anyone. Resend is free (3,000 a month, 100 a day), sends from our own domain, and takes an idempotency key per email, so retries cannot duplicate. formsubmit stays as the backup.
- `RESEND_API_KEY` is a Worker secret set in the dashboard, never in the repo. `EPK_FROM` is `epk@mail.stonedgooseproductions.com`, a send-only address on the subdomain verified in Resend (the root domain is not added there).
- New copy: `email.confirmationSubject`, the subject of the performer's confirmation when a direct sender sends it.
- Logs and `last_error` carry the inquiry id and error codes only.

### Deferred, needs the owner

- **Retention.** Inquiries stay in D1 until deleted. No purge is scheduled; pick a window if you want one.
- **Resend setup** (SERVER_DEPLOYMENT.md, "Resend setup, one time"): account, domain DNS records, API key, then the `RESEND_API_KEY` secret. Until then formsubmit is the only sender.
- **If both senders stay down for more than two days,** rows reach `gave-up` and only the D1 console shows them.
