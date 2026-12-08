// Pins the EPK pricing rules (lib/epk/pricing.ts) against the real menu in
// content/epk/menu.json, plus a few fixtures for the arithmetic on its own.
//
// The rules, as sold:
//   - At most one photo session, at most one Filmed Set.
//   - Clips: $10 each. (Bundle pricing is supported but no item uses it.)
//   - Rush: 25 percent of every other picked item, to the nearest dollar.
//   - Extra retouched photos only with a photo session.
//   - Every add-on can be ordered alone, without the Base Kit.
//
// Run: npm test

import { epkMenu, normalizeMenuItem, type EpkMenuItem } from "../../content/epk";
import {
  checkSelection,
  defaultSelection,
  estimate,
  percentOf,
  priceLabel,
  quantityPrice,
  setChoice,
  setQuantity,
  type Selection,
} from "../../lib/epk/pricing";

let passed = 0;
const failures: string[] = [];

function eq(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    expected: ${e}\n    actual:   ${a}`);
}

function item(id: string): EpkMenuItem {
  const found = epkMenu.find((i) => i.id === id);
  if (!found) throw new Error(`menu has no ${id}`);
  return found;
}

function total(selection: Selection): number {
  return estimate(selection, epkMenu).total;
}

function errorsOf(raw: unknown): string[] {
  const result = checkSelection(raw, epkMenu);
  return result.ok ? [] : result.errors;
}

// ---------------------------------------------------------------- the menu

{
  const ids = epkMenu.map((i) => i.id);
  eq(new Set(ids).size, ids.length, "menu ids are unique");
  eq(
    epkMenu.every((i) => Number.isInteger(i.price) && i.price >= 0),
    true,
    "every price is whole dollars",
  );
  eq(defaultSelection(epkMenu), { "base-kit": 1 }, "the Base Kit is picked by default");
  eq(
    epkMenu.filter((i) => !i.available).map((i) => i.id),
    ["live-music-session", "actor-reel", "monologue-filming"],
    "coming-later items are in the data and unavailable",
  );
  eq(
    epkMenu.filter((i) => i.available && !i.selectable).map((i) => i.id),
    ["refresh", "care-plan"],
    "after-launch items are information only",
  );
}

// ---------------------------------------------------------------- CMS blanks

{
  // The CMS saves cleared optional fields as null or "". None of them may
  // change how an item prices.
  const cleared = normalizeMenuItem({
    id: "extra-revision", group: "extras", name: "Extra revision round", description: "x", price: 25,
    input: "checkbox", available: true, selectable: true,
    percent: null, bundle: { size: null, price: null }, choiceGroup: "", requiresChoice: null, unit: "", min: null, max: null,
  });
  eq(
    Object.keys(cleared).sort(),
    ["available", "description", "group", "id", "input", "name", "price", "selectable"],
    "cleared optional fields normalize to absent",
  );
  eq(estimate({ "extra-revision": 1 }, [cleared]).total, 25, "a cleared percent does not make a percent item");
}

// ---------------------------------------------------------------- clips

{
  eq(quantityPrice(0, 20, { size: 5, price: 80 }), 0, "0 clips cost nothing");
  eq(quantityPrice(1, 20, { size: 5, price: 80 }), 20, "1 clip is $20");
  eq(quantityPrice(4, 20, { size: 5, price: 80 }), 80, "4 clips are $80 at $20 each");
  eq(quantityPrice(5, 20, { size: 5, price: 80 }), 80, "5 clips are $80");
  eq(quantityPrice(6, 20, { size: 5, price: 80 }), 100, "6 clips are $80 + $20");
  eq(quantityPrice(7, 20, { size: 5, price: 80 }), 120, "7 clips are $80 + 2 x $20");
  eq(quantityPrice(10, 20, { size: 5, price: 80 }), 160, "10 clips are 2 x $80");
  eq(quantityPrice(3, 15), 45, "no bundle is plain unit price");

  eq(total({ clips: 7 }), 70, "clips alone, through the menu: 7 at $10");
  eq(total({ clips: 10 }), 100, "10 clips are $100, no bundle");
  eq(estimate({ clips: 7 }, epkMenu).lines[0].detail, "7 at $10", "clip line explains itself");
}

// ---------------------------------------------------------------- rush

{
  eq(percentOf(100, 25), 25, "25 percent of $100");
  eq(percentOf(150, 25), 38, "25 percent of $150 is 37.50, rounds up to $38");
  eq(percentOf(130, 25), 33, "25 percent of $130 is 32.50, rounds up to $33");
  eq(percentOf(105, 25), 26, "25 percent of $105 is 26.25, rounds down to $26");
  eq(percentOf(115, 25), 29, "25 percent of $115 is 28.75, rounds up to $29");

  const kitAndRush = estimate({ "base-kit": 1, rush: 1 }, epkMenu);
  eq(kitAndRush.subtotal, 100, "rush is not in its own base");
  eq(kitAndRush.adjustments.map((a) => a.amount), [25], "rush on the Base Kit is $25");
  eq(kitAndRush.total, 125, "Base Kit plus rush is $125");

  // $100 + $75 + $50 + 7 clips ($70) = $295. 25 percent is 73.75, so $74.
  const big = estimate(
    { "base-kit": 1, "headshot-mini": 1, "filmed-set-1cam": 1, clips: 7, rush: 1 },
    epkMenu,
  );
  eq(big.subtotal, 295, "subtotal of everything but rush");
  eq(big.adjustments[0].amount, 74, "rush is 25 percent of that, rounded");
  eq(big.total, 369, "total is subtotal plus rush");
  eq(big.lines.map((l) => l.id), ["base-kit", "headshot-mini", "filmed-set-1cam", "clips"], "lines follow menu order, rush excluded");
}

// ---------------------------------------------------------------- totals

{
  eq(total({ "base-kit": 1 }), 100, "Base Kit is $100");
  eq(total({ "headshot-session": 1, "extra-retouch": 3 }), 170, "session $125 plus 3 retouches at $15");
  eq(total({ "sizzle-reel": 1 }), 125, "an add-on alone, no Base Kit");
  eq(
    total({ "base-kit": 1, "filmed-set-2cam": 1, "sizzle-reel": 1, "extra-revision": 1 }),
    375,
    "Base Kit and extras add up",
  );
  eq(total({ "photo-retouch": 3 }), 30, "retouching your own photos is $10 each, no session needed");
  eq(total({ "youtube-thumbnails": 2 }), 40, "YouTube thumbnails are $20 each");
  eq(total({ "bio-from-scratch": 1, "social-banners": 1 }), 70, "bio written for you $40 plus banner set $30");
  eq(checkSelection({ "photo-retouch": 2 }, epkMenu).ok, true, "retouching your own photos needs no session");
  eq(total({}), 0, "nothing picked is $0");
  eq(total({ "live-music-session": 1, refresh: 1 }), 0, "unavailable and info items are never priced");
}

// ---------------------------------------------------------------- labels

{
  eq(priceLabel(item("base-kit")), "$100", "flat price label");
  eq(priceLabel(item("clips")), "$10 each", "clip price label");
  eq(priceLabel({ ...item("clips"), bundle: { size: 5, price: 40 } }), "$10 each, or 5 for $40", "bundle price label");
  eq(priceLabel(item("extra-retouch")), "$15 each", "per-unit price label");
  eq(priceLabel(item("care-plan")), "$49 per year", "yearly price label");
  eq(priceLabel(item("rush")), "Adds 25 percent", "percent price label");
}

// ---------------------------------------------------------------- setters

{
  let s: Selection = { "base-kit": 1 };
  s = setChoice(s, epkMenu, "photo-session", "headshot-mini");
  s = setChoice(s, epkMenu, "photo-session", "headshot-extended");
  eq(s, { "base-kit": 1, "headshot-extended": 1 }, "picking a second session replaces the first");

  s = setQuantity(s, item("extra-retouch"), 4);
  eq(s["extra-retouch"], 4, "retouches set while a session is picked");
  s = setChoice(s, epkMenu, "photo-session", null);
  eq(s, { "base-kit": 1 }, "clearing the session clears its retouches");

  eq(setQuantity({}, item("clips"), 99), { clips: 10 }, "quantity clamps to max");
  eq(setQuantity({ clips: 3 }, item("clips"), -2), {}, "quantity clamps to 0 and drops");
  eq(setQuantity({}, item("sizzle-reel"), 1), { "sizzle-reel": 1 }, "checkbox on");
  eq(setQuantity({ "sizzle-reel": 1 }, item("sizzle-reel"), 0), {}, "checkbox off");
}

// ---------------------------------------------------------------- checkSelection

{
  eq(checkSelection({ "base-kit": 1, clips: 0 }, epkMenu), { ok: true, selection: { "base-kit": 1 } }, "valid selection, zeros dropped");
  eq(checkSelection({ clips: 5 }, epkMenu).ok, true, "an add-on alone is valid");

  eq(errorsOf({ "base-kit": 1, "headshot-mini": 1, "headshot-session": 1 }), ["Pick one photo session at most."], "two photo sessions rejected");
  eq(errorsOf({ "filmed-set-1cam": 1, "filmed-set-2cam": 1 }), ["Pick one Filmed Set at most."], "two Filmed Sets rejected");
  eq(errorsOf({ "base-kit": 1, "extra-retouch": 2 }), ["Extra retouched photo needs a photo session."], "retouch without a session rejected");
  eq(errorsOf({ "base-kit": 1, "free-money": 1 }), ["Unknown item: free-money."], "unknown id rejected");
  eq(errorsOf({ "base-kit": 1, "live-music-session": 1 }), ["Live music session can't be picked."], "coming-later item rejected");
  eq(errorsOf({ "base-kit": 1, refresh: 1 }), ["Refresh can't be picked."], "info-only item rejected");
  eq(errorsOf({ clips: 11 }), ["Vertical captioned clip must be from 0 to 10."], "quantity above max rejected");
  eq(errorsOf({ clips: -1 }), ["Vertical captioned clip must be from 0 to 10."], "negative quantity rejected");
  eq(errorsOf({ clips: 2.5 }), ["Vertical captioned clip needs a whole number."], "fractional quantity rejected");
  eq(errorsOf({ clips: "5" }), ["Vertical captioned clip needs a whole number."], "string quantity rejected");
  eq(errorsOf({ "base-kit": 2 }), ["Base Kit must be from 0 to 1."], "a checkbox can't be 2");
  eq(errorsOf({ rush: 1 }), ["Pick at least one item."], "rush alone is not an order");
  eq(errorsOf({}), ["Pick at least one item."], "empty selection rejected");
  eq(errorsOf(null), ["The kit selection is missing."], "null rejected");
  eq(errorsOf([["base-kit", 1]]), ["The kit selection is missing."], "array rejected");
  eq(errorsOf("base-kit"), ["The kit selection is missing."], "string rejected");
  eq(
    errorsOf(Object.fromEntries(Array.from({ length: epkMenu.length + 1 }, (_, i) => [`x${i}`, 1]))),
    ["The kit selection has more items than the menu."],
    "oversized selection rejected before it is walked",
  );
  eq(errorsOf(JSON.parse('{"__proto__": 1, "base-kit": 1}')), ["Unknown item: __proto__."], "__proto__ is just an unknown id");
}

if (failures.length > 0) {
  console.error(`[epk-pricing.test] ${failures.length} failure(s):\n`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log(`[epk-pricing.test] ${passed} assertions passed.`);
