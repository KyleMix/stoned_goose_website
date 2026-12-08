// The site's Worker: static assets, plus one JSON endpoint.
//
// The site is a static export served from /out by Workers Static Assets.
// wrangler.jsonc points `main` here, which also keeps `wrangler deploy` from
// auto-detecting Next.js and trying to wrap the repo with OpenNext (there is
// no server build to wrap).
//
// Assets are matched first, so pages never reach this code. The one exception
// is /api/*, which wrangler.jsonc routes here before the asset lookup
// (`run_worker_first`). The only route under it is the EPK inquiry form's
// POST /api/epk-inquiry (worker/epk-inquiry.ts). Nothing here renders HTML:
// every page still comes from the export.
//
// `scheduled` is the cron trigger in wrangler.jsonc (every 5 minutes): it
// retries any saved EPK inquiry whose emails did not all go out
// (worker/epk-delivery.ts).
//
// This file used to be the open mic sign up API, backed by D1. That list was
// retired in October 2026: comics now message us on Instagram or by email.

import { retryDueInquiries } from "./epk-delivery";
import { EPK_INQUIRY_PATH, handleEpkInquiry, type EpkEnv } from "./epk-inquiry";

interface Env extends EpkEnv {
  ASSETS: Fetcher;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === EPK_INQUIRY_PATH) return handleEpkInquiry(request, env, undefined, ctx);
    return env.ASSETS.fetch(request);
  },

  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(
      retryDueInquiries(env).catch((err) => {
        console.error(`epk-delivery: retry run failed: ${(err as Error).message}`);
      }),
    );
  },
};
