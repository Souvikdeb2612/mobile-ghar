"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg space-y-4 py-10">
      <Alert tone="danger" title="This page couldn't load">
        Check your internet connection and try again. If it keeps happening, tell the admin.
      </Alert>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
