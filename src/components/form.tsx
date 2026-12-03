"use client";

import { createContext, useActionState, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { FormState } from "@/server/action";

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

const FormStateContext = createContext<FormState>(null);

export function useFormState() {
  return useContext(FormStateContext);
}

/**
 * A form posting to a server action. Shows the action's message, field errors
 * next to fields, and keeps typed values when the action fails.
 */
export function ActionForm({
  action,
  children,
  className,
  successToast,
  resetOnSuccess,
  ...props
}: Omit<ComponentProps<"form">, "action"> & { action: Action; successToast?: string; resetOnSuccess?: boolean }) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && successToast) toast.success(state.message ?? successToast);
    if (state?.ok && resetOnSuccess) ref.current?.reset();
  }, [state, successToast, resetOnSuccess]);
  return (
    <FormStateContext value={state}>
      <form ref={ref} action={formAction} className={cn("space-y-4", className)} noValidate {...props}>
        {state && !state.ok && state.message && <Alert tone="danger">{state.message}</Alert>}
        {state?.ok && state.message && !successToast && <Alert tone="success">{state.message}</Alert>}
        {children}
      </form>
    </FormStateContext>
  );
}

export function SubmitButton({ children, pendingText, disabled, ...props }: ComponentProps<typeof Button> & { pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <Button {...props} type="submit" disabled={pending || disabled} aria-busy={pending}>
      {pending ? <><LoaderCircle className="motion-safe:animate-spin" aria-hidden />{pendingText ?? "Saving…"}</> : children}
    </Button>
  );
}

function useField(name: string) {
  const state = useFormState();
  const error = state?.fieldErrors?.[name];
  const submitted = state?.values?.[name];
  return { error, submitted, hasSubmission: Boolean(state?.values) };
}

function FieldShell({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

type TextFieldProps = Omit<ComponentProps<"input">, "name" | "defaultValue"> & {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  defaultValue?: string | number | null;
  wrapperClassName?: string;
};

function PasswordInput({ className, ...props }: ComponentProps<"input">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={visible ? "text" : "password"} className={cn("pr-12", className)} />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={visible ? "Hide password" : "Show password"}
        aria-controls={props.id}
        onClick={() => setVisible((shown) => !shown)}
        className="absolute top-0.5 right-0.5 text-muted-foreground"
      >
        {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
    </div>
  );
}

export function TextField({ name, label, hint, defaultValue, wrapperClassName, ...props }: TextFieldProps) {
  const id = useId();
  const { error, submitted, hasSubmission } = useField(name);
  const value = hasSubmission && props.type !== "password" ? (submitted ?? "") : (defaultValue ?? "");
  const Field = props.type === "password" ? PasswordInput : Input;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={wrapperClassName}>
      <Field
        key={String(value)}
        id={id}
        name={name}
        defaultValue={props.type === "password" ? undefined : String(value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        {...props}
      />
    </FieldShell>
  );
}

export function TextareaField({
  name,
  label,
  hint,
  defaultValue,
  wrapperClassName,
  ...props
}: Omit<ComponentProps<"textarea">, "name" | "defaultValue"> & {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  defaultValue?: string | null;
  wrapperClassName?: string;
}) {
  const id = useId();
  const { error, submitted, hasSubmission } = useField(name);
  const value = hasSubmission ? (submitted ?? "") : (defaultValue ?? "");
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={wrapperClassName}>
      <Textarea key={value} id={id} name={name} defaultValue={value} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} {...props} />
    </FieldShell>
  );
}

export function SelectField({
  name,
  label,
  hint,
  options,
  defaultValue,
  placeholder,
  wrapperClassName,
  ...props
}: Omit<ComponentProps<"select">, "name" | "defaultValue"> & {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  options: Array<{ value: string | number; label: string }>;
  defaultValue?: string | number | null;
  placeholder?: string;
  wrapperClassName?: string;
}) {
  const id = useId();
  const { error, submitted, hasSubmission } = useField(name);
  const value = hasSubmission ? (submitted ?? "") : String(defaultValue ?? "");
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} className={wrapperClassName}>
      <NativeSelect key={value} id={id} name={name} defaultValue={value} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} {...props}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    </FieldShell>
  );
}

export function CheckboxField({
  name,
  label,
  hint,
  defaultChecked,
  ...props
}: Omit<ComponentProps<"input">, "name" | "type" | "defaultChecked"> & {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  defaultChecked?: boolean;
}) {
  const id = useId();
  const { error, submitted, hasSubmission } = useField(name);
  const checked = hasSubmission ? submitted === "on" : Boolean(defaultChecked);
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-3">
        <input
          key={String(checked)}
          id={id}
          type="checkbox"
          name={name}
          defaultChecked={checked}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
          {...props}
        />
        <div className="space-y-0.5">
          <label htmlFor={id} className="text-sm font-medium">
            {label}
          </label>
          {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {error && <p id={`${id}-error`} className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** A one-button form (archive, send reminder…) with an optional confirmation prompt. */
export function ActionButton({
  action,
  children,
  confirm,
  hidden,
  variant = "outline",
  size = "default",
  pendingText,
  className,
  successToast,
}: {
  action: Action;
  children: ReactNode;
  confirm?: string;
  hidden?: Record<string, string | number>;
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
  pendingText?: string;
  className?: string;
  successToast?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  useEffect(() => {
    if (!state) return;
    if (state.ok) toast.success(state.message ?? successToast ?? "Done.");
    else toast.error(state.message ?? "That didn't work.");
  }, [state, successToast]);
  return (
    <form
      action={formAction}
      className={cn("inline", className)}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <SubmitButton variant={variant} size={size} pendingText={pendingText ?? "Working…"}>
        {children}
      </SubmitButton>
    </form>
  );
}
