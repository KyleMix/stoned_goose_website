-- EPK inquiries (POST /api/epk-inquiry, worker/epk-inquiry.ts).
--
-- Every inquiry is saved here before any email is sent, so a lead is never
-- lost to an email outage. The two status columns track the two emails:
-- the notification to us and the confirmation to the performer. A pending
-- email is retried by the Worker's cron (wrangler.jsonc `triggers`).
--
-- Idempotent, so it is safe to apply more than once.

CREATE TABLE IF NOT EXISTS epk_inquiries (
  id              TEXT PRIMARY KEY,
  created_at      TEXT NOT NULL,              -- ISO 8601, UTC
  act_name        TEXT NOT NULL,
  email           TEXT NOT NULL,
  total           INTEGER NOT NULL,           -- whole dollars, before tax
  inquiry         TEXT NOT NULL,              -- the full validated inquiry, JSON
  notify_status   TEXT NOT NULL DEFAULT 'pending',  -- pending | sent | gave-up
  confirm_status  TEXT NOT NULL DEFAULT 'pending',  -- pending | sent | gave-up
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0, -- epoch ms
  last_error      TEXT                        -- short reason, never personal data
);

CREATE INDEX IF NOT EXISTS epk_inquiries_retry
  ON epk_inquiries (next_attempt_at);
