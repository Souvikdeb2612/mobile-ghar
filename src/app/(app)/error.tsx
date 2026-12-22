"use client";

import { Alert } from "@/components/ui/alert";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="panel mx-auto mt-5 max-w-lg space-y-4 p-5 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">This page couldn&apos;t load</h1>
      <Alert tone="danger">
        Something went wrong while loading it. Try again; if you&apos;re on mobile data, check the connection. If it keeps happening, tell the admin.
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button onClick={reset}>Try again</Button>
        <Link href="/" className={buttonVariants({ variant: "ghost" })}>
          Go to dashboard
        </Link>
      </div>
    </div>
  );
}
