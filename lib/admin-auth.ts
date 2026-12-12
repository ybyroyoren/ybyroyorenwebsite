import "server-only";
import { redirect } from "next/navigation";
import { supabaseServerAuth } from "@/lib/supabase/serverAuth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { parsePermissions, type Permission } from "@/lib/permissions";
export { PERMISSIONS, parsePermissions, type Permission } from "@/lib/permissions";

export interface AdminUser {
  id: string;
  email: string;
  /** "owner" can do everything; anyone else is "staff" and gets exactly the permissions listed below. */
  role: "owner" | "staff";
  permissions: Permission[];
}

export function can(admin: Pick<AdminUser, "role" | "permissions">, permission: Permission): boolean {
  return admin.role === "owner" || admin.permissions.includes(permission);
}

function toAdminUser(id: string, email: string | undefined, profile: { role: string; permissions?: unknown }): AdminUser {
  return {
    id,
    email: email ?? "",
    role: profile.role === "owner" ? "owner" : "staff",
    permissions: parsePermissions(profile.permissions),
  };
}

/** Like requireAdmin(), but returns null instead of redirecting. */
export async function getAdminOrNull(): Promise<AdminUser | null> {
  try {
    const auth = await supabaseServerAuth();
    const {
      data: { user },
    } = await auth.auth.getUser();
    if (!user) return null;
    const { data: profile } = await supabaseAdmin().from("admin_profiles").select("role, permissions").eq("id", user.id).maybeSingle();
    return profile ? toAdminUser(user.id, user.email, profile) : null;
  } catch {
    return null;
  }
}

/** Redirects to /admin/login if there's no session or no admin_profiles row. */
export async function requireAdmin(): Promise<AdminUser> {
  const auth = await supabaseServerAuth();
  const {
    data: { user },
  } = await auth.auth.getUser();

  if (!user) redirect("/admin/login");

  const db = supabaseAdmin();
  const { data: profile } = await db
    .from("admin_profiles")
    .select("role, permissions")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile) redirect("/admin/login");

  return toAdminUser(user.id, user.email, profile);
}

/**
 * Which permission opens which section ("owner" = the owner only). The order here also doubles as the
 * priority list `/admin` uses to pick a landing page.
 */
export type AdminSection =
  | "products"
  | "media"
  | "about_team"
  | "coupons"
  | "orders"
  | "pickup_rules"
  | "meals"
  | "open_payments"
  | "outside_payments"
  | "events"
  | "messages"
  | "team"
  | "kitchen_ledger"
  | "calendar"
  | "notifications"
  | "analytics"
  | "logs";

export const SECTION_ACCESS: Record<AdminSection, Permission | "owner"> = {
  products: "shop_admin",
  media: "content",
  about_team: "content",
  coupons: "shop_admin",
  orders: "shop_orders",
  pickup_rules: "shop_admin",
  meals: "meals",
  open_payments: "meals",
  outside_payments: "owner",
  events: "calendar",
  messages: "owner",
  team: "owner",
  kitchen_ledger: "calendar",
  calendar: "calendar",
  notifications: "owner",
  analytics: "owner",
  logs: "owner",
};

export function canAccessSection(admin: Pick<AdminUser, "role" | "permissions">, section: AdminSection): boolean {
  const need = SECTION_ACCESS[section];
  return need === "owner" ? admin.role === "owner" : can(admin, need);
}

export function accessibleSections(admin: Pick<AdminUser, "role" | "permissions">): AdminSection[] {
  return (Object.keys(SECTION_ACCESS) as AdminSection[]).filter((section) => canAccessSection(admin, section));
}

/** Like requireAdmin(), but also redirects to /admin if this person can't see the section. */
export async function requireAdminSection(section: AdminSection): Promise<AdminUser> {
  const admin = await requireAdmin();
  if (!canAccessSection(admin, section)) redirect("/admin");
  return admin;
}

/** For actions and API routes: the signed-in admin if they hold the permission, otherwise null. */
export async function requirePermission(permission: Permission): Promise<AdminUser | null> {
  const admin = await requireAdmin();
  return can(admin, permission) ? admin : null;
}

/** For actions and API routes that only the owner may use. */
export async function requireOwner(): Promise<AdminUser | null> {
  const admin = await requireAdmin();
  return admin.role === "owner" ? admin : null;
}
