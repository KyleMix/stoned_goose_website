// The EPK inquiry page (/epk): the menu, the page copy, and its config.
//
// Two files, both editable at /admin:
//   content/epk/menu.json   every item, price and rule the kit builder offers
//   content/epk/index.json  every word on the page, plus `config` (call
//                           windows, response time, the work start date)
//
// The browser and the Worker both import this module. The page renders the
// menu from it, and worker/epk-inquiry.ts recomputes every total from it, so
// a price changed here changes both at the next deploy. Keep the imports
// relative: the Worker is bundled by wrangler, not by Next, and does not
// resolve the "@/" alias.
//
// scripts/validate-content.ts holds both files to a strict schema, so a bad
// edit fails the build instead of shipping a menu the server rejects.

import menuData from "./epk/menu.json";
import copyData from "./epk/index.json";

export type EpkGroupId = "kit" | "photos" | "video" | "extras" | "after" | "later";

/**
 * How an item is picked.
 *   checkbox  on or off
 *   choice    one of a set sharing `choiceGroup` (a radio group, "none" allowed)
 *   quantity  a whole number from `min` to `max`
 *   info      shown with its price, never picked
 */
export type EpkInput = "checkbox" | "choice" | "quantity" | "info";

export type EpkMenuItem = {
  id: string;
  group: EpkGroupId;
  name: string;
  description: string;
  /** Whole dollars. For a quantity item, the price of one. 0 for a percent item. */
  price: number;
  input: EpkInput;
  /** False keeps the item in the data and off the page (coming later). */
  available: boolean;
  /** False renders the item as information only. */
  selectable: boolean;
  defaultSelected?: boolean;
  /** Items sharing a choice group are mutually exclusive. */
  choiceGroup?: string;
  /** Price unit for display: "$15 each", "$49 per year". */
  unit?: "each" | "year";
  min?: number;
  max?: number;
  /** Every full group of `size` costs `price`; the rest cost `price` each. */
  bundle?: { size: number; price: number };
  /** Only pickable while some item in this choice group is picked. */
  requiresChoice?: string;
  /** Priced as this percent of every other picked item, rounded to the dollar. */
  percent?: number;
  /** Only for acts already booked on a Stoned Goose show. */
  bookedActsOnly?: boolean;
};

export type EpkCallWindow = { id: string; label: string };

export type EpkConfig = {
  /** YYYY-MM-DD, Pacific. Start-date lines hide from this day on. */
  workStartDate: string;
  /** "2 business days". Read into the next steps on the page and in email. */
  responseTime: string;
  callTimeZoneLabel: string;
  callWindows: EpkCallWindow[];
};

// The CMS writes a cleared optional field as null or "", and may write an
// emptied object as { size: null, price: null }. Pricing treats a present
// field as meaningful (a `percent` of null is not a percent item), so every
// optional field is normalized to absent here, once, for the page and the
// Worker alike.
function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

export function normalizeMenuItem(raw: Record<string, unknown>): EpkMenuItem {
  const bundleRaw = (raw.bundle ?? {}) as Record<string, unknown>;
  const bundleSize = num(bundleRaw.size);
  const bundlePrice = num(bundleRaw.price);
  const unit = str(raw.unit);
  const item: EpkMenuItem = {
    id: String(raw.id ?? ""),
    group: raw.group as EpkGroupId,
    name: String(raw.name ?? ""),
    description: String(raw.description ?? ""),
    price: num(raw.price) ?? 0,
    input: raw.input as EpkInput,
    available: raw.available === true,
    selectable: raw.selectable === true,
  };
  if (raw.defaultSelected === true) item.defaultSelected = true;
  if (str(raw.choiceGroup)) item.choiceGroup = str(raw.choiceGroup);
  if (unit === "each" || unit === "year") item.unit = unit;
  if (num(raw.min) !== undefined) item.min = num(raw.min);
  if (num(raw.max) !== undefined) item.max = num(raw.max);
  if (bundleSize && bundlePrice !== undefined) item.bundle = { size: bundleSize, price: bundlePrice };
  if (str(raw.requiresChoice)) item.requiresChoice = str(raw.requiresChoice);
  if (num(raw.percent) !== undefined) item.percent = num(raw.percent);
  if (raw.bookedActsOnly === true) item.bookedActsOnly = true;
  return item;
}

export const epkMenu: readonly EpkMenuItem[] = (
  (menuData as unknown as { items: Record<string, unknown>[] }).items ?? []
).map(normalizeMenuItem);

export const epkCopy = copyData;
export type EpkCopy = typeof copyData;

export const epkConfig: EpkConfig = copyData.config;

/** The Base Kit, for the hero's "starts at" price and the structured data. */
export const epkBaseKit: EpkMenuItem | undefined = epkMenu.find(
  (item) => item.id === "base-kit",
);
