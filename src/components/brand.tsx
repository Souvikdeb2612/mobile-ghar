import { ScanLine, Smartphone, Ticket, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";

export function Brand({ className, inverse }: { className?: string; inverse?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", inverse ? "bg-white/12 text-white" : "bg-primary text-primary-foreground")}>
        <Smartphone className="size-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-base leading-tight font-bold tracking-tight">Mobile Ghar</span>
        <span className={cn("mt-0.5 block text-xs", inverse ? "text-white/75" : "text-muted-foreground")}>Ambikapatty, Silchar</span>
      </span>
    </span>
  );
}

export function DeviceArt({ className }: { className?: string }) {
  return (
    <div className={cn("device-art", className)} aria-hidden="true">
      <div className="device-art-phone"><ScanLine className="size-11" strokeWidth={1.2} /></div>
      <span className="device-art-token"><UserRound className="size-5" strokeWidth={1.5} /></span>
      <span className="device-art-token"><Ticket className="size-5" strokeWidth={1.5} /></span>
    </div>
  );
}

export function PersonAvatar({ name, className }: { name: string; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? "").join("").toLocaleUpperCase("en-IN");
  return (
    <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground", className)}>
      {initials || <UserRound className="size-4" />}
    </span>
  );
}
