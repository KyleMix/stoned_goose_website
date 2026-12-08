// The slice of the Workers runtime the Worker touches.
//
// Hand written rather than pulled from @cloudflare/workers-types, because that
// package replaces the DOM lib globally and this repo is a browser app that
// happens to ship one Worker.

/** The static assets binding declared in wrangler.jsonc. */
interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

/** A rate limit binding (wrangler.jsonc `ratelimits`). */
interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The slice of a D1 database binding the EPK inquiry store uses. */
interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: { changes: number };
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  run(): Promise<D1Result>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

/** A Cloudflare Email Service address: bare, or with a display name. */
type EmailAddress = string | { email: string; name?: string };

/** A `send_email` binding (wrangler.jsonc). Throws an error with `.code` on failure. */
interface SendEmail {
  send(message: {
    from: EmailAddress;
    to: EmailAddress | EmailAddress[];
    subject: string;
    text?: string;
    html?: string;
    replyTo?: EmailAddress;
  }): Promise<{ messageId: string }>;
}

/** What a cron trigger hands the Worker's `scheduled` handler. */
interface ScheduledController {
  readonly scheduledTime: number;
  readonly cron: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}
