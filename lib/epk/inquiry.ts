// EPK inquiry validation, shared by the form and the Worker.
//
// The browser runs validateContact() for inline field errors as the visitor
// types. The Worker runs validateInquiry() on every request and trusts nothing
// the browser computed: it re-checks every field, re-checks the selection
// against the menu, and prices it from the menu itself. A total in the request
// body is never read.
//
// Error copy stays in the house register: short, blunt, no apologies, no em
// dashes.
//
// No "@/" imports: the Worker bundles this file too.

import type { EpkConfig, EpkMenuItem } from "../../content/epk";
import { checkSelection, estimate, type Estimate, type Selection } from "./pricing";

export const PERFORMER_TYPES = ["comedian", "musician", "actor", "host", "other"] as const;
export type PerformerType = (typeof PERFORMER_TYPES)[number];

export const FOLLOW_UP_METHODS = ["email", "call"] as const;
export type FollowUpMethod = (typeof FOLLOW_UP_METHODS)[number];

/** Field names, as the form registers them and the request body carries them. */
export type InquiryField =
  | "name"
  | "actName"
  | "email"
  | "phone"
  | "cityState"
  | "performerType"
  | "hasPhotos"
  | "hasVideo"
  | "link"
  | "notes"
  | "followUp"
  | "callWindows"
  | "consent"
  | "selection";

export type FieldErrors = Partial<Record<InquiryField, string>>;

/** A contact block that passed validation, trimmed and normalized. */
export type InquiryContact = {
  name: string;
  actName: string;
  email: string;
  /** Empty when they chose email and left it blank. */
  phone: string;
  cityState: string;
  performerType: PerformerType;
  hasPhotos: boolean;
  hasVideo: boolean;
  /** Normalized to https:// when given without a scheme. Empty when skipped. */
  link: string;
  notes: string;
  followUp: FollowUpMethod;
  /** Call window ids, in config order. Empty for email. */
  callWindows: string[];
};

export type Inquiry = InquiryContact & { selection: Selection; estimate: Estimate };

export type ContactResult =
  | { ok: true; contact: InquiryContact }
  | { ok: false; errors: FieldErrors };

export type InquiryResult =
  | { ok: true; inquiry: Inquiry }
  | { ok: false; errors: FieldErrors };

export const LIMITS = {
  name: 100,
  actName: 120,
  email: 254,
  phone: 40,
  cityState: 120,
  link: 500,
  notes: 2000,
} as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Digits, spaces and the usual punctuation. At least 10 digits counted below.
const PHONE_RE = /^[0-9+().\-\s]+$/;
// Control characters other than tab and newline never belong in a field. They
// are stripped rather than rejected, so a pasted bio with a stray one still
// sends.
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function text(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(CONTROL_RE, "").trim();
}

function yesNo(value: unknown): boolean | null {
  if (value === "yes" || value === true) return true;
  if (value === "no" || value === false) return false;
  return null;
}

/** A checkbox group arrives as an array, one string, or false. */
function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (typeof value === "string" && value !== "") return [value];
  return [];
}

/** "example.com/me" becomes "https://example.com/me". Null when it is not a web link. */
export function normalizeLink(value: string): string | null {
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The contact half of the form: every field except the kit selection. */
export function validateContact(raw: unknown, config: EpkConfig): ContactResult {
  const input = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;
  const errors: FieldErrors = {};

  const name = text(input.name);
  if (name.length < 2) errors.name = "Name is required";
  else if (name.length > LIMITS.name) errors.name = "Shorter, please";

  const actName = text(input.actName);
  if (actName.length < 1) errors.actName = "Stage or act name is required";
  else if (actName.length > LIMITS.actName) errors.actName = "Shorter, please";

  const email = text(input.email);
  if (!EMAIL_RE.test(email) || email.length > LIMITS.email) {
    errors.email = "Use a real email";
  }

  const followUp = text(input.followUp);
  if (!(FOLLOW_UP_METHODS as readonly string[]).includes(followUp)) {
    errors.followUp = "Pick email or a call";
  }

  const phone = text(input.phone);
  const digits = phone.replace(/\D/g, "").length;
  if (phone === "") {
    if (followUp === "call") errors.phone = "We need a number to call";
  } else if (
    !PHONE_RE.test(phone) ||
    digits < 10 ||
    digits > 15 ||
    phone.length > LIMITS.phone
  ) {
    errors.phone = "Use a real phone number";
  }

  const windowIds = config.callWindows.map((w) => w.id);
  const pickedWindows = stringList(input.callWindows);
  let callWindows: string[] = [];
  if (followUp === "call") {
    if (pickedWindows.some((id) => !windowIds.includes(id))) {
      errors.callWindows = "Pick from the times listed";
    } else if (pickedWindows.length === 0) {
      errors.callWindows = "Pick at least one time to call";
    } else {
      // Config order, no duplicates.
      callWindows = windowIds.filter((id) => pickedWindows.includes(id));
    }
  }

  const cityState = text(input.cityState);
  if (cityState.length < 2) errors.cityState = "City and state are required";
  else if (cityState.length > LIMITS.cityState) errors.cityState = "Shorter, please";

  const performerType = text(input.performerType);
  if (!(PERFORMER_TYPES as readonly string[]).includes(performerType)) {
    errors.performerType = "Pick what you do";
  }

  const hasPhotos = yesNo(input.hasPhotos);
  if (hasPhotos === null) errors.hasPhotos = "Yes or no";
  const hasVideo = yesNo(input.hasVideo);
  if (hasVideo === null) errors.hasVideo = "Yes or no";

  const rawLink = text(input.link);
  let link = "";
  if (rawLink !== "") {
    const normalized = rawLink.length <= LIMITS.link ? normalizeLink(rawLink) : null;
    if (!normalized) errors.link = "Paste a full web link";
    else link = normalized;
  }

  const notes = text(input.notes);
  if (notes.length > LIMITS.notes) errors.notes = `Keep it under ${LIMITS.notes} characters`;

  if (input.consent !== true && input.consent !== "true" && input.consent !== "on") {
    errors.consent = "Tick this to send the inquiry";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    contact: {
      name,
      actName,
      email,
      phone,
      cityState,
      performerType: performerType as PerformerType,
      hasPhotos: hasPhotos as boolean,
      hasVideo: hasVideo as boolean,
      link,
      notes,
      followUp: followUp as FollowUpMethod,
      callWindows,
    },
  };
}

/**
 * The whole inquiry: contact fields plus the kit selection, priced from the
 * menu. This is what the Worker runs. Any total the request carries is
 * ignored, because nothing here reads one.
 */
export function validateInquiry(
  raw: unknown,
  ctx: { menu: readonly EpkMenuItem[]; config: EpkConfig },
): InquiryResult {
  const input = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;
  const contact = validateContact(input, ctx.config);
  const selection = checkSelection(input.selection, ctx.menu);

  const errors: FieldErrors = contact.ok ? {} : { ...contact.errors };
  if (!selection.ok) errors.selection = selection.errors.join(" ");

  if (!contact.ok || !selection.ok) return { ok: false, errors };

  return {
    ok: true,
    inquiry: {
      ...contact.contact,
      selection: selection.selection,
      estimate: estimate(selection.selection, ctx.menu),
    },
  };
}
