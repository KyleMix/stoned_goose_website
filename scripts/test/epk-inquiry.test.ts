// Pins the EPK inquiry's server side: validateInquiry (lib/epk/inquiry.ts) and
// the Worker route that runs it (worker/epk-inquiry.ts), with formsubmit.co
// replaced by a stub so nothing leaves the machine.
//
// What must hold:
//   - Every required field is checked on the server; phone only for a call.
//   - Unknown items, out-of-range quantities, two photo sessions or two Filmed
//     Sets are rejected.
//   - The total is recomputed from the menu. A total in the body is ignored.
//   - Cross-origin, oversized, non-JSON and rate-limited requests never reach
//     formsubmit. A honeypot hit reports success and sends nothing.
//   - The relay carries every field, the itemized kit and the server estimate,
//     and the performer's confirmation drops the start-date line once the date
//     has passed.
//   - Delivery: every inquiry is saved to D1 first (a real SQLite copy of
//     migrations/0001_epk_inquiries.sql here). Cloudflare Email Service sends
//     both emails; formsubmit takes over whatever it could not send. A saved
//     inquiry is a success even when every sender is down, and the cron retry
//     finishes it later. Unsaved and undelivered is the only 502.
//
// Needs Node 22 or later (node:sqlite). CI runs on 22.
//
// Run: npm test

import { readFileSync } from "node:fs";
import { epkConfig, epkMenu } from "../../content/epk";
import { validateInquiry } from "../../lib/epk/inquiry";
import {
  handleEpkInquiry,
  resetEpkRateLimit,
  type EpkDeps,
  type EpkEnv,
} from "../../worker/epk-inquiry";
import { d1Store, MAX_ATTEMPTS, retryDueInquiries } from "../../worker/epk-delivery";

let passed = 0;
const failures: string[] = [];

function eq(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    expected: ${e}\n    actual:   ${a}`);
}

const ctx = { menu: epkMenu, config: epkConfig };

const VALID = {
  name: "Pat Example",
  actName: "Pat Example Comedy",
  email: "pat@example.com",
  phone: "",
  cityState: "Olympia, WA",
  performerType: "comedian",
  hasPhotos: "no",
  hasVideo: "yes",
  link: "",
  notes: "",
  followUp: "email",
  callWindows: [] as string[],
  consent: true,
  selection: { "base-kit": 1, "headshot-mini": 1 } as Record<string, unknown>,
};

function errorsFor(over: Record<string, unknown>): Record<string, string> {
  const result = validateInquiry({ ...VALID, ...over }, ctx);
  return result.ok ? {} : (result.errors as Record<string, string>);
}

// ---------------------------------------------------------------- validateInquiry

{
  const ok = validateInquiry(VALID, ctx);
  eq(ok.ok, true, "a complete email inquiry passes");
  if (ok.ok) {
    eq(ok.inquiry.estimate.total, 175, "priced from the menu: $100 + $75");
    eq([ok.inquiry.hasPhotos, ok.inquiry.hasVideo], [false, true], "yes and no become booleans");
  }

  const tampered = validateInquiry({ ...VALID, total: 1, estimate: { total: 1 } }, ctx);
  eq(tampered.ok && tampered.inquiry.estimate.total, 175, "a total sent by the browser is ignored");

  const required = errorsFor({ name: "", actName: " ", email: "nope", cityState: "", performerType: "", hasPhotos: "", hasVideo: "maybe", followUp: "", consent: false });
  eq(
    Object.keys(required).sort(),
    ["actName", "cityState", "consent", "email", "followUp", "hasPhotos", "hasVideo", "name", "performerType"].sort(),
    "every required field is checked",
  );

  eq(errorsFor({ performerType: "juggler" }).performerType, "Pick what you do", "performer type must be on the list");
  eq(errorsFor({ consent: "yes please" }).consent, "Tick this to send the inquiry", "consent must be a real tick");
  eq(errorsFor({ consent: "on" }), {}, "a form-encoded tick counts");
  eq(errorsFor({ name: "x".repeat(101) }).name, "Shorter, please", "over-long name rejected");
  eq(errorsFor({ notes: "x".repeat(2001) }).notes, "Keep it under 2000 characters", "over-long notes rejected");

  // Phone: optional for email, required for a call, real when given.
  eq(errorsFor({ phone: "" }), {}, "no phone is fine for email");
  eq(errorsFor({ phone: "12345" }).phone, "Use a real phone number", "a short phone number is rejected even for email");
  eq(errorsFor({ followUp: "call", callWindows: ["weekday-evenings"] }).phone, "We need a number to call", "a call needs a phone");
  eq(errorsFor({ followUp: "call", phone: "(360) 555-0100", callWindows: ["weekday-evenings"] }), {}, "a call with a phone and a window passes");
  eq(errorsFor({ followUp: "call", phone: "(360) 555-0100", callWindows: [] }).callWindows, "Pick at least one time to call", "a call needs a window");
  eq(errorsFor({ followUp: "call", phone: "(360) 555-0100", callWindows: ["3am"] }).callWindows, "Pick from the times listed", "windows must come from config");
  eq(errorsFor({ followUp: "fax" }).followUp, "Pick email or a call", "follow-up must be email or call");

  const call = validateInquiry({ ...VALID, followUp: "call", phone: "360 555 0100", callWindows: ["sunday-daytime", "weekday-evenings", "sunday-daytime"] }, ctx);
  eq(call.ok && call.inquiry.callWindows, ["weekday-evenings", "sunday-daytime"], "windows kept in config order, deduped");
  const emailWithWindows = validateInquiry({ ...VALID, callWindows: ["weekday-evenings"] }, ctx);
  eq(emailWithWindows.ok && emailWithWindows.inquiry.callWindows, [], "windows dropped when they chose email");

  // Link: optional, normalized, web only.
  const link = validateInquiry({ ...VALID, link: "patexample.com/epk" }, ctx);
  eq(link.ok && link.inquiry.link, "https://patexample.com/epk", "a bare domain gets https://");
  eq(errorsFor({ link: "javascript:alert(1)" }).link, "Paste a full web link", "script links rejected");
  eq(errorsFor({ link: "not a link" }).link, "Paste a full web link", "junk rejected");

  // Selection errors land on one field.
  eq(errorsFor({ selection: { "base-kit": 1, "mystery-box": 1 } }).selection, "Unknown item: mystery-box.", "unknown item id rejected");
  eq(errorsFor({ selection: { clips: 50 } }).selection, "Vertical captioned clip must be from 0 to 10.", "out-of-range quantity rejected");
  eq(errorsFor({ selection: { "headshot-mini": 1, "headshot-extended": 1 } }).selection, "Pick one photo session at most.", "two photo sessions rejected");
  eq(errorsFor({ selection: { "filmed-set-1cam": 1, "filmed-set-2cam": 1 } }).selection, "Pick one Filmed Set at most.", "two Filmed Sets rejected");
  eq(errorsFor({ selection: undefined }).selection, "The kit selection is missing.", "missing selection rejected");

  eq(validateInquiry("not an object", ctx).ok, false, "a non-object body fails cleanly");
  const stripped = validateInquiry({ ...VALID, notes: "line one\nline\u0007 two" }, ctx);
  eq(stripped.ok && stripped.inquiry.notes, "line one\nline two", "control characters stripped, newlines kept");
}

// ---------------------------------------------------------------- the Worker route

type Sent = { url: string; init: RequestInit };

function stub(reply: { status?: number; body?: unknown } = {}) {
  const sent: Sent[] = [];
  const deps: EpkDeps = {
    now: () => Date.parse("2026-12-08T20:00:00Z"),
    fetch: async (url, init) => {
      sent.push({ url, init });
      return new Response(JSON.stringify(reply.body ?? { success: "true" }), {
        status: reply.status ?? 200,
      });
    },
  };
  return { sent, deps };
}

const ENV: EpkEnv = { EPK_INQUIRY_TO: "inbox@example.com" };
const ORIGIN = "https://www.stonedgooseproductions.com";
let ipCounter = 0;

function post(body: unknown, headers: Record<string, string> = {}): Request {
  ipCounter += 1;
  return new Request(`${ORIGIN}/api/epk-inquiry`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      "CF-Connecting-IP": `203.0.113.${ipCounter}`,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function run() {
  resetEpkRateLimit();

  // Happy path.
  {
    const { sent, deps } = stub();
    const res = await handleEpkInquiry(post({ ...VALID, total: 1 }), ENV, deps);
    const body = (await res.json()) as { ok: boolean; summary: { estimate: { total: number }; nextSteps: string[] } };
    eq(res.status, 200, "valid inquiry is accepted");
    eq(body.summary.estimate.total, 175, "the reply carries the server's total, not the browser's");
    eq(sent.length, 1, "one relay to formsubmit");
    eq(sent[0]?.url, "https://formsubmit.co/ajax/inbox@example.com", "relay goes to the configured recipient");

    const payload = JSON.parse(String(sent[0]?.init.body)) as Record<string, string>;
    eq(payload.email, "pat@example.com", "performer email is formsubmit's reply-to and autoresponse address");
    eq(payload["Stage or act name"], "Pat Example Comedy", "notification carries the form fields");
    eq(payload["Estimated total, before sales tax"], "$175", "notification carries the server estimate");
    eq(payload["Your kit"].includes("- Headshot Mini: $75"), true, "notification itemizes the kit");
    eq(payload._autoresponse.includes("- Base Kit: $100"), true, "confirmation itemizes the kit");
    eq(payload._autoresponse.includes("Estimated total, before sales tax: $175"), true, "confirmation carries the estimate");
    eq(payload._autoresponse.includes("Email me."), true, "confirmation states the follow-up choice");
    eq(payload._autoresponse.includes("We follow up within 2 business days."), true, "confirmation uses the configured response time");
    eq(payload._autoresponse.includes("Work begins January 1, 2027."), true, "start date shown before it passes");
    eq(body.summary.nextSteps.includes("Work begins January 1, 2027."), true, "page summary shows the start date before it passes");
    eq(payload.total, undefined, "the browser's total is not relayed");
  }

  // Start date passed.
  {
    const { sent, deps } = stub();
    deps.now = () => Date.parse("2027-01-01T08:30:00Z"); // 00:30 Pacific, Jan 1
    await handleEpkInquiry(post(VALID), ENV, deps);
    const payload = JSON.parse(String(sent[0]?.init.body)) as Record<string, string>;
    eq(payload._autoresponse.includes("Work begins"), false, "start date line hidden from January 1 Pacific");
  }
  {
    const { sent, deps } = stub();
    deps.now = () => Date.parse("2027-01-01T07:30:00Z"); // 23:30 Pacific, Dec 31
    await handleEpkInquiry(post(VALID), ENV, deps);
    const payload = JSON.parse(String(sent[0]?.init.body)) as Record<string, string>;
    eq(payload._autoresponse.includes("Work begins"), true, "still shown late on December 31 Pacific");
  }

  // Validation failures never reach formsubmit.
  {
    const { sent, deps } = stub();
    const res = await handleEpkInquiry(
      post({ ...VALID, followUp: "call", selection: { "filmed-set-1cam": 1, "filmed-set-2cam": 1, bogus: 1 } }),
      ENV,
      deps,
    );
    const body = (await res.json()) as { error: string; errors: Record<string, string> };
    eq(res.status, 400, "invalid inquiry is a 400");
    eq(body.error, "invalid", "with error kind invalid");
    eq(body.errors.phone, "We need a number to call", "field errors come back by name");
    eq(body.errors.selection, "Unknown item: bogus. Pick one Filmed Set at most.", "selection errors come back together");
    eq(sent.length, 0, "nothing relayed");
  }

  // Request shape guards.
  {
    const { sent, deps } = stub();
    const cross = await handleEpkInquiry(post(VALID, { Origin: "https://evil.example" }), ENV, deps);
    eq(cross.status, 403, "cross-origin post refused");
    const noOrigin = new Request(`${ORIGIN}/api/epk-inquiry`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    eq((await handleEpkInquiry(noOrigin, ENV, deps)).status, 403, "post with no Origin refused");
    eq((await handleEpkInquiry(post("name=x", { "Content-Type": "application/x-www-form-urlencoded" }), ENV, deps)).status, 415, "non-JSON refused");
    eq((await handleEpkInquiry(post("{not json"), ENV, deps)).status, 400, "malformed JSON refused");
    eq((await handleEpkInquiry(post("[1,2]"), ENV, deps)).status, 400, "JSON array refused");
    eq((await handleEpkInquiry(post({ ...VALID, notes: "x".repeat(20_000) }), ENV, deps)).status, 413, "oversized body refused");
    const get = new Request(`${ORIGIN}/api/epk-inquiry`, { method: "GET" });
    eq((await handleEpkInquiry(get, ENV, deps)).status, 405, "GET refused");
    eq(sent.length, 0, "none of those relayed");
  }

  // Honeypot.
  {
    const { sent, deps } = stub();
    const res = await handleEpkInquiry(post({ ...VALID, _honey: "http://spam.example" }), ENV, deps);
    eq([res.status, ((await res.json()) as { ok: boolean }).ok], [200, true], "honeypot hit looks like success");
    eq(sent.length, 0, "and sends nothing");
  }

  // Rate limiting: binding first, per-isolate fallback without it.
  {
    const { sent, deps } = stub();
    const denied: EpkEnv = { ...ENV, EPK_RATE_LIMITER: { limit: async () => ({ success: false }) } };
    const res = await handleEpkInquiry(post(VALID), denied, deps);
    eq(res.status, 429, "binding says no: 429");
    eq(sent.length, 0, "rate-limited request not relayed");

    resetEpkRateLimit();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const req = post(VALID, { "CF-Connecting-IP": "198.51.100.7" });
      statuses.push((await handleEpkInquiry(req, ENV, deps)).status);
    }
    eq(statuses, [200, 200, 200, 200, 200, 429], "fallback allows 5 per IP, then 429");
  }

  // Configuration and relay failures.
  {
    const { sent, deps } = stub();
    const res = await handleEpkInquiry(post(VALID), {}, deps);
    eq(res.status, 500, "no recipient configured: 500");
    const bad = await handleEpkInquiry(post(VALID), { EPK_INQUIRY_TO: "inbox@example.com/../x" }, deps);
    eq(bad.status, 500, "a recipient that is not a bare address is refused");
    eq(sent.length, 0, "and nothing is relayed");

    const refused = stub({ body: { success: "false", message: "needs activation" } });
    eq((await handleEpkInquiry(post(VALID), ENV, refused.deps)).status, 502, "formsubmit says no: 502");
    const down = stub({ status: 500, body: {} });
    eq((await handleEpkInquiry(post(VALID), ENV, down.deps)).status, 502, "formsubmit down: 502");
    const throws: EpkDeps = { now: () => 0, fetch: async () => { throw new Error("offline"); } };
    eq((await handleEpkInquiry(post(VALID), ENV, throws)).status, 502, "formsubmit unreachable: 502");
  }
}

// ---------------------------------------------------------------- delivery

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...args: unknown[]): { changes: number | bigint };
    all(...args: unknown[]): Record<string, unknown>[];
  };
};

/** A D1 binding over an in-memory SQLite database with the real migration. */
async function fakeD1(opts: { failInsert?: boolean } = {}) {
  // node:sqlite prints an experimental warning on load. Not ours to fix.
  const listeners = process.listeners("warning");
  process.removeAllListeners("warning");
  const sqlite = (await import("node:sqlite").catch(() => null)) as unknown as {
    DatabaseSync: new (path: string) => SqliteDb;
  } | null;
  if (!sqlite) {
    throw new Error(`the delivery tests need node:sqlite (Node 22 or later); this is Node ${process.versions.node}`);
  }
  const { DatabaseSync } = sqlite;
  for (const l of listeners) process.on("warning", l);
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync("migrations/0001_epk_inquiries.sql", "utf8"));
  const db: D1Database = {
    prepare(query) {
      let args: unknown[] = [];
      const stmt: D1PreparedStatement = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async run() {
          if (opts.failInsert && query.trim().startsWith("INSERT")) throw new Error("D1_ERROR: down");
          const r = raw.prepare(query).run(...args);
          return { results: [], success: true, meta: { changes: Number(r.changes) } };
        },
        async all<T>() {
          return { results: raw.prepare(query).all(...args) as T[], success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
  const rows = () => raw.prepare("SELECT * FROM epk_inquiries ORDER BY created_at").all();
  return { db, rows };
}

type Mail = Parameters<SendEmail["send"]>[0];

/** A send_email binding. `fail` returns an error code to throw for a message, or null to send it. */
function fakeEmail(fail: (m: Mail) => string | null = () => null) {
  const sent: Mail[] = [];
  const binding: SendEmail & { fail: typeof fail } = {
    fail,
    async send(m) {
      const code = binding.fail(m);
      if (code) throw Object.assign(new Error("send failed"), { code });
      sent.push(m);
      return { messageId: `m${sent.length}` };
    },
  };
  return { sent, binding };
}

const T0 = Date.parse("2026-12-08T20:00:00Z");
const MIN = 60 * 1000;

function clockDeps(reply: { status?: number; body?: unknown } = {}) {
  let t = T0;
  let n = 0;
  const { sent, deps } = stub(reply);
  deps.now = () => t;
  deps.newId = () => `inq-${(n += 1)}`;
  return { sent, deps, at: (ms: number) => (t = ms) };
}

async function runDelivery() {
  const FULL = (db: D1Database, email: SendEmail): EpkEnv => ({
    ...ENV,
    EPK_FROM: "epk@example.com",
    EPK_DB: db,
    EPK_EMAIL: email,
  });

  // Cloudflare sends both, nothing reaches formsubmit, the row is done.
  {
    resetEpkRateLimit();
    const { db, rows } = await fakeD1();
    const mail = fakeEmail();
    const { sent, deps } = clockDeps();
    const res = await handleEpkInquiry(post(VALID), FULL(db, mail.binding), deps);
    eq(res.status, 200, "cloudflare path: accepted");
    eq(sent.length, 0, "cloudflare path: formsubmit not used");
    eq(mail.sent.length, 2, "cloudflare path: two emails");
    const [note, conf] = mail.sent;
    eq([note?.to, note?.replyTo], ["inbox@example.com", "pat@example.com"], "notification goes to us and replies to the performer");
    eq(note?.from, { email: "epk@example.com", name: "Stoned Goose Productions" }, "sent from EPK_FROM with the signature as the name");
    eq(note?.subject, "EPK inquiry: Pat Example Comedy", "notification subject names the act");
    eq(note?.text?.includes("Email: pat@example.com"), true, "notification text labels the email field");
    eq(note?.text?.includes("Your kit:\n- Base Kit: $100"), true, "notification text itemizes the kit under its label");
    eq(note?.text?.includes("Estimated total, before sales tax: $175"), true, "notification text carries the server estimate");
    eq([conf?.to, conf?.replyTo, conf?.subject], ["pat@example.com", "inbox@example.com", "We got your EPK inquiry"], "confirmation goes to the performer and replies to us");
    eq(conf?.text?.includes("Work begins January 1, 2027."), true, "confirmation carries the start date");
    const [row] = rows();
    eq(
      [row?.id, row?.act_name, row?.email, row?.total, row?.notify_status, row?.confirm_status, row?.attempts, row?.last_error],
      ["inq-1", "Pat Example Comedy", "pat@example.com", 175, "sent", "sent", 1, null],
      "the inquiry is saved and marked sent",
    );
    eq(row?.created_at, "2026-12-08T20:00:00.000Z", "saved with its time");
  }

  // Cloudflare down: formsubmit sends the notification and the confirmation.
  {
    resetEpkRateLimit();
    const { db, rows } = await fakeD1();
    const mail = fakeEmail(() => "E_SENDER_DOMAIN_NOT_AVAILABLE");
    const { sent, deps } = clockDeps();
    const res = await handleEpkInquiry(post(VALID), FULL(db, mail.binding), deps);
    eq(res.status, 200, "cloudflare down, formsubmit up: accepted");
    eq(sent.length, 1, "one formsubmit post");
    const payload = JSON.parse(String(sent[0]?.init.body)) as Record<string, string>;
    eq(typeof payload._autoresponse, "string", "formsubmit sends the confirmation too");
    eq([rows()[0]?.notify_status, rows()[0]?.confirm_status, rows()[0]?.last_error], ["sent", "sent", null], "row marked sent");
  }

  // Cloudflare sends ours but not the performer's: formsubmit sends both.
  {
    resetEpkRateLimit();
    const { db, rows } = await fakeD1();
    const mail = fakeEmail((m) => (m.to === "pat@example.com" ? "E_RECIPIENT_NOT_ALLOWED" : null));
    const { sent, deps } = clockDeps();
    await handleEpkInquiry(post(VALID), FULL(db, mail.binding), deps);
    eq(mail.sent.length, 1, "cloudflare sent the notification only");
    const payload = JSON.parse(String(sent[0]?.init.body)) as Record<string, string>;
    eq(payload._autoresponse?.includes("- Base Kit: $100"), true, "formsubmit's autoresponse carries the confirmation");
    eq(rows()[0]?.confirm_status, "sent", "confirmation marked sent");
  }

  // Cloudflare sends the confirmation but not ours: formsubmit, no autoresponse.
  {
    resetEpkRateLimit();
    const { db } = await fakeD1();
    const mail = fakeEmail((m) => (m.to === "inbox@example.com" ? "E_RATE_LIMIT_EXCEEDED" : null));
    const { sent, deps } = clockDeps();
    await handleEpkInquiry(post(VALID), FULL(db, mail.binding), deps);
    const payload = JSON.parse(String(sent[0]?.init.body)) as Record<string, string>;
    eq(payload._autoresponse, undefined, "no second confirmation through formsubmit");
  }

  // No sender configured: Cloudflare is skipped, formsubmit does it all.
  {
    resetEpkRateLimit();
    const { db } = await fakeD1();
    const mail = fakeEmail();
    const { sent, deps } = clockDeps();
    const env = { ...FULL(db, mail.binding), EPK_FROM: "" };
    eq((await handleEpkInquiry(post(VALID), env, deps)).status, 200, "no EPK_FROM: still accepted");
    eq([mail.sent.length, sent.length], [0, 1], "no EPK_FROM: formsubmit only");
  }

  // Everything down, but saved: success, retried by the cron, finished later.
  {
    resetEpkRateLimit();
    const { db, rows } = await fakeD1();
    const mail = fakeEmail(() => "E_INTERNAL_SERVER_ERROR");
    const down = clockDeps({ status: 521, body: {} });
    const env = FULL(db, mail.binding);
    const res = await handleEpkInquiry(post(VALID), env, down.deps);
    const body = (await res.json()) as { ok: boolean; summary: { estimate: { total: number } } };
    eq([res.status, body.ok, body.summary.estimate.total], [200, true, 175], "all senders down but saved: the performer is told it went through");
    let row = rows()[0];
    eq([row?.notify_status, row?.confirm_status, row?.attempts], ["pending", "pending", 1], "row left pending after one attempt");
    eq(row?.next_attempt_at, T0 + 5 * MIN, "first retry in 5 minutes");
    eq(
      row?.last_error,
      "notify:E_INTERNAL_SERVER_ERROR confirm:E_INTERNAL_SERVER_ERROR formsubmit-521",
      "last_error records codes",
    );
    eq(String(row?.last_error).includes("pat@"), false, "and no personal data");

    down.at(T0 + 4 * MIN);
    eq(await retryDueInquiries(env, down.deps), { tried: 0, done: 0 }, "not retried before its time");

    // Cloudflare recovers. The confirmation is built from when they sent it.
    mail.binding.fail = () => null;
    down.at(Date.parse("2027-01-02T20:00:00Z"));
    eq(await retryDueInquiries(env, down.deps), { tried: 1, done: 1 }, "the cron retry finishes it");
    eq(mail.sent.length, 2, "both emails go out on the retry");
    eq(mail.sent[1]?.text?.includes("Work begins January 1, 2027."), true, "the retried confirmation keeps the start date as of the inquiry");
    row = rows()[0];
    eq([row?.notify_status, row?.confirm_status, row?.attempts, row?.last_error], ["sent", "sent", 2, null], "row marked sent after the retry");
    eq(await retryDueInquiries(env, down.deps), { tried: 0, done: 0 }, "a finished row is not retried again");
  }

  // A row that never gets out is given up on, and stays in the database.
  {
    resetEpkRateLimit();
    const { db, rows } = await fakeD1();
    const mail = fakeEmail(() => "E_INTERNAL_SERVER_ERROR");
    const down = clockDeps({ status: 521, body: {} });
    const env = FULL(db, mail.binding);
    await handleEpkInquiry(post(VALID), env, down.deps);
    let t = T0;
    for (let i = 1; i < MAX_ATTEMPTS; i += 1) {
      t += 2 * 24 * 60 * MIN;
      down.at(t);
      await retryDueInquiries(env, down.deps);
    }
    const row = rows()[0];
    eq([row?.notify_status, row?.confirm_status, row?.attempts], ["gave-up", "gave-up", MAX_ATTEMPTS], `gives up after ${MAX_ATTEMPTS} attempts`);
    down.at(t + 365 * 24 * 60 * MIN);
    eq(await retryDueInquiries(env, down.deps), { tried: 0, done: 0 }, "a gave-up row is left alone");
  }

  // Two runs cannot both take the same row.
  {
    const { db } = await fakeD1();
    const store = d1Store(db);
    resetEpkRateLimit();
    const mail = fakeEmail(() => "E_INTERNAL_SERVER_ERROR");
    const down = clockDeps({ status: 521, body: {} });
    await handleEpkInquiry(post(VALID), FULL(db, mail.binding), down.deps);
    const [a] = await store.due(T0 + 10 * MIN, 5);
    const [b] = await store.due(T0 + 10 * MIN, 5);
    eq(a && (await store.claim(a, T0 + 20 * MIN)), true, "the first run claims the row");
    eq(b && (await store.claim(b, T0 + 20 * MIN)), false, "a second run holding the old copy cannot");
  }

  // Free plan: no Cloudflare email binding. formsubmit sends both, the row is
  // saved, and a formsubmit outage is recorded without Cloudflare noise.
  {
    resetEpkRateLimit();
    const { db, rows } = await fakeD1();
    const { sent, deps } = clockDeps();
    const env: EpkEnv = { ...ENV, EPK_DB: db };
    eq((await handleEpkInquiry(post(VALID), env, deps)).status, 200, "free plan: accepted");
    const payload = JSON.parse(String(sent[0]?.init.body)) as Record<string, string>;
    eq([sent.length, typeof payload._autoresponse], [1, "string"], "free plan: one formsubmit post with the confirmation");
    eq([rows()[0]?.notify_status, rows()[0]?.confirm_status], ["sent", "sent"], "free plan: row marked sent");

    resetEpkRateLimit();
    const down = clockDeps({ status: 521, body: {} });
    const db2 = await fakeD1();
    eq((await handleEpkInquiry(post(VALID), { ...ENV, EPK_DB: db2.db }, down.deps)).status, 200, "free plan, formsubmit down: still accepted because it is saved");
    eq(db2.rows()[0]?.last_error, "formsubmit-521", "free plan: only formsubmit's failure is recorded");
  }

  // With the Worker's ctx, the answer goes out before the emails do.
  {
    resetEpkRateLimit();
    const { db, rows } = await fakeD1();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { sent, deps } = clockDeps();
    const slow = deps.fetch;
    deps.fetch = async (url, init) => {
      await gate;
      return slow(url, init);
    };
    const pending: Promise<unknown>[] = [];
    const ctx: ExecutionContext = { waitUntil: (p) => void pending.push(p) };
    const res = await handleEpkInquiry(post(VALID), { ...ENV, EPK_DB: db }, deps, ctx);
    eq([res.status, sent.length, pending.length], [200, 0, 1], "saved: success returned while formsubmit is still slow");
    eq(rows()[0]?.notify_status, "pending", "and the row is saved before any email");
    release();
    await Promise.all(pending);
    eq([sent.length, rows()[0]?.notify_status, rows()[0]?.confirm_status], [1, "sent", "sent"], "then delivery finishes in the background");
  }

  // Resend: the free direct sender. Both emails go through it, formsubmit is
  // not touched, and each email carries a stable idempotency key.
  {
    type Call = { url: string; init: RequestInit };
    const routed = (resend: (body: Record<string, unknown>) => Response, formsubmit: Response | (() => Response)) => {
      const calls: Call[] = [];
      let t = T0;
      const deps: EpkDeps = {
        now: () => t,
        newId: () => "inq-r",
        fetch: async (url, init) => {
          calls.push({ url, init });
          if (url === "https://api.resend.com/emails") return resend(JSON.parse(String(init.body)));
          return typeof formsubmit === "function" ? formsubmit() : formsubmit.clone();
        },
      };
      return { calls, deps, at: (ms: number) => (t = ms) };
    };
    const ok = () => new Response(JSON.stringify({ id: "r1" }), { status: 200 });
    const fsOk = () => new Response(JSON.stringify({ success: "true" }), { status: 200 });
    const RESEND = (db: D1Database): EpkEnv => ({ ...ENV, EPK_FROM: "epk@example.com", EPK_DB: db, RESEND_API_KEY: "re_test" });

    resetEpkRateLimit();
    let d = await fakeD1();
    let r = routed(ok, fsOk);
    eq((await handleEpkInquiry(post(VALID), RESEND(d.db), r.deps)).status, 200, "resend: accepted");
    eq(r.calls.map((c) => c.url), ["https://api.resend.com/emails", "https://api.resend.com/emails"], "resend: two emails, formsubmit untouched");
    const [n, c] = r.calls.map((x) => ({ headers: x.init.headers as Record<string, string>, body: JSON.parse(String(x.init.body)) as Record<string, unknown> }));
    eq(n?.headers.Authorization, "Bearer re_test", "resend: the API key goes in the Authorization header");
    eq([n?.headers["Idempotency-Key"], c?.headers["Idempotency-Key"]], ["epk-inq-r-notify", "epk-inq-r-confirm"], "resend: one idempotency key per email");
    eq([n?.body.from, n?.body.to, n?.body.reply_to, n?.body.subject], ["Stoned Goose Productions <epk@example.com>", ["inbox@example.com"], "pat@example.com", "EPK inquiry: Pat Example Comedy"], "resend: notification to us, replying to the performer");
    eq(String(n?.body.text).includes("Estimated total, before sales tax: $175"), true, "resend: notification carries the server estimate");
    eq([c?.body.to, c?.body.reply_to, c?.body.subject], [["pat@example.com"], "inbox@example.com", "We got your EPK inquiry"], "resend: confirmation to the performer, replying to us");
    eq([d.rows()[0]?.notify_status, d.rows()[0]?.confirm_status, d.rows()[0]?.last_error], ["sent", "sent", null], "resend: row marked sent");

    // Domain not verified yet: Resend refuses, formsubmit sends both.
    resetEpkRateLimit();
    d = await fakeD1();
    r = routed(() => new Response(JSON.stringify({ statusCode: 403, name: "validation_error", message: "The stonedgooseproductions.com domain is not verified" }), { status: 403 }), fsOk);
    await handleEpkInquiry(post(VALID), RESEND(d.db), r.deps);
    const fsCall = r.calls.find((x) => x.url.startsWith("https://formsubmit.co/"));
    eq(typeof (JSON.parse(String(fsCall?.init.body)) as Record<string, string>)._autoresponse, "string", "resend refused: formsubmit sends both");
    eq([d.rows()[0]?.notify_status, d.rows()[0]?.confirm_status], ["sent", "sent"], "resend refused: row still marked sent");

    // Resend sends ours, refuses the performer's: formsubmit's autoresponse covers it.
    resetEpkRateLimit();
    d = await fakeD1();
    r = routed((b) => ((b.to as string[])[0] === "pat@example.com" ? new Response(JSON.stringify({ name: "validation_error" }), { status: 422 }) : ok()), fsOk);
    await handleEpkInquiry(post(VALID), RESEND(d.db), r.deps);
    eq(r.calls.filter((x) => x.url.startsWith("https://formsubmit.co/")).length, 1, "resend sent ours only: formsubmit sends the confirmation");

    // Everything down: saved, codes recorded, and the retry reuses the keys.
    resetEpkRateLimit();
    d = await fakeD1();
    let resendUp = false;
    r = routed(
      () => (resendUp ? ok() : new Response(JSON.stringify({ name: "internal_server_error", message: "pat@example.com failed" }), { status: 500 })),
      () => new Response("{}", { status: 429 }),
    );
    const env = RESEND(d.db);
    eq((await handleEpkInquiry(post(VALID), env, r.deps)).status, 200, "resend and formsubmit down: still accepted");
    eq(
      d.rows()[0]?.last_error,
      "notify:resend-500:internal_server_error confirm:resend-500:internal_server_error formsubmit-429",
      "error codes recorded",
    );
    eq(String(d.rows()[0]?.last_error).includes("pat@"), false, "Resend's message text is never recorded");
    resendUp = true;
    r.calls.length = 0;
    r.at(T0 + 6 * MIN);
    eq(await retryDueInquiries(env, r.deps), { tried: 1, done: 1 }, "the cron retry sends through Resend");
    eq(
      r.calls.map((x) => (x.init.headers as Record<string, string>)["Idempotency-Key"]),
      ["epk-inq-r-notify", "epk-inq-r-confirm"],
      "the retry reuses each email's idempotency key",
    );

    // No sender address: Resend is skipped, formsubmit does it all.
    resetEpkRateLimit();
    d = await fakeD1();
    r = routed(ok, fsOk);
    await handleEpkInquiry(post(VALID), { ...RESEND(d.db), EPK_FROM: "" }, r.deps);
    eq(r.calls.map((x) => x.url.startsWith("https://formsubmit.co/")), [true], "no EPK_FROM: no Resend call, formsubmit only");
  }

  // Not saved and not delivered: the only failure the performer sees.
  {
    resetEpkRateLimit();
    const { db } = await fakeD1({ failInsert: true });
    const mail = fakeEmail(() => "E_INTERNAL_SERVER_ERROR");
    const down = clockDeps({ status: 521, body: {} });
    eq((await handleEpkInquiry(post(VALID), FULL(db, mail.binding), down.deps)).status, 502, "not saved, not sent: 502");

    const up = fakeEmail();
    const ok = clockDeps({ status: 521, body: {} });
    eq((await handleEpkInquiry(post(VALID), FULL(db, up.binding), ok.deps)).status, 200, "not saved but sent: still a success");
  }
}

run()
  .then(runDelivery)
  .catch((err) => failures.push(`threw: ${(err as Error).stack}`))
  .finally(() => {
    if (failures.length > 0) {
      console.error(`[epk-inquiry.test] ${failures.length} failure(s):\n`);
      for (const f of failures) console.error("  " + f);
      process.exit(1);
    }
    console.log(`[epk-inquiry.test] ${passed} assertions passed.`);
  });
