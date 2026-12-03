import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <section className="flex min-h-[56dvh] items-center justify-center px-4" aria-labelledby="forbidden-heading">
      <div className="panel w-full max-w-sm space-y-3 px-5 py-7 text-center">
        <span className="mx-auto grid size-11 place-items-center rounded-xl bg-accent text-primary"><LockKeyhole className="size-5" aria-hidden /></span>
        <h1 id="forbidden-heading" className="text-xl font-semibold">Admin only</h1>
        <p className="text-sm text-muted-foreground">This page is for the admin. If you need it, ask the proprietor.</p>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Back to dashboard
        </Link>
      </div>
    </section>
  );
}
