"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="panel mx-auto mt-5 max-w-lg space-y-4 p-5 sm:p-6">
      <h1 className="text-xl font-semibold tracking-tight">This page couldn&apos;t load</h1>
      <Alert tone="danger">
        Check your internet connection and try again. If it keeps happening, tell the admin.
      </Alert>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
