"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, SECTION_ROLES } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { entryToRow } from "@/lib/calendarEntries";
import { saveSettings } from "@/lib/integrationSettings";
import { listEvents, loadGoogleConfig } from "@/lib/googleCalendar";
import { CALENDAR_COLORS, FIXED_KINDS, PERSONAL_COLORS } from "@/lib/calendars";
import { loadCalendars } from "@/lib/calendarsData";
import { scheduleCalendarSync, syncCalendar } from "@/lib/calendarSync";

async function requireCalendarUser() {
  const admin = await requireAdmin();
  if (!SECTION_ROLES.calendar.includes(admin.role)) redirect("/admin");
  return admin;
}

async function requireOwner() {
  const admin = await requireAdmin();
  if (admin.role !== "owner") redirect("/admin/calendar");
  return admin;
}

const monthOf = (date: string) => date.slice(0, 7);

// ---------- meetings, notes and blocked dates ----------

export async function saveCalendarEntry(formData: FormData): Promise<void> {
  await requireCalendarUser();
  const id = String(formData.get("id") ?? "");
  const input = Object.fromEntries([...formData.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
  const result = entryToRow(input);
  const back = id ? `/admin/calendar/entry?id=${id}` : `/admin/calendar/entry?date=${encodeURIComponent(String(input.startDate ?? ""))}&kind=${encodeURIComponent(String(input.kind ?? "meeting"))}`;
  if ("error" in result) redirect(`${back}&error=${encodeURIComponent(result.error)}`);

  const db = supabaseAdmin();
  if (id) {
    const { error } = await db.from("calendar_entries").update(result.row).eq("id", id);
    if (error) redirect(`${back}&error=${encodeURIComponent("שמירה נכשלה")}`);
  } else {
    const { error } = await db.from("calendar_entries").insert(result.row);
    if (error) redirect(`${back}&error=${encodeURIComponent("שמירה נכשלה")}`);
  }
  revalidatePath("/admin/calendar");
  scheduleCalendarSync();
  redirect(`/admin/calendar?m=${monthOf(String(result.row.start_date))}&d=${String(result.row.start_date)}`);
}

export async function deleteCalendarEntry(formData: FormData): Promise<void> {
  await requireCalendarUser();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await supabaseAdmin().from("calendar_entries").delete().eq("id", id);
  revalidatePath("/admin/calendar");
  scheduleCalendarSync(); // the sync notices the missing entry and removes its Google copy
  redirect("/admin/calendar");
}

// ---------- calendars and the Google connection (owner only) ----------

const SETTINGS = "/admin/calendar/settings";
const done = (flash: string, msg = "") => `${SETTINGS}?google=${flash}${msg ? `&msg=${encodeURIComponent(msg.slice(0, 600))}` : ""}`;
const colorOr = (value: string, fallback: string) => (CALENDAR_COLORS.some((c) => c.value === value) ? value : fallback);
const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

/** Saves the Google id and colour of every calendar (and the names of the personal ones). */
export async function saveCalendars(formData: FormData): Promise<void> {
  await requireOwner();
  const calendars = await loadCalendars();
  const rows = calendars.map((c) => ({
    calendar: c,
    name: c.kind === "personal" ? text(formData, `name:${c.id}`) || c.name : "",
    // an empty general id would disconnect everything, so it is kept
    googleId: text(formData, `gid:${c.id}`) || (c.kind === "general" ? c.googleId : ""),
    color: colorOr(text(formData, `color:${c.id}`), c.color),
  }));

  const ids = rows.map((r) => r.googleId).filter(Boolean);
  if (new Set(ids).size !== ids.length) redirect(done("duplicate"));

  const db = supabaseAdmin();
  // Empty the changed ids first, so two calendars can swap ids without tripping over the "unique" rule.
  for (const r of rows) {
    if (r.googleId !== r.calendar.googleId && r.calendar.id !== r.calendar.kind) {
      await db.from("calendars").update({ google_calendar_id: "" }).eq("id", r.calendar.id);
    }
  }
  for (const r of rows) {
    const values = { name: r.name, google_calendar_id: r.googleId, color: r.color };
    const exists = r.calendar.id !== r.calendar.kind;
    const { error } = exists
      ? await db.from("calendars").update(values).eq("id", r.calendar.id)
      : await db.from("calendars").insert({ ...values, kind: r.calendar.kind, sort: FIXED_KINDS.indexOf(r.calendar.kind as (typeof FIXED_KINDS)[number]) + 1 });
    if (error) redirect(done("failed"));
  }
  const general = rows.find((r) => r.calendar.kind === "general");
  if (general?.googleId) await saveSettings({ GOOGLE_CALENDAR_ID: general.googleId });

  revalidatePath("/admin/calendar", "layout");
  scheduleCalendarSync();
  redirect(done("saved"));
}

export async function addPersonalCalendar(formData: FormData): Promise<void> {
  await requireOwner();
  const name = text(formData, "name");
  const googleId = text(formData, "googleId");
  if (!name || !googleId) redirect(done("incomplete"));
  const calendars = await loadCalendars();
  if (calendars.some((c) => c.googleId === googleId)) redirect(done("duplicate"));
  const personal = calendars.filter((c) => c.kind === "personal");
  const { error } = await supabaseAdmin()
    .from("calendars")
    .insert({
      kind: "personal",
      name,
      google_calendar_id: googleId,
      color: colorOr(text(formData, "color"), PERSONAL_COLORS[personal.length % PERSONAL_COLORS.length]),
      sort: 10 + personal.length,
    });
  if (error) redirect(done("failed"));
  revalidatePath("/admin/calendar", "layout");
  scheduleCalendarSync();
  redirect(done("added"));
}

/** Disconnects a personal calendar: its items leave the site, and stay as they are in Google. */
export async function removePersonalCalendar(formData: FormData): Promise<void> {
  await requireOwner();
  const id = text(formData, "id");
  const db = supabaseAdmin();
  const { data: row } = await db.from("calendars").select("id, kind").eq("id", id).maybeSingle();
  if (!row || row.kind !== "personal") redirect(done("failed"));

  // The links go first, so the sync never reads this as "deleted on the site" and removes them from Google.
  for (;;) {
    const { data: entries, error } = await db.from("calendar_entries").select("id").eq("calendar_id", id).limit(100);
    if (error) redirect(done("failed"));
    if (!entries || entries.length === 0) break;
    const ids = entries.map((e: { id: string }) => e.id);
    const links = await db.from("calendar_sync_links").delete().eq("entity_type", "entry").in("entity_id", ids);
    if (links.error) redirect(done("failed"));
    const removed = await db.from("calendar_entries").delete().in("id", ids);
    if (removed.error) redirect(done("failed"));
  }
  await db.from("calendars").delete().eq("id", id);
  revalidatePath("/admin/calendar", "layout");
  redirect(done("removed"));
}

/** Saves the service-account key. It is never shown back. */
export async function saveServiceKey(formData: FormData): Promise<void> {
  await requireOwner();
  const key = text(formData, "key");
  try {
    const parsed = JSON.parse(key) as { client_email?: string; private_key?: string };
    if (!parsed.client_email || !parsed.private_key) throw new Error("missing");
  } catch {
    redirect(done("badkey"));
  }
  const { error } = await saveSettings({ GOOGLE_SERVICE_ACCOUNT_JSON: key });
  redirect(done(error ? "failed" : "saved"));
}

/** Tries every configured calendar and says which ones the service account can write to. */
export async function testGoogleConnection(): Promise<void> {
  await requireOwner();
  const { config, problem } = await loadGoogleConfig();
  if (!config) redirect(done("missing", problem ?? ""));
  const calendars = (await loadCalendars()).filter((c) => c.googleId);
  if (calendars.length === 0) redirect(done("missing"));

  const now = Date.now();
  const lines: string[] = [];
  let allFine = true;
  for (const c of calendars) {
    try {
      const res = await listEvents(config, c.googleId, new Date(now).toISOString(), new Date(now + 86_400_000).toISOString());
      const canWrite = res.accessRole === "writer" || res.accessRole === "owner";
      if (!canWrite) allFine = false;
      lines.push(`${canWrite ? "✓" : "✗"} ${c.name}${canWrite ? "" : ": אין הרשאת עריכה"}`);
    } catch (e) {
      allFine = false;
      const status = e && typeof e === "object" && "status" in e ? Number((e as { status: number }).status) : 0;
      lines.push(`✗ ${c.name}: ${status === 404 ? "לא נמצא (בדקו את המזהה ואת השיתוף עם חשבון השירות)" : e instanceof Error ? e.message : "שגיאה"}`);
    }
  }
  redirect(done(allFine ? "ok" : "error", lines.join("\n")));
}

export async function syncCalendarNow(): Promise<void> {
  await requireOwner();
  const report = await syncCalendar();
  revalidatePath("/admin/calendar", "layout");
  if (!report) redirect(done("missing"));
  redirect(done(report.ok ? "synced" : "syncerror", report.ok ? "" : report.errors.slice(0, 3).join("\n")));
}

/** Stops syncing by removing the key. Calendar ids and links are kept, so reconnecting continues where it stopped. */
export async function disconnectGoogle(): Promise<void> {
  await requireOwner();
  await saveSettings({ GOOGLE_SERVICE_ACCOUNT_JSON: "", GCAL_LAST_ERROR: "" });
  revalidatePath("/admin/calendar", "layout");
  redirect(done("disconnected"));
}
