/** Main navigation. Plain data, so server components can filter it by role. */
export type NavItem = {
  href: string;
  label: string;
  icon: "LayoutDashboard" | "Users" | "CalendarClock" | "Gift" | "MessageCircle" | "History" | "Upload" | "Settings" | "ChartNoAxesCombined" | "Boxes";
  adminOnly?: boolean;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Dashboard", icon: "LayoutDashboard" },
  { href: "/irongmara", label: "Sales billing", icon: "Boxes" },
  { href: "/customers", label: "Customers", icon: "Users" },
  { href: "/emis", label: "EMI Care", icon: "CalendarClock" },
  { href: "/rewards", label: "Rewards", icon: "Gift" },
  { href: "/messages", label: "Messages", icon: "MessageCircle" },
  { href: "/reports", label: "Reports", icon: "ChartNoAxesCombined", adminOnly: true },
  { href: "/stock", label: "Stock", icon: "Boxes", adminOnly: true },
  { href: "/company-ledger", label: "Company ledger", icon: "ChartNoAxesCombined", adminOnly: true },
  { href: "/activity", label: "Activity", icon: "History", adminOnly: true },
  { href: "/imports", label: "Imports", icon: "Upload", adminOnly: true },
  { href: "/settings", label: "Settings", icon: "Settings", adminOnly: true },
];
