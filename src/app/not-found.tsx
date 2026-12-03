import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <section className="flex min-h-[56dvh] items-center justify-center px-4" aria-labelledby="missing-heading">
      <div className="panel w-full max-w-sm space-y-3 px-5 py-7 text-center">
        <span className="mx-auto grid size-11 place-items-center rounded-xl bg-accent text-primary"><SearchX className="size-5" aria-hidden /></span>
        <h1 id="missing-heading" className="text-xl font-semibold">Not found</h1>
        <p className="text-sm text-muted-foreground">That page or record doesn&apos;t exist, or it has been archived.</p>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Back to dashboard
        </Link>
      </div>
    </section>
  );
}
