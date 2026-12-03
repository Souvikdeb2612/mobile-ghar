import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div role="status" className="space-y-5">
      <span className="sr-only">Loading page</span>
      <div className="space-y-2">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-4 w-56 max-w-full" />
      </div>
      <div className="panel space-y-4 p-4 sm:p-5">
        <Skeleton className="h-11 max-w-md" />
        <div className="space-y-3 border-t pt-4">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      </div>
    </div>
  );
}
