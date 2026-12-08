// EPK pricing: pure functions over the menu in content/epk/menu.json.
//
// The kit builder runs these in the browser for the live estimate, and the
// Worker runs the same functions on every submission. The server never reads a
// total from the request: it checks the selection, then prices it here.
//
// A selection is a map of item id to quantity. Checkbox and choice items are 1
// when picked; quantity items carry their count. Anything at 0 is not picked.
//
// No "@/" imports: the Worker bundles this file too.

import type { EpkMenuItem } from "../../content/epk";

export type Selection = Record<string, number>;

export type EstimateLine = {
  id: string;
  name: string;
  quantity: number;
  amount: number;
  /** How the amount was reached, when it is not obvious: "5 for $80, 2 at $20". */
  detail?: string;
};

export type Estimate = {
  /** Picked items other than percent items, in menu order. */
  lines: EstimateLine[];
  /** Sum of `lines`. What a percent item is a percent of. */
  subtotal: number;
  /** Percent items (rush), each priced off `subtotal`. */
  adjustments: EstimateLine[];
  total: number;
};

export type SelectionResult =
  | { ok: true; selection: Selection }
  | { ok: false; errors: string[] };

/** "$1,250". Whole dollars only: the menu has no cents. */
export function formatUsd(amount: number): string {
  return `$${amount.toLocaleString("en-US")}`;
}

/**
 * Price of `quantity` of a per-unit item. With a bundle, every full group of
 * `bundle.size` costs `bundle.price` and the remainder costs `unitPrice` each:
 * 7 clips at $20, 5 for $80, is $80 + 2 x $20 = $120.
 */
export function quantityPrice(
  quantity: number,
  unitPrice: number,
  bundle?: { size: number; price: number },
): number {
  if (quantity <= 0) return 0;
  if (!bundle || bundle.size <= 0) return quantity * unitPrice;
  const groups = Math.floor(quantity / bundle.size);
  const rest = quantity - groups * bundle.size;
  return groups * bundle.price + rest * unitPrice;
}

/** `percent` of `subtotal`, rounded to the nearest dollar (halves round up). */
export function percentOf(subtotal: number, percent: number): number {
  return Math.round((subtotal * percent) / 100);
}

/** The display price on an item: "$100", "$20 each, or 5 for $80", "$49 per year". */
export function priceLabel(item: EpkMenuItem): string {
  if (item.percent !== undefined) return `Adds ${item.percent} percent`;
  const base = formatUsd(item.price);
  if (item.unit === "year") return `${base} per year`;
  if (item.unit === "each" || item.input === "quantity") {
    return item.bundle
      ? `${base} each, or ${item.bundle.size} for ${formatUsd(item.bundle.price)}`
      : `${base} each`;
  }
  return base;
}

/** Items a visitor can actually pick: available and selectable. */
export function pickableItems(menu: readonly EpkMenuItem[]): EpkMenuItem[] {
  return menu.filter(
    (item) => item.available && item.selectable && item.input !== "info",
  );
}

/** The builder's starting state: every item flagged `defaultSelected`. */
export function defaultSelection(menu: readonly EpkMenuItem[]): Selection {
  const out: Selection = {};
  for (const item of pickableItems(menu)) {
    if (item.defaultSelected) out[item.id] = 1;
  }
  return out;
}

/** Whether any item in `choiceGroup` is picked. */
export function hasChoice(
  selection: Selection,
  menu: readonly EpkMenuItem[],
  choiceGroup: string,
): boolean {
  return menu.some(
    (item) => item.choiceGroup === choiceGroup && (selection[item.id] ?? 0) > 0,
  );
}

/**
 * Pick one item of a choice group, or none (`id` null). Clears the rest of the
 * group, and zeroes any item that requires the group when the group ends up
 * empty (no extra retouched photos without a session).
 */
export function setChoice(
  selection: Selection,
  menu: readonly EpkMenuItem[],
  choiceGroup: string,
  id: string | null,
): Selection {
  const next: Selection = { ...selection };
  for (const item of menu) {
    if (item.choiceGroup === choiceGroup) delete next[item.id];
  }
  if (id) next[id] = 1;
  if (!id) {
    for (const item of menu) {
      if (item.requiresChoice === choiceGroup) delete next[item.id];
    }
  }
  return next;
}

/** Set a checkbox or quantity item, clamped to the item's range. */
export function setQuantity(
  selection: Selection,
  item: EpkMenuItem,
  quantity: number,
): Selection {
  const max = item.input === "quantity" ? item.max ?? 0 : 1;
  const min = item.input === "quantity" ? item.min ?? 0 : 0;
  const clamped = Math.min(max, Math.max(min, Math.trunc(quantity) || 0));
  const next: Selection = { ...selection };
  if (clamped > 0) next[item.id] = clamped;
  else delete next[item.id];
  return next;
}

/**
 * Checks a selection that came from anywhere (the request body included)
 * against the menu, and returns it cleaned: known ids only, zeros dropped.
 *
 * Rejects: anything that is not a plain object, unknown ids, items that are
 * unavailable or information only, quantities that are not whole numbers or
 * fall outside the item's range, more than one item from a choice group (one
 * photo session, one Filmed Set), an item whose required choice is missing,
 * and a selection with nothing in it but a percent item.
 */
export function checkSelection(
  raw: unknown,
  menu: readonly EpkMenuItem[],
): SelectionResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ["The kit selection is missing."] };
  }

  const byId = new Map(menu.map((item) => [item.id, item]));
  const entries = Object.entries(raw as Record<string, unknown>);
  const errors: string[] = [];

  if (entries.length > menu.length) {
    return { ok: false, errors: ["The kit selection has more items than the menu."] };
  }

  const selection: Selection = {};
  for (const [id, value] of entries) {
    const item = byId.get(id);
    if (!item) {
      errors.push(`Unknown item: ${id.slice(0, 60)}.`);
      continue;
    }
    if (!item.available || !item.selectable || item.input === "info") {
      errors.push(`${item.name} can't be picked.`);
      continue;
    }
    if (typeof value !== "number" || !Number.isInteger(value)) {
      errors.push(`${item.name} needs a whole number.`);
      continue;
    }
    const min = item.input === "quantity" ? item.min ?? 0 : 0;
    const max = item.input === "quantity" ? item.max ?? 0 : 1;
    if (value < min || value > max) {
      errors.push(`${item.name} must be from ${min} to ${max}.`);
      continue;
    }
    if (value > 0) selection[id] = value;
  }

  const groupCounts = new Map<string, number>();
  for (const id of Object.keys(selection)) {
    const group = byId.get(id)?.choiceGroup;
    if (group) groupCounts.set(group, (groupCounts.get(group) ?? 0) + 1);
  }
  for (const [group, count] of groupCounts) {
    if (count > 1) errors.push(`Pick one ${groupNoun(group)} at most.`);
  }

  for (const id of Object.keys(selection)) {
    const item = byId.get(id);
    if (item?.requiresChoice && !hasChoice(selection, menu, item.requiresChoice)) {
      errors.push(`${item.name} needs a ${groupNoun(item.requiresChoice)}.`);
    }
  }

  const priced = Object.keys(selection).filter(
    (id) => byId.get(id)?.percent === undefined,
  );
  if (errors.length === 0 && priced.length === 0) {
    errors.push("Pick at least one item.");
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, selection };
}

/** "photo session" for "photo-session". Used in error copy only. */
function groupNoun(group: string): string {
  if (group === "filmed-set") return "Filmed Set";
  return group.replace(/-/g, " ");
}

/**
 * Prices a selection. Expects one that passed checkSelection (or was built by
 * the setters above); ids the menu does not know are ignored rather than
 * priced.
 */
export function estimate(
  selection: Selection,
  menu: readonly EpkMenuItem[],
): Estimate {
  const lines: EstimateLine[] = [];
  const percentItems: EpkMenuItem[] = [];

  for (const item of menu) {
    const quantity = selection[item.id] ?? 0;
    if (quantity <= 0 || !item.available || !item.selectable) continue;
    if (item.percent !== undefined) {
      percentItems.push(item);
      continue;
    }
    if (item.input === "quantity") {
      const amount = quantityPrice(quantity, item.price, item.bundle);
      lines.push({
        id: item.id,
        name: item.name,
        quantity,
        amount,
        detail: quantityDetail(quantity, item),
      });
    } else {
      lines.push({ id: item.id, name: item.name, quantity: 1, amount: item.price });
    }
  }

  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const adjustments: EstimateLine[] = percentItems.map((item) => ({
    id: item.id,
    name: item.name,
    quantity: 1,
    amount: percentOf(subtotal, item.percent ?? 0),
    detail: `${item.percent} percent of ${formatUsd(subtotal)}`,
  }));
  const total = subtotal + adjustments.reduce((sum, line) => sum + line.amount, 0);

  return { lines, subtotal, adjustments, total };
}

function quantityDetail(quantity: number, item: EpkMenuItem): string {
  const each = formatUsd(item.price);
  if (!item.bundle) return `${quantity} at ${each}`;
  const groups = Math.floor(quantity / item.bundle.size);
  const rest = quantity - groups * item.bundle.size;
  const parts: string[] = [];
  if (groups > 0) {
    parts.push(
      groups === 1
        ? `${item.bundle.size} for ${formatUsd(item.bundle.price)}`
        : `${groups} x ${item.bundle.size} for ${formatUsd(item.bundle.price)}`,
    );
  }
  if (rest > 0) parts.push(`${rest} at ${each}`);
  return parts.join(", ");
}
