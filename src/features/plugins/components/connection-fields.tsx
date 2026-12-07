"use client";

import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type Ref, useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/**
 * Shared fields for the connection dialogs. A field shows its error once it
 * was left (blur) or once it holds a value; the error is announced
 * (`role="alert"` on FieldError) and tied to the input with
 * `aria-describedby`. While a form submits, its inputs are `readOnly` (not
 * `disabled`) so the focused input keeps the focus.
 */

export const SECRET_HINT = "Encrypted at rest, never shown again";

/**
 * Opt-outs for write-only inputs: no autocomplete, autocorrect or spell
 * check, and password managers told not to offer or save the value.
 */
export const NO_AUTOFILL_PROPS = {
  autoComplete: "off",
  autoCapitalize: "off",
  autoCorrect: "off",
  spellCheck: false,
  "data-lpignore": "true",
  "data-1p-ignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

/**
 * Secret inputs: the same opt-outs, but `autocomplete="new-password"`, the
 * value browsers honour to never fill in a saved password (many ignore "off"
 * on password fields).
 */
export const SECRET_INPUT_PROPS = {
  ...NO_AUTOFILL_PROPS,
  autoComplete: "new-password",
} as const;

/** Server errors arrive as readable messages through `requestJson`. */
export function readableError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function useTouched() {
  const [touched, setTouched] = useState(false);
  return {
    touched,
    touch: () => setTouched(true),
    reset: () => setTouched(false),
  };
}

export function TextField({
  label,
  value,
  onChange,
  error,
  description,
  placeholder,
  disabled,
  readOnly,
  type = "text",
  inputMode,
  autoFocus,
  inputRef,
  showErrorWhenFilled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The validator's message (or null); shown once touched. */
  error: string | null;
  description?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Set while submitting: the value is frozen but the input keeps focus. */
  readOnly?: boolean;
  type?: "text" | "url";
  inputMode?: "text" | "url";
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** Show the error as soon as the field holds a value (not only on blur). */
  showErrorWhenFilled?: boolean;
}) {
  const id = useId();
  const { touched, touch } = useTouched();
  const visibleError =
    error && (touched || (showErrorWhenFilled && value !== "")) ? error : null;
  const describedBy =
    [
      description ? `${id}-description` : null,
      visibleError ? `${id}-error` : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <Field data-invalid={visibleError ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        ref={inputRef}
        id={id}
        type={type}
        inputMode={inputMode}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={visibleError ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        onBlur={touch}
      />
      {description && (
        <FieldDescription id={`${id}-description`}>
          {description}
        </FieldDescription>
      )}
      {visibleError && (
        <FieldError id={`${id}-error`}>{visibleError}</FieldError>
      )}
    </Field>
  );
}

/**
 * The write-only credential input: `type="password"`, no visibility toggle,
 * autocomplete off and password-manager opt-outs. The value lives only in the
 * owning dialog's local state.
 */
export function SecretField({
  label = "Credential",
  value,
  onChange,
  error,
  disabled,
  readOnly,
  autoFocus,
  inputRef,
  name = "plugin-credential",
  description = SECRET_HINT,
  placeholder = "API key or token",
  flagEmpty = false,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  disabled?: boolean;
  /** Set while submitting: the value is frozen but the input keeps focus. */
  readOnly?: boolean;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  name?: string;
  description?: string;
  placeholder?: string;
  /** Also flag an empty value once the field was left. */
  flagEmpty?: boolean;
}) {
  const id = useId();
  const { touched, touch } = useTouched();
  // An empty credential only disables Save (no error just for tabbing past),
  // unless the form needs one (custom MCP with a header name).
  const visibleError =
    error && (value !== "" || (flagEmpty && touched)) ? error : null;
  const describedBy = [`${id}-description`, visibleError ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <Field data-invalid={visibleError ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        ref={inputRef}
        id={id}
        name={name}
        type="password"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        autoFocus={autoFocus}
        {...SECRET_INPUT_PROPS}
        aria-invalid={visibleError ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        onBlur={touch}
      />
      <FieldDescription id={`${id}-description`}>
        {description}
      </FieldDescription>
      {visibleError && (
        <FieldError id={`${id}-error`}>{visibleError}</FieldError>
      )}
    </Field>
  );
}

/** A failed request's readable message (never contains what was typed). */
export function FormErrorAlert({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }
  return (
    <Alert variant="destructive">
      <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
