// How an EPK inquiry reaches us, and how the performer gets their confirmation.
//
// Built so one service going down does not lose an inquiry:
//
//   1. Save first. Every valid inquiry is written to D1 (EPK_DB, table
//      epk_inquiries, migrations/0001_epk_inquiries.sql) before any email goes
//      out, so the database is the record even when every sender is down.
//   2. Direct senders send two emails: the notification to EPK_INQUIRY_TO,
//      replying to the performer, and the confirmation to the performer,
//      replying to us. Both from EPK_FROM. Each email tries, in order:
//        - Cloudflare Email Service (EPK_EMAIL binding, Workers Paid only;
//          not configured), then
//        - Resend (RESEND_API_KEY secret, free tier). Each email carries an
//          idempotency key, so a retry never sends one Resend already sent.
//      A sender that is not configured is skipped.
//   3. formsubmit.co sends whatever is still owed: one post sends the
//      notification, and its autoresponse sends the confirmation if that is
//      still owed. If a direct sender sent the notification but not the
//      confirmation, we get the notification twice. That is the price of the
//      performer hearing back.
//   4. Whatever is still owed is retried by the cron trigger (wrangler.jsonc,
//      worker/index.ts `scheduled`) with backoff, MAX_ATTEMPTS times over about
//      two days, then marked gave-up. A gave-up row is still in D1.
//
// Logs and last_error carry the inquiry id and error codes only, never a name,
// an address, or anything the performer typed.

import { epkConfig, epkCopy } from "../content/epk";
import type { Inquiry } from "../lib/epk/inquiry";
import { confirmationText, notificationFields, notificationText } from "../lib/epk/messages";

export type EpkEnv = {
  /** Where notifications go. wrangler.jsonc `vars`. */
  EPK_INQUIRY_TO?: string;
  /** The address both emails come from, on an onboarded Email Service domain. wrangler.jsonc `vars`. */
  EPK_FROM?: string;
  /** Cloudflare rate limit binding. Optional; epk-inquiry.ts has a fallback. */
  EPK_RATE_LIMITER?: RateLimit;
  /** D1 database holding every inquiry. Without it nothing is saved or retried. */
  EPK_DB?: D1Database;
  /** Cloudflare Email Service binding (Workers Paid). Not configured. */
  EPK_EMAIL?: SendEmail;
  /** Resend API key. A Worker secret (never in wrangler.jsonc), set in the dashboard. */
  RESEND_API_KEY?: string;
};

export type EpkDeps = {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  newId?: () => string;
};

export const defaultDeps: EpkDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  newId: () => crypto.randomUUID(),
};

export type SendStatus = "pending" | "sent" | "gave-up";

export type InquiryRecord = {
  id: string;
  createdAt: number;
  /** The site origin the form was posted from, for formsubmit's Origin check. */
  origin: string;
  inquiry: Inquiry;
  notify: SendStatus;
  confirm: SendStatus;
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
};

// formsubmit can be slow (13 to 15 seconds seen on 2026-12-08). Delivery runs
// after the performer already has their answer, so waiting longer costs
// nothing. A post that times out may still be delivered by formsubmit, and the
// retry then sends a duplicate: better than none.
const RELAY_TIMEOUT_MS = 25_000;
const RESEND_TIMEOUT_MS = 10_000;
export const RESEND_URL = "https://api.resend.com/emails";
const MINUTE = 60 * 1000;

/** Total delivery attempts, the first one included, before a send is marked gave-up. */
export const MAX_ATTEMPTS = 8;
/** Wait after attempt n (1-based) before the next: 5m, 15m, 1h, 3h, 6h, 12h, 24h. */
const BACKOFF_MINUTES = [5, 15, 60, 180, 360, 720, 1440];
/** How long a row is held while one run delivers it, so another run leaves it alone. */
export const LEASE_MS = 10 * MINUTE;
/** Rows one cron run works through. The cron runs every 5 minutes. */
const RETRY_BATCH = 25;

// A recipient goes into formsubmit's URL path, so it must be a bare address.
export const ADDRESS_RE = /^[^\s@/?#<>]+@[^\s@/?#<>]+\.[^\s@/?#<>]+$/;

export function recipient(env: EpkEnv): string | null {
  const to = env.EPK_INQUIRY_TO?.trim() ?? "";
  return ADDRESS_RE.test(to) ? to : null;
}

// ---------------------------------------------------------------- the store

export type EpkStore = {
  insert(rec: InquiryRecord): Promise<void>;
  save(rec: InquiryRecord): Promise<void>;
  /** Rows with something still owed whose retry time has come, oldest first. */
  due(now: number, limit: number): Promise<InquiryRecord[]>;
  /** Hold a row for one run. False when another run got to it first. */
  claim(rec: InquiryRecord, until: number): Promise<boolean>;
};

type Row = {
  id: string;
  created_at: string;
  inquiry: string;
  notify_status: string;
  confirm_status: string;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
};

function status(value: string): SendStatus {
  return value === "sent" || value === "gave-up" ? value : "pending";
}

export function d1Store(db: D1Database): EpkStore {
  return {
    async insert(rec) {
      await db
        .prepare(
          `INSERT INTO epk_inquiries
             (id, created_at, act_name, email, total, inquiry,
              notify_status, confirm_status, attempts, next_attempt_at, last_error)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          rec.id,
          new Date(rec.createdAt).toISOString(),
          rec.inquiry.actName,
          rec.inquiry.email,
          rec.inquiry.estimate.total,
          JSON.stringify({ origin: rec.origin, inquiry: rec.inquiry }),
          rec.notify,
          rec.confirm,
          rec.attempts,
          rec.nextAttemptAt,
          rec.lastError,
        )
        .run();
    },

    async save(rec) {
      await db
        .prepare(
          `UPDATE epk_inquiries
              SET notify_status = ?, confirm_status = ?, attempts = ?,
                  next_attempt_at = ?, last_error = ?
            WHERE id = ?`,
        )
        .bind(rec.notify, rec.confirm, rec.attempts, rec.nextAttemptAt, rec.lastError, rec.id)
        .run();
    },

    async due(now, limit) {
      const { results } = await db
        .prepare(
          `SELECT id, created_at, inquiry, notify_status, confirm_status,
                  attempts, next_attempt_at, last_error
             FROM epk_inquiries
            WHERE (notify_status = 'pending' OR confirm_status = 'pending')
              AND next_attempt_at <= ?
            ORDER BY next_attempt_at
            LIMIT ?`,
        )
        .bind(now, limit)
        .all<Row>();
      const out: InquiryRecord[] = [];
      for (const row of results) {
        try {
          const stored = JSON.parse(row.inquiry) as { origin?: unknown; inquiry: Inquiry };
          out.push({
            id: row.id,
            createdAt: Date.parse(row.created_at),
            origin: typeof stored.origin === "string" ? stored.origin : "",
            inquiry: stored.inquiry,
            notify: status(row.notify_status),
            confirm: status(row.confirm_status),
            attempts: Number(row.attempts),
            nextAttemptAt: Number(row.next_attempt_at),
            lastError: row.last_error,
          });
        } catch {
          console.error(`epk-delivery: row ${row.id} is unreadable, skipped`);
        }
      }
      return out;
    },

    async claim(rec, until) {
      const res = await db
        .prepare(
          `UPDATE epk_inquiries SET next_attempt_at = ?
            WHERE id = ? AND next_attempt_at = ?`,
        )
        .bind(until, rec.id, rec.nextAttemptAt)
        .run();
      if (res.meta.changes !== 1) return false;
      rec.nextAttemptAt = until;
      return true;
    },
  };
}

export function storeFor(env: EpkEnv): EpkStore | null {
  return env.EPK_DB ? d1Store(env.EPK_DB) : null;
}

/** A new record, held for the request that is about to deliver it. */
export function newRecord(
  inquiry: Inquiry,
  origin: string,
  now: number,
  deps: EpkDeps,
): InquiryRecord {
  return {
    id: (deps.newId ?? defaultDeps.newId!)(),
    createdAt: now,
    origin,
    inquiry,
    notify: "pending",
    confirm: "pending",
    attempts: 0,
    nextAttemptAt: now + LEASE_MS,
    lastError: null,
  };
}

// ---------------------------------------------------------------- the senders

type Sent = { ok: true } | { ok: false; code: string };

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code) return code;
  return (err as Error | null)?.name || "Error";
}

type Message = { to: string; replyTo: string; subject: string; text: string };

/** EPK_FROM, when it is a bare address. Direct senders need it. */
function sender(env: EpkEnv): string | null {
  const from = env.EPK_FROM?.trim() ?? "";
  return ADDRESS_RE.test(from) ? from : null;
}

async function sendCloudflare(env: EpkEnv, message: Message): Promise<Sent> {
  if (!env.EPK_EMAIL) return { ok: false, code: "no-binding" };
  const from = sender(env);
  if (!from) return { ok: false, code: "no-sender" };
  try {
    await env.EPK_EMAIL.send({
      from: { email: from, name: epkCopy.email.signature },
      to: message.to,
      replyTo: message.replyTo,
      subject: message.subject,
      text: message.text,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, code: errorCode(err) };
  }
}

async function sendResend(
  env: EpkEnv,
  message: Message,
  idempotencyKey: string,
  deps: EpkDeps,
): Promise<Sent> {
  const key = env.RESEND_API_KEY?.trim() ?? "";
  if (!key) return { ok: false, code: "resend-no-key" };
  const from = sender(env);
  if (!from) return { ok: false, code: "no-sender" };
  try {
    const res = await deps.fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        // Resend sends nothing twice for one key (24 hours), so a retry after
        // a timeout that was in fact delivered does not duplicate the email.
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from: `${epkCopy.email.signature} <${from}>`,
        to: [message.to],
        reply_to: message.replyTo,
        subject: message.subject,
        text: message.text,
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    if (res.ok) return { ok: true };
    // Resend's error `name` is a fixed code (validation_error and the like),
    // never message content, so it is safe to log.
    const reply = (await res.json().catch(() => null)) as { name?: unknown } | null;
    const name = typeof reply?.name === "string" ? `:${reply.name.slice(0, 60)}` : "";
    return { ok: false, code: `resend-${res.status}${name}` };
  } catch (err) {
    return { ok: false, code: `resend-${errorCode(err)}` };
  }
}

async function sendFormsubmit(
  rec: InquiryRecord,
  to: string,
  withConfirmation: boolean,
  deps: EpkDeps,
): Promise<Sent> {
  const { inquiry } = rec;
  const payload: Record<string, string> = {
    _subject: `${epkCopy.email.notificationSubject}: ${inquiry.actName}`,
    _template: "table",
    _captcha: "false",
    source: "/epk",
    ...notificationFields(inquiry, epkCopy, epkConfig),
  };
  if (withConfirmation) {
    payload._autoresponse = confirmationText(inquiry, epkCopy, epkConfig, rec.createdAt);
  }
  try {
    const res = await deps.fetch(`https://formsubmit.co/ajax/${to}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        // formsubmit ties a form to the page it is posted from, so the relay
        // says it comes from the EPK page, as a browser post would.
        Origin: rec.origin,
        Referer: `${rec.origin}/epk`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
    });
    const reply = (await res.json().catch(() => null)) as { success?: unknown } | null;
    if (!res.ok || String(reply?.success) !== "true") {
      return { ok: false, code: `formsubmit-${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, code: `formsubmit-${errorCode(err)}` };
  }
}

// ---------------------------------------------------------------- delivery

/**
 * One delivery attempt: Cloudflare for whatever is owed, then formsubmit for
 * whatever is still owed. Returns the record with statuses, attempt count and
 * next retry time updated. Never throws.
 */
export async function deliver(
  rec: InquiryRecord,
  env: EpkEnv,
  deps: EpkDeps,
): Promise<InquiryRecord> {
  const next: InquiryRecord = { ...rec };
  const to = recipient(env);
  const errors: string[] = [];
  const { inquiry } = rec;

  if (!to) {
    errors.push("no-recipient");
  } else {
    // Direct senders, in order. One that is not configured is skipped.
    const direct: ((m: Message, key: string) => Promise<Sent>)[] = [];
    if (env.EPK_EMAIL) direct.push((m) => sendCloudflare(env, m));
    if (env.RESEND_API_KEY?.trim()) direct.push((m, key) => sendResend(env, m, key, deps));

    const sendDirect = async (kind: "notify" | "confirm", m: Message): Promise<boolean> => {
      for (const send of direct) {
        const r = await send(m, `epk-${rec.id}-${kind}`);
        if (r.ok) return true;
        errors.push(`${kind}:${r.code}`);
      }
      return false;
    };

    if (next.notify === "pending" && direct.length > 0) {
      const sent = await sendDirect("notify", {
        to,
        replyTo: inquiry.email,
        subject: `${epkCopy.email.notificationSubject}: ${inquiry.actName}`,
        text: notificationText(inquiry, epkCopy, epkConfig),
      });
      if (sent) next.notify = "sent";
    }
    if (next.confirm === "pending" && direct.length > 0) {
      const sent = await sendDirect("confirm", {
        to: inquiry.email,
        replyTo: to,
        subject: epkCopy.email.confirmationSubject,
        text: confirmationText(inquiry, epkCopy, epkConfig, rec.createdAt),
      });
      if (sent) next.confirm = "sent";
    }
    if (next.notify === "pending" || next.confirm === "pending") {
      const r = await sendFormsubmit(next, to, next.confirm === "pending", deps);
      if (r.ok) {
        next.notify = "sent";
        next.confirm = "sent";
      } else {
        errors.push(r.code);
      }
    }
  }

  next.attempts = rec.attempts + 1;
  const owed = next.notify === "pending" || next.confirm === "pending";
  if (!owed) {
    next.lastError = null;
    next.nextAttemptAt = 0;
  } else {
    next.lastError = errors.join(" ").slice(0, 500);
    if (next.attempts >= MAX_ATTEMPTS) {
      if (next.notify === "pending") next.notify = "gave-up";
      if (next.confirm === "pending") next.confirm = "gave-up";
      next.nextAttemptAt = 0;
      console.error(`epk-delivery: ${rec.id} gave up after ${next.attempts} attempts: ${next.lastError}`);
    } else {
      const wait = BACKOFF_MINUTES[Math.min(next.attempts, BACKOFF_MINUTES.length) - 1] ?? 60;
      next.nextAttemptAt = deps.now() + wait * MINUTE;
      console.error(`epk-delivery: ${rec.id} attempt ${next.attempts} incomplete: ${next.lastError}`);
    }
  }
  return next;
}

/** The cron trigger's work: retry every inquiry with something still owed. */
export async function retryDueInquiries(
  env: EpkEnv,
  deps: EpkDeps = defaultDeps,
): Promise<{ tried: number; done: number }> {
  const store = storeFor(env);
  if (!store) return { tried: 0, done: 0 };
  const now = deps.now();
  const rows = await store.due(now, RETRY_BATCH);
  let tried = 0;
  let done = 0;
  for (const row of rows) {
    if (!(await store.claim(row, now + LEASE_MS))) continue;
    tried += 1;
    const after = await deliver(row, env, deps);
    await store.save(after);
    if (after.notify === "sent" && after.confirm === "sent") done += 1;
  }
  if (tried > 0) console.log(`epk-delivery: retried ${tried}, completed ${done}`);
  return { tried, done };
}
