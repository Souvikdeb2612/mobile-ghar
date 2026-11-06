"use client";

import { ActionForm, SubmitButton, TextField } from "@/components/form";
import { signIn } from "./actions";

export function SignInForm({ next }: { next?: string }) {
  return (
    <ActionForm action={signIn}>
      <input type="hidden" name="next" value={next ?? "/"} />
      <TextField name="username" label="Username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus />
      <TextField name="password" label="Password" type="password" autoComplete="current-password" required />
      <SubmitButton className="w-full" size="lg" pendingText="Signing in…">
        Sign in
      </SubmitButton>
    </ActionForm>
  );
}
