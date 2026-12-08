"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  FormProvider,
  useForm,
  useFormContext,
  type FieldErrors as RhfErrors,
  type Resolver,
} from "react-hook-form";
import { epkConfig, epkCopy, epkMenu } from "@/content/epk";
import { site } from "@/content/site";
import { FieldError, FieldLabel, TextAreaField, TextField, baseInputClass } from "@/components/form-field";
import { track } from "@/lib/analytics";
import {
  PERFORMER_TYPES,
  validateContact,
  type FollowUpMethod,
  type InquiryField,
} from "@/lib/epk/inquiry";
import { checkSelection, type Estimate, type Selection } from "@/lib/epk/pricing";

// The inquiry form under the kit builder.
//
// Validation runs the same validateContact() the Worker runs, through a
// react-hook-form resolver, so the inline errors and the server agree word
// for word. The server still re-checks everything and prices the kit itself;
// nothing computed here is trusted.
//
// Spam protection is the site's usual pair (see components/contact-form.tsx):
// a honeypot and a time trap, both failing silently into success. The honeypot
// is also checked on the server, which adds per-IP rate limiting.
//
// Submits with fetch to /api/epk-inquiry as JSON. Nothing goes in the URL: the
// form has method="post" so even a no-JS submit cannot put fields in a query
// string.

export const EPK_INQUIRY_ENDPOINT = "/api/epk-inquiry";

const MIN_FILL_MS = 2500;

export type FormValues = {
  name: string;
  actName: string;
  email: string;
  phone: string;
  cityState: string;
  performerType: string;
  hasPhotos: string;
  hasVideo: string;
  link: string;
  notes: string;
  followUp: string;
  callWindows: string[];
  consent: boolean;
};

const DEFAULTS: FormValues = {
  name: "",
  actName: "",
  email: "",
  phone: "",
  cityState: "",
  performerType: "",
  hasPhotos: "",
  hasVideo: "",
  link: "",
  notes: "",
  followUp: "",
  callWindows: [],
  consent: false,
};

const resolver: Resolver<FormValues> = async (values) => {
  const result = validateContact(values, epkConfig);
  if (result.ok) return { values, errors: {} };
  const errors: RhfErrors<FormValues> = {};
  for (const [field, message] of Object.entries(result.errors)) {
    (errors as Record<string, { type: string; message: string }>)[field] = {
      type: "validate",
      message,
    };
  }
  return { values: {}, errors };
};

export type SentInquiry = {
  estimate: Estimate | null;
  nextSteps: string[] | null;
  followUp: FollowUpMethod;
  callWindows: string[];
};

type Props = {
  selection: Selection;
  /** Called with a message when the kit selection is refused, or null to clear. */
  onSelectionError: (message: string | null) => void;
  onSent: (sent: SentInquiry) => void;
};

type Status = "idle" | "loading" | "error" | "rate-limited";

const CONTACT_FIELDS: InquiryField[] = [
  "name",
  "actName",
  "email",
  "phone",
  "cityState",
  "performerType",
  "hasPhotos",
  "hasVideo",
  "link",
  "notes",
  "followUp",
  "callWindows",
  "consent",
];

export function InquiryForm({ selection, onSelectionError, onSent }: Props) {
  const copy = epkCopy.form;
  const [status, setStatus] = useState<Status>("idle");
  const honeyRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const mountedAtRef = useRef(0);

  const methods = useForm<FormValues>({
    mode: "onTouched",
    defaultValues: DEFAULTS,
    resolver,
    // RHF focuses in registration order, which is not page order here (the
    // select and the consent box register before the text fields). Focus is
    // handled by focusFirstError instead, in the order a person reads.
    shouldFocusError: false,
  });
  const { register, watch, formState, setError } = methods;
  const errors = formState.errors as Record<string, { message?: string } | undefined>;

  useEffect(() => {
    mountedAtRef.current = Date.now();
  }, []);

  const followUp = watch("followUp");
  const hasPhotos = watch("hasPhotos");
  const hasVideo = watch("hasVideo");

  /** Focus the first field, in page order, whose name has an error. */
  function focusFirstError(names: string[]) {
    const form = formRef.current;
    if (!form) return false;
    for (const el of Array.from(form.elements)) {
      const name = (el as HTMLInputElement).name;
      if (name && names.includes(name)) {
        (el as HTMLElement).focus();
        return true;
      }
    }
    return false;
  }

  function checkKit(): Selection | null {
    const result = checkSelection(selection, epkMenu);
    if (result.ok) {
      onSelectionError(null);
      return result.selection;
    }
    onSelectionError(epkCopy.summary.selectionError);
    return null;
  }

  async function onValid(values: FormValues) {
    const kit = checkKit();
    if (!kit) {
      document.getElementById("kit-summary")?.focus();
      return;
    }

    const honey = honeyRef.current?.value ?? "";
    const tooFast =
      mountedAtRef.current > 0 && Date.now() - mountedAtRef.current < MIN_FILL_MS;
    const sentShape: SentInquiry = {
      estimate: null,
      nextSteps: null,
      followUp: values.followUp as FollowUpMethod,
      callWindows: values.followUp === "call" ? values.callWindows ?? [] : [],
    };
    if (honey.trim() !== "" || tooFast) {
      // Report success and send nothing. See MIN_FILL_MS in contact-form.tsx.
      onSent(sentShape);
      return;
    }

    setStatus("loading");
    try {
      const res = await fetch(EPK_INQUIRY_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...values, selection: kit, _honey: honey }),
      });
      const body = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            error?: string;
            errors?: Record<string, string>;
            summary?: { estimate: Estimate; nextSteps: string[] } | null;
          }
        | null;

      if (res.ok && body?.ok) {
        track("Form Submit", { form: "epk-inquiry" });
        onSent({
          ...sentShape,
          estimate: body.summary?.estimate ?? null,
          nextSteps: body.summary?.nextSteps ?? null,
        });
        return;
      }

      if (res.status === 400 && body?.error === "invalid" && body.errors) {
        setStatus("idle");
        const failed = CONTACT_FIELDS.filter((field) => body.errors?.[field]);
        for (const field of failed) {
          setError(field as keyof FormValues, { type: "server", message: body.errors[field] });
        }
        if (body.errors.selection) onSelectionError(body.errors.selection);
        if (!focusFirstError(failed) && body.errors.selection) {
          document.getElementById("kit-summary")?.focus();
        }
        return;
      }

      setStatus(res.status === 429 ? "rate-limited" : "error");
    } catch {
      setStatus("error");
    }
  }

  // Contact errors stop RHF before onValid, so check the kit here too: both
  // sets of problems show at once instead of one after the other.
  function onInvalid(invalid: RhfErrors<FormValues>) {
    checkKit();
    focusFirstError(Object.keys(invalid));
  }

  const errorProps = (field: string) => {
    const id = `epk-${field}-error`;
    return {
      "aria-invalid": errors[field] ? true : undefined,
      "aria-describedby": errors[field] ? id : undefined,
    };
  };

  return (
    <FormProvider {...methods}>
      <form
        ref={formRef}
        method="post"
        onSubmit={methods.handleSubmit(onValid, onInvalid)}
        className="space-y-8"
        noValidate
      >
        <div className="grid gap-6 sm:grid-cols-2">
          <TextField id="epk-name" name="name" label={copy.nameLabel} required autoComplete="name" />
          <TextField id="epk-actName" name="actName" label={copy.actNameLabel} required autoComplete="organization" />
          <TextField id="epk-email" name="email" label={copy.emailLabel} type="email" required autoComplete="email" />
          <div>
            <TextField
              id="epk-phone"
              name="phone"
              label={copy.phoneLabel}
              type="tel"
              required={followUp === "call"}
              optional={followUp !== "call"}
              autoComplete="tel"
            />
            {followUp !== "call" ? <p className="t-fine -mt-1 text-xs">{copy.phoneHint}</p> : null}
          </div>
          <TextField
            id="epk-cityState"
            name="cityState"
            label={copy.cityStateLabel}
            required
            placeholder={copy.cityStatePlaceholder}
            autoComplete="address-level2"
          />
          <div className="space-y-2">
            <FieldLabel htmlFor="epk-performerType" required>
              {copy.performerTypeLabel}
            </FieldLabel>
            <select
              id="epk-performerType"
              required
              className={`${baseInputClass} [&>option]:bg-surface-tuxedo`}
              {...errorProps("performerType")}
              {...register("performerType")}
            >
              <option value="">{copy.performerTypePlaceholder}</option>
              {PERFORMER_TYPES.map((type) => (
                <option key={type} value={type}>
                  {copy.performerTypes[type]}
                </option>
              ))}
            </select>
            <FieldError id="epk-performerType-error" message={errors.performerType?.message} />
          </div>
        </div>

        <div className="grid gap-6 sm:grid-cols-2">
          <RadioGroup
            name="hasPhotos"
            legend={copy.hasPhotosLabel}
            options={[
              { value: "yes", label: copy.yesLabel },
              { value: "no", label: copy.noLabel },
            ]}
            error={errors.hasPhotos?.message}
            hint={
              hasPhotos === "no" ? (
                <a href="#epk-photos" className="underline underline-offset-4 transition-colors hover:text-accent-gold">
                  {copy.noPhotosHint}
                </a>
              ) : null
            }
          />
          <RadioGroup
            name="hasVideo"
            legend={copy.hasVideoLabel}
            options={[
              { value: "yes", label: copy.yesLabel },
              { value: "no", label: copy.noLabel },
            ]}
            error={errors.hasVideo?.message}
            hint={
              hasVideo === "no" ? (
                <a href="#epk-video" className="underline underline-offset-4 transition-colors hover:text-accent-gold">
                  {copy.noVideoHint}
                </a>
              ) : null
            }
          />
        </div>

        <TextField
          id="epk-link"
          name="link"
          label={copy.linkLabel}
          type="url"
          optional
          placeholder={copy.linkPlaceholder}
          autoComplete="url"
        />
        <TextAreaField
          id="epk-notes"
          name="notes"
          label={copy.notesLabel}
          optional
          rows={4}
          placeholder={copy.notesPlaceholder}
        />

        <RadioGroup
          name="followUp"
          legend={copy.followUpLabel}
          required
          options={[
            { value: "email", label: copy.followUpEmail },
            { value: "call", label: copy.followUpCall },
          ]}
          error={errors.followUp?.message}
        />

        {followUp === "call" ? (
          <fieldset
            className="space-y-3 border-l border-accent-gold pl-5"
            aria-describedby={errors.callWindows ? "epk-callWindows-error" : undefined}
          >
            <legend className="t-ui text-smoke">
              {copy.callWindowsLabel}
              <span aria-hidden className="ml-1 text-accent-gold">*</span>
            </legend>
            <div className="flex flex-col gap-3 pt-2">
              {epkConfig.callWindows.map((w) => (
                <label key={w.id} className="flex min-h-[44px] cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    value={w.id}
                    className="h-5 w-5 shrink-0 accent-accent-gold"
                    {...errorProps("callWindows")}
                    {...register("callWindows")}
                  />
                  <span className="t-body text-base">{w.label}</span>
                </label>
              ))}
            </div>
            <p className="t-fine text-sm">{epkConfig.callTimeZoneLabel}</p>
            {/*
              SCHEDULING LINK GOES HERE.
              A self-serve scheduler (a booking link or embed) belongs right
              under the call windows once one is chosen. Not integrated in this
              pass on purpose: windows are read from content/epk/index.json
              (config.callWindows) and we call within them.
            */}
            <FieldError id="epk-callWindows-error" message={errors.callWindows?.message} />
          </fieldset>
        ) : null}

        <div>
          <div className="flex gap-4">
            <input
              id="epk-consent"
              type="checkbox"
              required
              className="mt-1 h-5 w-5 shrink-0 accent-accent-gold"
              {...errorProps("consent")}
              {...register("consent")}
            />
            <label htmlFor="epk-consent" className="t-body cursor-pointer text-base">
              {copy.consentLabel}
              <span aria-hidden className="ml-1 text-accent-gold">*</span>
            </label>
          </div>
          <div className="mt-2 pl-9">
            <FieldError id="epk-consent-error" message={errors.consent?.message} />
          </div>
        </div>

        <input
          ref={honeyRef}
          type="text"
          name="_honey"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="absolute left-[-9999px] h-0 w-0 opacity-0"
        />

        <div className="flex flex-col items-stretch gap-4 md:flex-row md:flex-wrap md:items-center md:gap-x-6">
          <button
            type="submit"
            disabled={status === "loading"}
            className="group inline-flex h-12 w-full items-center justify-center gap-3 bg-accent-gold px-7 t-ui text-surface-tuxedo transition-colors hover:bg-surface-ivory disabled:opacity-50 md:w-auto md:justify-start"
          >
            {status === "loading" ? copy.sendingLabel : copy.submitLabel}
            <span aria-hidden className="transition-transform group-hover:translate-x-1">
              →
            </span>
          </button>
          {status === "rate-limited" ? (
            <p role="alert" className="text-sm text-accent-gold">
              {copy.rateLimitedText}
            </p>
          ) : null}
          {status === "error" ? (
            <p role="alert" className="text-sm text-accent-gold">
              {copy.errorText}{" "}
              <a href={`mailto:${site.contact.email}`} className="underline underline-offset-4">
                {site.contact.email}
              </a>
            </p>
          ) : null}
        </div>
      </form>
    </FormProvider>
  );
}

type RadioGroupProps = {
  name: "hasPhotos" | "hasVideo" | "followUp";
  legend: string;
  options: { value: string; label: string }[];
  error?: string;
  required?: boolean;
  hint?: ReactNode;
};

function RadioGroup({ name, legend, options, error, required = true, hint }: RadioGroupProps) {
  // Only ever rendered inside InquiryForm's FormProvider.
  const { register } = useFormContext<FormValues>();
  const errorId = `epk-${name}-error`;
  return (
    <fieldset aria-describedby={error ? errorId : undefined}>
      <legend className="t-ui text-smoke">
        {legend}
        {required ? <span aria-hidden className="ml-1 text-accent-gold">*</span> : null}
      </legend>
      <div className="mt-2 flex flex-wrap gap-x-8 gap-y-1">
        {options.map((opt) => (
          <label key={opt.value} className="flex min-h-[44px] cursor-pointer items-center gap-3">
            <input
              type="radio"
              value={opt.value}
              className="h-5 w-5 shrink-0 accent-accent-gold"
              {...register(name)}
            />
            <span className="t-body text-base">{opt.label}</span>
          </label>
        ))}
      </div>
      {hint ? <p className="t-body mt-2 text-sm">{hint}</p> : null}
      <FieldError id={errorId} message={error} />
    </fieldset>
  );
}
