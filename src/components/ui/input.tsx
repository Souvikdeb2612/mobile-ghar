import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const inputClass =
  "block h-11 w-full min-w-0 max-w-full rounded-lg border border-input bg-card px-3 text-base transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive md:text-sm";

export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return <input type={type} className={cn(inputClass, type === "file" && "file-input flex h-auto min-h-11 py-1.5", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(inputClass, "h-auto min-h-20 py-2", className)} {...props} />;
}

/** Native select: best on phones (system picker) and works with plain form posts. */
export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(inputClass, "native-select pr-9", className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("block text-sm leading-snug font-medium", className)} {...props} />;
}
