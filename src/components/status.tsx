import { Badge } from "@/components/ui/badge";

const MESSAGE_STATUS: Record<string, { label: string; tone: "neutral" | "teal" | "success" | "warning" | "danger" }> = {
  queued: { label: "Waiting to send", tone: "neutral" },
  sent: { label: "Sent", tone: "teal" },
  delivered: { label: "Delivered", tone: "success" },
  read: { label: "Read", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  skipped: { label: "Not sent", tone: "warning" },
};

const SKIP_REASONS: Record<string, string> = {
  dry_run: "Dry run",
  not_allowlisted: "Not on test allowlist",
  opted_out: "Opted out",
  not_opted_in: "Not opted in",
  no_reminder_consent: "No reminder consent",
  archived: "Archived",
  plan_closed: "Plan closed",
  plan_archived: "Plan archived",
  already_paid: "Already paid",
  past_due: "Due date passed",
  campaign_cancelled: "Offer cancelled",
};

export function MessageStatus({ status, reason }: { status: string; reason?: string | null }) {
  const s = MESSAGE_STATUS[status] ?? { label: status, tone: "neutral" as const };
  const detail = status === "skipped" && reason ? (SKIP_REASONS[reason] ?? reason) : null;
  return (
    <Badge tone={s.tone}>
      {s.label}
      {detail ? `: ${detail}` : ""}
    </Badge>
  );
}

const VOUCHER_STATUS = {
  active: { label: "Active", tone: "success" },
  redeemed: { label: "Used", tone: "teal" },
  expired: { label: "Expired", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "danger" },
} as const;

export function VoucherStatus({ status }: { status: keyof typeof VOUCHER_STATUS }) {
  const s = VOUCHER_STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function DueBadge({ nextDueDate, today, status }: { nextDueDate: string | null; today: string; status: string }) {
  if (status === "closed") return <Badge tone="neutral">Closed</Badge>;
  if (!nextDueDate) return <Badge tone="success">Fully paid</Badge>;
  if (nextDueDate < today) return <Badge tone="danger">Overdue</Badge>;
  if (nextDueDate === today) return <Badge tone="warning">Due today</Badge>;
  return <Badge tone="teal">Active</Badge>;
}
