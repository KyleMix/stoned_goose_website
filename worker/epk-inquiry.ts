// POST /api/epk-inquiry: the EPK inquiry form's server side.
//
// The one piece of server logic on the site. It renders no HTML: it checks a
// JSON body, prices it, saves it, and sends two emails (worker/epk-delivery.ts).
//
//   1. Same-origin JSON only, 16 KB at most.
//   2. Rate limited per IP: Cloudflare's rate limit binding when it is
//      configured (wrangler.jsonc, EPK_RATE_LIMITER), else a per-isolate
//      fallback so a missing binding still limits something.
//   3. Honeypot. A filled `_honey` gets a success reply and sends nothing,
//      because telling a bot which check caught it teaches the next one.
//   4. validateInquiry(): every field re-checked, the kit re-checked against
//      content/epk/menu.json, and the total recomputed from the menu. A total
//      in the body is never read.
//   5. Saved to D1, then delivered: Cloudflare Email Service first, formsubmit
//      as the backup, the cron trigger retrying whatever is still owed.
//
// The performer is told it went through as soon as the inquiry is saved, and
// the emails go out after the response (ctx.waitUntil). If it could not be
// saved, the emails are sent first and an error is shown only if ours failed.

import { epkConfig, epkCopy, epkMenu } from "../content/epk";
import { validateInquiry } from "../lib/epk/inquiry";
import { nextSteps } from "../lib/epk/messages";
import type { Estimate } from "../lib/epk/pricing";
import {
  defaultDeps,
  deliver,
  newRecord,
  recipient,
  storeFor,
  type EpkDeps,
  type EpkEnv,
} from "./epk-delivery";

export type { EpkDeps, EpkEnv } from "./epk-delivery";

export const EPK_INQUIRY_PATH = "/api/epk-inquiry";

const MAX_BODY_BYTES = 16 * 1024;

// Fallback limit when the binding is absent: 5 inquiries per IP per 10 minutes,
// per isolate. Weaker than the binding (isolates are not shared), but not zero.
const FALLBACK_LIMIT = 5;
const FALLBACK_WINDOW_MS = 10 * 60 * 1000;
const fallbackHits = new Map<string, number[]>();

/** What the page shows after a successful send. No personal data. */
export type EpkInquirySummary = {
  estimate: Estimate;
  nextSteps: string[];
};

export type EpkInquiryResponse =
  | { ok: true; summary: EpkInquirySummary | null }
  | { ok: false; error: "invalid"; errors: Record<string, string> }
  | { ok: false; error: "rate-limited" | "send-failed" | "unavailable" | "bad-request" };

function json(body: EpkInquiryResponse, status: number, extra?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(extra ?? {}),
    },
  });
}

async function rateLimited(ip: string, env: EpkEnv, now: number): Promise<boolean> {
  if (env.EPK_RATE_LIMITER) {
    try {
      const { success } = await env.EPK_RATE_LIMITER.limit({ key: `epk:${ip}` });
      return !success;
    } catch {
      // A binding error should not take the form down. Fall through.
    }
  }
  const recent = (fallbackHits.get(ip) ?? []).filter((t) => now - t < FALLBACK_WINDOW_MS);
  if (recent.length >= FALLBACK_LIMIT) {
    fallbackHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  fallbackHits.set(ip, recent);
  if (fallbackHits.size > 5000) {
    for (const [key, hits] of fallbackHits) {
      if (hits.every((t) => now - t >= FALLBACK_WINDOW_MS)) fallbackHits.delete(key);
    }
  }
  return false;
}

/** Test hook: forget the fallback limiter's memory. */
export function resetEpkRateLimit(): void {
  fallbackHits.clear();
}

/**
 * `ctx` lets a saved inquiry be delivered after the response goes out, so the
 * performer never waits on a slow sender. Without it (tests), delivery is
 * awaited before the response.
 */
export async function handleEpkInquiry(
  request: Request,
  env: EpkEnv,
  deps: EpkDeps = defaultDeps,
  ctx?: ExecutionContext,
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ ok: false, error: "bad-request" }, 405, { Allow: "POST" });
  }

  const url = new URL(request.url);
  if (request.headers.get("Origin") !== url.origin) {
    return json({ ok: false, error: "bad-request" }, 403);
  }
  if (!(request.headers.get("Content-Type") ?? "").includes("application/json")) {
    return json({ ok: false, error: "bad-request" }, 415);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json({ ok: false, error: "bad-request" }, 413);
  }

  const now = deps.now();
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (await rateLimited(ip, env, now)) {
    return json({ ok: false, error: "rate-limited" }, 429, { "Retry-After": "60" });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "bad-request" }, 400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return json({ ok: false, error: "bad-request" }, 400);
  }

  const honey = (body as Record<string, unknown>)._honey;
  if (typeof honey === "string" && honey.trim() !== "") {
    return json({ ok: true, summary: null }, 200);
  }

  const result = validateInquiry(body, { menu: epkMenu, config: epkConfig });
  if (!result.ok) {
    return json({ ok: false, error: "invalid", errors: result.errors }, 400);
  }
  const inquiry = result.inquiry;

  if (!recipient(env)) {
    console.error("epk-inquiry: EPK_INQUIRY_TO is not set to an email address");
    return json({ ok: false, error: "unavailable" }, 500);
  }

  const rec = newRecord(inquiry, url.origin, now, deps);
  const store = storeFor(env);
  let saved = false;
  if (store) {
    try {
      await store.insert(rec);
      saved = true;
    } catch (err) {
      console.error(`epk-inquiry: ${rec.id} not saved: ${(err as Error).message}`);
    }
  } else {
    console.error("epk-inquiry: EPK_DB is not bound, nothing is saved or retried");
  }

  if (saved && store) {
    // Saved: the inquiry is safe whatever happens next. Deliver and record
    // the outcome; the cron retries anything still owed.
    const delivery = deliver(rec, env, deps)
      .then((after) => store.save(after))
      .catch((err) => {
        console.error(`epk-inquiry: ${rec.id} status not saved: ${(err as Error).message}`);
      });
    if (ctx) ctx.waitUntil(delivery);
    else await delivery;
  } else {
    // Not saved: this send is the only chance, so the performer hears how it went.
    const after = await deliver(rec, env, deps);
    if (after.notify !== "sent") {
      return json({ ok: false, error: "send-failed" }, 502);
    }
  }

  return json(
    {
      ok: true,
      summary: {
        estimate: inquiry.estimate,
        nextSteps: nextSteps(epkCopy, epkConfig, now),
      },
    },
    200,
  );
}
