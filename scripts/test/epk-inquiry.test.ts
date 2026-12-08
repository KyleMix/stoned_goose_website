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
//
// Run: npm test

import { epkConfig, epkMenu } from "../../content/epk";
import { validateInquiry } from "../../lib/epk/inquiry";
import {
  handleEpkInquiry,
  resetEpkRateLimit,
  type EpkDeps,
  type EpkEnv,
} from "../../worker/epk-inquiry";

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
  eq(errorsFor({ selection: { "filmed-set-2cam": 1, "filmed-set-3cam": 1 } }).selection, "Pick one Filmed Set at most.", "two Filmed Sets rejected");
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

run()
  .catch((err) => failures.push(`threw: ${(err as Error).stack}`))
  .finally(() => {
    if (failures.length > 0) {
      console.error(`[epk-inquiry.test] ${failures.length} failure(s):\n`);
      for (const f of failures) console.error("  " + f);
      process.exit(1);
    }
    console.log(`[epk-inquiry.test] ${passed} assertions passed.`);
  });
