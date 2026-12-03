import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand, DeviceArt } from "@/components/brand";
import { getSessionUser } from "@/server/session";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  if (await getSessionUser()) redirect("/");
  const { next } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-7xl items-center justify-center px-4 py-8 sm:px-8">
      <div className="panel grid w-full max-w-[65rem] overflow-hidden lg:min-h-[36rem] lg:grid-cols-[1fr_1fr]">
        <div className="counter-panel sign-in-art relative isolate hidden overflow-hidden p-9 text-white lg:flex lg:flex-col lg:justify-between">
          <Brand inverse />
          <DeviceArt />
          <p className="relative max-w-60 text-[1.75rem] leading-tight font-semibold tracking-tight text-white">
            Customers, EMIs and rewards
          </p>
        </div>
        <section aria-labelledby="sign-in-heading" className="flex items-center justify-center px-5 py-8 sm:px-10 sm:py-12">
          <div className="w-full max-w-sm">
            <div className="mb-7 lg:hidden"><Brand /></div>
            <h1 id="sign-in-heading" className="text-[2rem] leading-tight font-semibold tracking-tight">Sign in</h1>
            <p className="mt-1.5 mb-6 text-sm leading-relaxed text-muted-foreground">Use your Mobile Ghar staff or admin account.</p>
            <SignInForm next={typeof next === "string" ? next : undefined} />
            <p className="mt-6 border-t pt-4 text-sm text-muted-foreground">Forgot your password? Ask the admin to reset it.</p>
          </div>
        </section>
      </div>
    </main>
  );
}
