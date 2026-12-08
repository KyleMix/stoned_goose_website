// POST /api/epk-inquiry: the EPK inquiry form's server side.
//
// The one piece of server logic on the site. It renders no HTML: it checks a
// JSON body, prices it, and relays two emails through formsubmit.co, the same
// service every other form on the site already uses.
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
//   5. One formsubmit.co post: the notification goes to EPK_INQUIRY_TO, and
//      formsubmit's autoresponse sends the performer their confirmation with
//      the itemized kit and the server's estimate.
//
// There is no database. The notification email is the record, as it is for
// every other form on the site.

import { epkConfig, epkCopy, epkMenu } from "../content/epk";
import { validateInquiry } from "../lib/epk/inquiry";
import { confirmationText, nextSteps, notificationFields } from "../lib/epk/messages";
import type { Estimate } from "../lib/epk/pricing";

export const EPK_INQUIRY_PATH = "/api/epk-inquiry";

const MAX_BODY_BYTES = 16 * 1024;
const RELAY_TIMEOUT_MS = 10_000;

// Fallback limit when the binding is absent: 5 inquiries per IP per 10 minutes,
// per isolate. Weaker than the binding (isolates are not shared), but not zero.
const FALLBACK_LIMIT = 5;
const FALLBACK_WINDOW_MS = 10 * 60 * 1000;
const fallbackHits = new Map<string, number[]>();

// A recipient goes into formsubmit's URL path, so it must be a bare address.
const RECIPIENT_RE = /^[^\s@/?#]+@[^\s@/?#]+\.[^\s@/?#]+$/;

export type EpkEnv = {
  /** Where notifications go. Set in wrangler.jsonc `vars`. */
  EPK_INQUIRY_TO?: string;
  /** Cloudflare rate limit binding. Optional; see the fallback above. */
  EPK_RATE_LIMITER?: RateLimit;
};

export type EpkDeps = {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  now: () => number;
};

const defaultDeps: EpkDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
};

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

export async function handleEpkInquiry(
  request: Request,
  env: EpkEnv,
  deps: EpkDeps = defaultDeps,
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

  const to = env.EPK_INQUIRY_TO?.trim() ?? "";
  if (!RECIPIENT_RE.test(to)) {
    console.error("epk-inquiry: EPK_INQUIRY_TO is not set to an email address");
    return json({ ok: false, error: "unavailable" }, 500);
  }

  const payload: Record<string, string> = {
    _subject: `${epkCopy.email.notificationSubject}: ${inquiry.actName}`,
    _template: "table",
    _captcha: "false",
    _autoresponse: confirmationText(inquiry, epkCopy, epkConfig, now),
    source: "/epk",
    ...notificationFields(inquiry, epkCopy, epkConfig),
  };

  try {
    const res = await deps.fetch(`https://formsubmit.co/ajax/${to}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        // formsubmit ties a form to the page it is posted from, so the relay
        // says it comes from the EPK page, as a browser post would.
        Origin: url.origin,
        Referer: `${url.origin}/epk`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
    });
    const reply = (await res.json().catch(() => null)) as
      | { success?: unknown; message?: unknown }
      | null;
    if (!res.ok || String(reply?.success) !== "true") {
      // Status and formsubmit's message only. Never the inquiry itself.
      console.error(
        `epk-inquiry: formsubmit refused (${res.status}): ${String(reply?.message ?? "")}`,
      );
      return json({ ok: false, error: "send-failed" }, 502);
    }
  } catch (err) {
    console.error(`epk-inquiry: formsubmit unreachable: ${(err as Error).name}`);
    return json({ ok: false, error: "send-failed" }, 502);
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
