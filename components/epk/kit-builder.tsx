"use client";

import type { ReactNode } from "react";
import { epkCopy, epkMenu, type EpkGroupId, type EpkMenuItem } from "@/content/epk";
import {
  formatUsd,
  hasChoice,
  priceLabel,
  quantityPrice,
  setChoice,
  setQuantity,
  type Selection,
} from "@/lib/epk/pricing";
import { cn } from "@/lib/utils";

// The kit builder: every available item in content/epk/menu.json, grouped.
//
// Native inputs throughout, so the keyboard and screen readers get what they
// already know: checkboxes for on/off items, a radio group per choice group
// (with an explicit "none" so a session can be dropped again), and a number
// input with step buttons for quantities. Each card's label holds the name and
// price only; the description is attached with aria-describedby, so the
// accessible name stays short.
//
// Selected cards rest on a gold keyline and hover to ivory, per the brand's
// "gold rests, ivory responds" rule; unselected cards hover from smoke to
// ivory.

const GROUP_ORDER: Exclude<EpkGroupId, "later">[] = ["kit", "photos", "video", "extras", "after"];

type Props = {
  selection: Selection;
  onChange: (next: Selection) => void;
};

export function KitBuilder({ selection, onChange }: Props) {
  const copy = epkCopy.builder;
  return (
    <div className="space-y-14">
      {GROUP_ORDER.map((group) => {
        const items = epkMenu.filter((i) => i.group === group && i.available);
        if (items.length === 0) return null;
        const groupCopy = copy.groups[group];
        const headingId = `epk-group-${group}`;
        return (
          <div
            key={group}
            id={`epk-${group}`}
            role="group"
            aria-labelledby={headingId}
            className="scroll-mt-28"
          >
            <h3 id={headingId} className="t-subhead display-3">
              {groupCopy.heading}
            </h3>
            {groupCopy.hint ? <p className="t-fine mt-2 text-sm">{groupCopy.hint}</p> : null}
            <div className="mt-6 space-y-3">
              {group === "after" ? (
                <InfoList items={items} />
              ) : (
                renderItems(items, selection, onChange)
              )}
            </div>
            {groupCopy.notes.map((note) => (
              <p key={note} className="t-fine mt-4 text-sm">
                {note}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// Items in menu order, with each choice group rendered once, where its first
// item falls.
function renderItems(
  items: EpkMenuItem[],
  selection: Selection,
  onChange: (next: Selection) => void,
): ReactNode[] {
  const out: ReactNode[] = [];
  const seenGroups = new Set<string>();
  for (const item of items) {
    if (!item.selectable) continue;
    if (item.input === "choice" && item.choiceGroup) {
      if (seenGroups.has(item.choiceGroup)) continue;
      seenGroups.add(item.choiceGroup);
      const choices = items.filter(
        (i) => i.choiceGroup === item.choiceGroup && i.selectable,
      );
      out.push(
        <ChoiceSet
          key={item.choiceGroup}
          group={item.choiceGroup}
          items={choices}
          selection={selection}
          onChange={onChange}
        />,
      );
    } else if (item.input === "quantity") {
      out.push(
        <QuantityCard key={item.id} item={item} selection={selection} onChange={onChange} />,
      );
    } else if (item.input === "checkbox") {
      const checked = (selection[item.id] ?? 0) > 0;
      out.push(
        <OptionCard
          key={item.id}
          item={item}
          type="checkbox"
          checked={checked}
          onSelect={() => onChange(setQuantity(selection, item, checked ? 0 : 1))}
        />,
      );
    }
  }
  return out;
}

function itemNote(item: EpkMenuItem): string | null {
  return item.bookedActsOnly ? epkCopy.builder.bookedActsNote : null;
}

const cardBase = "relative border p-5 transition-colors md:p-6";

function cardTone(selected: boolean, disabled = false) {
  if (disabled) return "border-smoke opacity-60";
  return selected
    ? "border-accent-gold hover:border-surface-ivory"
    : "border-smoke hover:border-surface-ivory";
}

/** Name and price on one row. The label is stretched over the whole card. */
function CardHeader({
  inputId,
  name,
  price,
}: {
  inputId?: string;
  name: string;
  price: string;
}) {
  const Name = inputId ? "label" : "span";
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <Name
        {...(inputId ? { htmlFor: inputId } : {})}
        className={cn(
          "t-ui text-surface-ivory",
          // The label's hit area covers the card, so a tap anywhere toggles.
          inputId && "cursor-pointer after:absolute after:inset-0 after:content-['']",
        )}
      >
        {name}
      </Name>
      <span className="t-ui text-accent-gold">{price}</span>
    </div>
  );
}

function OptionCard({
  item,
  type,
  name,
  checked,
  onSelect,
}: {
  item: EpkMenuItem;
  type: "checkbox" | "radio";
  name?: string;
  checked: boolean;
  onSelect: () => void;
}) {
  const inputId = `epk-item-${item.id}`;
  const descId = `${inputId}-desc`;
  const note = itemNote(item);
  return (
    <div className={cn(cardBase, "flex gap-4", cardTone(checked))}>
      <input
        id={inputId}
        type={type}
        name={name}
        value={item.id}
        checked={checked}
        onChange={onSelect}
        aria-describedby={descId}
        className="relative z-10 mt-0.5 h-5 w-5 shrink-0 accent-accent-gold"
      />
      <div className="min-w-0 flex-1">
        <CardHeader inputId={inputId} name={item.name} price={priceLabel(item)} />
        <div id={descId}>
          <p className="t-body mt-2 text-sm">{item.description}</p>
          {note ? <p className="t-fine mt-2 text-sm">{note}</p> : null}
        </div>
      </div>
    </div>
  );
}

function ChoiceSet({
  group,
  items,
  selection,
  onChange,
}: {
  group: string;
  items: EpkMenuItem[];
  selection: Selection;
  onChange: (next: Selection) => void;
}) {
  const labels = epkCopy.builder.choiceGroups.find((g) => g.id === group) ?? {
    legend: group,
    none: "None",
  };
  const noneId = `epk-choice-${group}-none`;
  const noneChecked = !hasChoice(selection, epkMenu, group);
  return (
    <fieldset className="space-y-3">
      <legend className="t-ui mb-3 text-smoke">{labels.legend}</legend>
      <div className={cn(cardBase, "flex items-center gap-4", cardTone(noneChecked))}>
        <input
          id={noneId}
          type="radio"
          name={`epk-${group}`}
          value=""
          checked={noneChecked}
          onChange={() => onChange(setChoice(selection, epkMenu, group, null))}
          className="relative z-10 h-5 w-5 shrink-0 accent-accent-gold"
        />
        <label
          htmlFor={noneId}
          className="t-ui cursor-pointer text-surface-ivory after:absolute after:inset-0 after:content-['']"
        >
          {labels.none}
        </label>
      </div>
      {items.map((item) => (
        <OptionCard
          key={item.id}
          item={item}
          type="radio"
          name={`epk-${group}`}
          checked={(selection[item.id] ?? 0) > 0}
          onSelect={() => onChange(setChoice(selection, epkMenu, group, item.id))}
        />
      ))}
    </fieldset>
  );
}

const stepButton =
  "inline-flex h-11 w-11 items-center justify-center border border-smoke t-ui text-surface-ivory transition-colors hover:border-surface-ivory disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-smoke";

function QuantityCard({
  item,
  selection,
  onChange,
}: {
  item: EpkMenuItem;
  selection: Selection;
  onChange: (next: Selection) => void;
}) {
  const copy = epkCopy.builder;
  const inputId = `epk-item-${item.id}`;
  const nameId = `${inputId}-name`;
  const descId = `${inputId}-desc`;
  const min = item.min ?? 0;
  const max = item.max ?? 0;
  const quantity = selection[item.id] ?? 0;
  const locked = item.requiresChoice
    ? !hasChoice(selection, epkMenu, item.requiresChoice)
    : false;
  const set = (n: number) => onChange(setQuantity(selection, item, n));
  const amount = quantityPrice(quantity, item.price, item.bundle);

  return (
    <div className={cn(cardBase, cardTone(quantity > 0, locked))}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span id={nameId} className="t-ui text-surface-ivory">
          {item.name}
        </span>
        <span className="t-ui text-accent-gold">{priceLabel(item)}</span>
      </div>
      <div id={descId}>
        <p className="t-body mt-2 text-sm">{item.description}</p>
        {locked ? <p className="t-fine mt-2 text-sm">{copy.requiresSessionNote}</p> : null}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor={inputId} className="t-ui text-smoke">
          {copy.quantityLabel}
          <span className="sr-only">: {item.name}</span>
        </label>
        <button
          type="button"
          className={stepButton}
          onClick={() => set(quantity - 1)}
          disabled={locked || quantity <= min}
          aria-label={`${copy.fewerLabel}: ${item.name}`}
        >
          <span aria-hidden>-</span>
        </button>
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={quantity}
          disabled={locked}
          aria-describedby={descId}
          onChange={(e) => set(Number(e.target.value))}
          className="h-11 w-16 border border-smoke bg-transparent text-center text-base text-surface-ivory focus:border-accent-gold disabled:opacity-40"
        />
        <button
          type="button"
          className={stepButton}
          onClick={() => set(quantity + 1)}
          disabled={locked || quantity >= max}
          aria-label={`${copy.moreLabel}: ${item.name}`}
        >
          <span aria-hidden>+</span>
        </button>
        {quantity > 0 ? (
          <span className="t-ui text-smoke">= {formatUsd(amount)}</span>
        ) : null}
      </div>
    </div>
  );
}

/** "After your kit is live": prices for later, no controls. */
function InfoList({ items }: { items: EpkMenuItem[] }) {
  return (
    <dl className="divide-y divide-smoke border-y border-smoke">
      {items.map((item) => (
        <div key={item.id} className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 py-4">
          <dt className="t-ui text-surface-ivory">{item.name}</dt>
          <dd className="t-ui text-accent-gold">{priceLabel(item)}</dd>
          <dd className="t-body col-span-2 mt-2 text-sm">{item.description}</dd>
        </div>
      ))}
    </dl>
  );
}
