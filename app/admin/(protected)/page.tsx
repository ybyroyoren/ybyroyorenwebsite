import { redirect } from "next/navigation";
import { accessibleSections, requireAdmin } from "@/lib/admin-auth";

const SECTION_PATH: Record<string, string> = {
  products: "/admin/products",
  media: "/admin/media",
  about_team: "/admin/about-team",
  coupons: "/admin/coupons",
  orders: "/admin/orders",
  pickup_rules: "/admin/pickup-rules",
  meals: "/admin/meals",
  open_payments: "/admin/open-payments",
  outside_payments: "/admin/outside-payments",
  events: "/admin/events",
  messages: "/admin/messages",
  kitchen_ledger: "/admin/kitchen",
  calendar: "/admin/calendar",
  team: "/admin/team",
};

export default async function AdminHomePage() {
  const admin = await requireAdmin();
  const [firstSection] = accessibleSections(admin);
  redirect(firstSection ? SECTION_PATH[firstSection] : "/admin/login");
}
