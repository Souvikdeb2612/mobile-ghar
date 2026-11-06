import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/session";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  if (await getSessionUser()) redirect("/");
  const { next } = await searchParams;
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Mobile Ghar</p>
          <h1 className="text-2xl font-semibold">Sign in</h1>
          <p className="text-sm text-muted-foreground">Customers, EMIs and rewards</p>
        </div>
        <div className="rounded-xl border bg-card p-5 shadow-xs">
          <SignInForm next={typeof next === "string" ? next : undefined} />
        </div>
        <p className="text-center text-xs text-muted-foreground">Forgot your password? Ask the admin to reset it.</p>
      </div>
    </main>
  );
}
