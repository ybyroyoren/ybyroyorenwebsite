"use server";

import { revalidatePath } from "next/cache";
import { parsePermissions, requireOwner } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { logAdminEvent } from "@/lib/audit";

type Role = "owner" | "staff";

/** The role and permission checkboxes of the team forms. Owners get everything, so no list is kept for them. */
function readAccess(formData: FormData): { role: Role; permissions: string[] } | null {
  const role = String(formData.get("role") ?? "");
  if (role !== "owner" && role !== "staff") return null;
  return { role, permissions: role === "owner" ? [] : parsePermissions(formData.getAll("permissions")) };
}

export async function createTeamMember(
  _prevState: { error: string | null },
  formData: FormData
): Promise<{ error: string | null }> {
  const admin = await requireOwner();
  if (!admin) return { error: null };
  const db = supabaseAdmin();

  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const access = readAccess(formData);

  if (!email) return { error: "נא להזין אימייל" };
  if (password.length < 8) return { error: "הסיסמה חייבת להכיל לפחות 8 תווים" };
  if (!access) return { error: "סוג משתמש לא תקין" };
  const { role, permissions } = access;

  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) {
    return { error: error?.message ?? "יצירת המשתמש נכשלה" };
  }

  const { error: profileError } = await db.from("admin_profiles").insert({ id: data.user.id, role, permissions });
  if (profileError) {
    await db.auth.admin.deleteUser(data.user.id);
    return { error: profileError.message };
  }

  await logAdminEvent("create", { entityType: "team", entityLabel: email, changes: { role: [null, role], permissions: [null, permissions] } });
  revalidatePath("/admin/team");
  return { error: null };
}

export async function updateTeamMemberAccess(formData: FormData): Promise<void> {
  const admin = await requireOwner();
  if (!admin) return;
  const db = supabaseAdmin();

  const id = String(formData.get("id") ?? "");
  const access = readAccess(formData);
  if (!id || !access || id === admin.id) return;
  const { role, permissions } = access;

  const { data: member } = await db.auth.admin.getUserById(id);
  const { data: previous } = await db.from("admin_profiles").select("role, permissions").eq("id", id).maybeSingle();
  await db.from("admin_profiles").update({ role, permissions }).eq("id", id);
  await logAdminEvent("update", {
    entityType: "team",
    entityId: id,
    entityLabel: member?.user?.email ?? id,
    changes: { role: [previous?.role ?? null, role], permissions: [previous?.permissions ?? null, permissions] },
  });
  revalidatePath("/admin/team");
}

export async function revokeTeamMember(formData: FormData): Promise<void> {
  const admin = await requireOwner();
  if (!admin) return;
  const db = supabaseAdmin();

  const id = String(formData.get("id") ?? "");
  if (!id || id === admin.id) return;

  const { data: member } = await db.auth.admin.getUserById(id);
  await db.from("admin_profiles").delete().eq("id", id);
  await db.auth.admin.deleteUser(id);
  await logAdminEvent("delete", { entityType: "team", entityId: id, entityLabel: member?.user?.email ?? id });
  revalidatePath("/admin/team");
}
