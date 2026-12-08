import "server-only";
import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getSettings, saveSettings } from "@/lib/integrationSettings";
import { entryFromRow, type CalendarEntry } from "@/lib/calendarEntries";
import { loadCalendars } from "@/lib/calendarsData";
import { todayIsraelIso } from "@/lib/date";
import { emptyReport, runSync, type Link, type SyncReport, type SyncStore } from "@/lib/calendarSyncCore";
import { deleteEvent, getEvent, insertEvent, listEvents, loadGoogleConfig, moveEvent, patchEvent } from "@/lib/googleCalendar";

// Connects the sync logic (lib/calendarSyncCore.ts) to the real database and Google, and decides when it runs.

export type { SyncReport };

const STATE_NAMES = ["GCAL_LAST_SYNC", "GCAL_LAST_ERROR", "GCAL_LAST_SUMMARY"] as const;
const PAGE = 1000;

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Every row of a table: the database returns at most 1000 at a time, and a cut-off list would look like deletions. */
async function allRows(table: string, columns = "*"): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin()
      .from(table)
      .select(columns)
      .order(table === "meal_availability" ? "meal_id" : "id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data ?? []).length < PAGE) return rows;
  }
}

const entryColumns = (e: Omit<CalendarEntry, "id">) => ({
  kind: e.kind,
  title: e.title,
  details: e.details,
  location: e.location,
  start_date: e.startDate,
  end_date: e.endDate,
  start_time: e.startTime,
  end_time: e.endTime,
  source: e.source,
  calendar_id: e.calendarId || null,
});

function databaseStore(): SyncStore {
  const db = supabaseAdmin();
  const check = (error: { message: string } | null) => {
    if (error) throw new Error(error.message);
  };
  return {
    async loadItems() {
      const [events, meals, availability, entries] = await Promise.all([
        allRows("kl_events"),
        allRows("meals", "id, title, date, total_seats"),
        allRows("meal_availability", "meal_id, taken_seats"),
        allRows("calendar_entries"),
      ]);
      const taken = new Map(availability.map((a) => [String(a.meal_id), Number(a.taken_seats)]));
      return {
        events,
        meals: meals.map((m) => ({
          id: String(m.id),
          title: String(m.title),
          date: String(m.date),
          total_seats: Number(m.total_seats),
          taken: taken.get(String(m.id)) ?? 0,
        })),
        entries: entries.map(entryFromRow),
      };
    },
    async loadLinks() {
      return (await allRows("calendar_sync_links")) as unknown as Link[];
    },
    async insertEntry(values) {
      const { data } = await db.from("calendar_entries").insert(entryColumns(values)).select("*").single();
      return data ? entryFromRow(data) : null;
    },
    async updateEntry(entry) {
      check((await db.from("calendar_entries").update(entryColumns(entry)).eq("id", entry.id)).error);
    },
    async deleteEntry(id) {
      check((await db.from("calendar_entries").delete().eq("id", id)).error);
    },
    async insertLink(link) {
      const { data, error } = await db.from("calendar_sync_links").insert(link).select("*").single();
      return error ? null : (data as Link);
    },
    async updateLink(id, patch) {
      check((await db.from("calendar_sync_links").update(patch).eq("id", id)).error);
    },
    async deleteLink(id) {
      check((await db.from("calendar_sync_links").delete().eq("id", id)).error);
    },
  };
}

async function readState(): Promise<Record<(typeof STATE_NAMES)[number], string>> {
  let saved: Record<string, string> = {};
  try {
    saved = await getSettings([...STATE_NAMES]);
  } catch {
    // table missing: behave as never synced
  }
  return Object.fromEntries(STATE_NAMES.map((n) => [n, saved[n] ?? ""])) as Record<(typeof STATE_NAMES)[number], string>;
}

export async function getSyncStatus(): Promise<{ lastSync: string; lastError: string; lastSummary: string }> {
  const s = await readState();
  return { lastSync: s.GCAL_LAST_SYNC, lastError: s.GCAL_LAST_ERROR, lastSummary: s.GCAL_LAST_SUMMARY };
}

// A local dev server shares the real database and Google calendars, and would write localhost links into them,
// so it never syncs.
const syncOff = () => process.env.NODE_ENV === "development";

let inflight: Promise<SyncReport | null> | null = null;

/** Pulls Google's changes, then pushes the site's. Returns null when Google isn't connected. Never throws. */
export function syncCalendar(): Promise<SyncReport | null> {
  if (syncOff()) return Promise.resolve({ ...emptyReport(), ok: false, errors: ["הסנכרון כבוי בסביבת פיתוח"] });
  if (inflight) return inflight;
  inflight = run().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function run(): Promise<SyncReport | null> {
  const { config, legacyCalendarId } = await loadGoogleConfig();
  if (!config) return null;
  const calendars = await loadCalendars();
  const generalId = calendars.find((c) => c.kind === "general")?.googleId || legacyCalendarId;
  if (!generalId) return null;

  const report = emptyReport();
  try {
    await saveSettings({ GCAL_LAST_SYNC: new Date().toISOString() }); // also keeps other requests from starting at the same moment
    await runSync(
      {
        store: databaseStore(),
        google: {
          list: (calendarId, timeMin, timeMax) => listEvents(config, calendarId, timeMin, timeMax),
          get: (calendarId, id) => getEvent(config, calendarId, id),
          insert: (calendarId, id, body) => insertEvent(config, calendarId, id, body),
          patch: (calendarId, id, body) => patchEvent(config, calendarId, id, body),
          move: (calendarId, id, destination) => moveEvent(config, calendarId, id, destination),
          remove: (calendarId, id) => deleteEvent(config, calendarId, id),
        },
        calendars,
        generalId,
        siteUrl: siteUrl(),
        today: todayIsraelIso(),
      },
      report
    );
  } catch (e) {
    report.errors.push(e instanceof Error ? e.message : "שגיאה לא ידועה");
  }
  report.ok = report.errors.length === 0;
  const summary = `נוספו ${report.created}, עודכנו ${report.updated}, נמחקו ${report.deleted}, יובאו מגוגל ${report.imported}, שונו לפי גוגל ${report.appliedFromGoogle}`;
  try {
    await saveSettings({ GCAL_LAST_SUMMARY: summary, GCAL_LAST_ERROR: report.errors.slice(0, 3).join(" | ") });
  } catch {
    // status is best effort
  }
  if (!report.ok) console.error("[calendar-sync]", report.errors);
  return report;
}

/** Runs a sync after the current response has been sent. Safe to call from any admin change. */
export function scheduleCalendarSync(): void {
  if (syncOff()) return;
  try {
    after(async () => {
      await syncCalendar();
    });
  } catch {
    // called outside a request: nothing to schedule
  }
}

/** Like scheduleCalendarSync, but only when the last sync is older than `maxAgeSeconds`. */
export function scheduleCalendarSyncIfStale(maxAgeSeconds = 120): void {
  if (syncOff()) return;
  try {
    after(async () => {
      const state = await readState();
      const last = state.GCAL_LAST_SYNC ? Date.parse(state.GCAL_LAST_SYNC) : 0;
      if (Date.now() - last < maxAgeSeconds * 1000) return;
      await syncCalendar();
    });
  } catch {
    // outside a request
  }
}
