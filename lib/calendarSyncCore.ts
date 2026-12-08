import { createHash } from "node:crypto";
import type { CalendarEntry, EntryKind } from "@/lib/calendarEntries";
import type { CalendarInfo, CalendarKind } from "@/lib/calendars";
import { DEAL_STATUS_LABEL, categoryLabel, serviceStyleLabel } from "@/lib/kitchen/eventDossier";
import { GoogleError, type GoogleEvent, type GoogleEventBody, type GoogleTime } from "@/lib/googleCalendar";

// Two-way sync between the site and several Google calendars. The database and Google are passed in, so the logic
// can be exercised against fakes (see lib/calendarSync.ts for the real ones).
//  - Private events (the event files) and open meals are written to their calendars: the site is the source of
//    truth, so an outside edit of those copies is overwritten at the next sync.
//  - Entries (meetings, notes, blocked dates, personal schedules) are two-way, including which calendar they are in.
//  - Repeating Google events arrive as one entry per date.
// Everything the site creates gets a fixed Google event id derived from its own id, so a repeated or overlapping
// sync can never create duplicates.

const TZ = "Asia/Jerusalem";
/** How far back and ahead Google is read. */
const READ_BACK_DAYS = 90;
const READ_AHEAD_DAYS = 400;
/** A copy missing from the list only counts as deleted when its date is safely inside what was read. */
const SAFE_MARGIN_DAYS = 10;

export type EntityType = "event" | "meal" | "entry";

export interface Link {
  id: string;
  entity_type: EntityType;
  entity_id: string;
  google_event_id: string;
  /** "" = the general calendar. */
  google_calendar_id: string;
  content_hash: string;
  google_updated: string;
}

export interface MealRow {
  id: string;
  title: string;
  date: string;
  total_seats: number;
  taken: number;
}

export interface SyncStore {
  /** Everything that should exist in Google. Must throw rather than return a partial list. */
  loadItems(): Promise<{ events: Record<string, unknown>[]; meals: MealRow[]; entries: CalendarEntry[] }>;
  loadLinks(): Promise<Link[]>;
  insertEntry(values: Omit<CalendarEntry, "id">): Promise<CalendarEntry | null>;
  updateEntry(entry: CalendarEntry): Promise<void>;
  deleteEntry(id: string): Promise<void>;
  /** Returns null when the link already exists (another run got there first). */
  insertLink(link: Omit<Link, "id">): Promise<Link | null>;
  updateLink(id: string, patch: Partial<Omit<Link, "id">>): Promise<void>;
  deleteLink(id: string): Promise<void>;
}

export interface SyncGoogle {
  list(calendarId: string, timeMin: string, timeMax: string): Promise<{ events: GoogleEvent[]; accessRole: string }>;
  get(calendarId: string, id: string): Promise<GoogleEvent>;
  insert(calendarId: string, id: string, body: GoogleEventBody): Promise<GoogleEvent>;
  patch(calendarId: string, id: string, body: Partial<GoogleEventBody>): Promise<GoogleEvent>;
  move(calendarId: string, id: string, destination: string): Promise<GoogleEvent>;
  remove(calendarId: string, id: string): Promise<void>;
}

export interface SyncContext {
  store: SyncStore;
  google: SyncGoogle;
  calendars: CalendarInfo[];
  /** Google id of the general calendar: where everything goes that has no calendar of its own. */
  generalId: string;
  siteUrl: string;
  today: string;
}

export interface SyncReport {
  ok: boolean;
  created: number;
  updated: number;
  deleted: number;
  imported: number;
  appliedFromGoogle: number;
  errors: string[];
}

export const emptyReport = (): SyncReport => ({ ok: true, created: 0, updated: 0, deleted: 0, imported: 0, appliedFromGoogle: 0, errors: [] });

const hashOf = (body: GoogleEventBody) => createHash("sha1").update(JSON.stringify(body)).digest("hex");
export const googleIdFor = (type: EntityType, id: string) => createHash("sha1").update(`yby:${type}:${id}`).digest("hex");
const message = (e: unknown) => (e instanceof Error ? e.message : "שגיאה");
const gone = (e: unknown) => e instanceof GoogleError && (e.status === 404 || e.status === 410);

// ---------- date helpers (YYYY-MM-DD / HH:MM strings; no timezone surprises) ----------

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function plusMinutes(date: string, time: string, minutes: number): { date: string; time: string } {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const dayShift = Math.floor(total / 1440);
  const rest = ((total % 1440) + 1440) % 1440;
  return { date: addDays(date, dayShift), time: `${String(Math.floor(rest / 60)).padStart(2, "0")}:${String(rest % 60).padStart(2, "0")}` };
}

const local = (date: string, time: string): GoogleTime => ({ dateTime: `${date}T${time}:00`, timeZone: TZ });

/** The Google start/end for a day (or range of days), all-day or with times. */
export function whenFor(startDate: string, endDate: string, startTime: string, endTime: string): { start: GoogleTime; end: GoogleTime } {
  if (!startTime) return { start: { date: startDate }, end: { date: addDays(endDate || startDate, 1) } };
  let end = { date: endDate || startDate, time: endTime };
  if (!endTime) end = plusMinutes(startDate, startTime, 120);
  else if (end.date === startDate && endTime <= startTime) end = { date: addDays(startDate, 1), time: endTime };
  return { start: local(startDate, startTime), end: local(end.date, end.time) };
}

function israelParts(iso: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

/** A Google event's days and times, as this site stores them. */
export function parseWhen(ev: Pick<GoogleEvent, "start" | "end">): Pick<CalendarEntry, "startDate" | "endDate" | "startTime" | "endTime"> {
  if (ev.start.date) {
    const startDate = ev.start.date;
    let endDate = ev.end?.date ? addDays(ev.end.date, -1) : startDate;
    if (endDate < startDate) endDate = startDate;
    return { startDate, endDate, startTime: "", endTime: "" };
  }
  const s = israelParts(ev.start.dateTime!);
  const e = ev.end?.dateTime ? israelParts(ev.end.dateTime) : null;
  return { startDate: s.date, endDate: e && e.date >= s.date ? e.date : s.date, startTime: s.time, endTime: e?.time ?? "" };
}

// ---------- what should exist in Google ----------

const PREFIX: Record<EntryKind, string> = { meeting: "", note: "📝 ", blocked: "⛔ " };

export function entryBody(entry: CalendarEntry): GoogleEventBody {
  return {
    summary: `${PREFIX[entry.kind]}${entry.title}`,
    description: entry.details || undefined,
    location: entry.location || undefined,
    ...whenFor(entry.startDate, entry.endDate, entry.startTime, entry.endTime),
    extendedProperties: { private: { ybyType: "entry", ybyId: entry.id } },
  };
}

function eventBody(r: Record<string, unknown>, siteUrl: string): GoogleEventBody {
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const date = s("date");
  const startTime = s("start_time") || s("gather_time");
  const closed = r.deal_status !== "open";
  const staff = Array.isArray(r.staff) ? (r.staff as { name?: string }[]).map((m) => m.name).filter(Boolean) : [];
  const cat = categoryLabel(s("category"), s("category_other"));
  const times = [s("gather_time") && `התכנסות ${s("gather_time")}`, s("start_time") && `התחלה ${s("start_time")}`, s("end_time") && `סיום ${s("end_time")}`].filter(Boolean);
  const lines = [
    `סטטוס: ${DEAL_STATUS_LABEL[closed ? "closed" : "open"]}`,
    cat && `סוג: ${cat}`,
    serviceStyleLabel(s("service_style")) && `הגשה: ${serviceStyleLabel(s("service_style"))}`,
    `סועדים: ${Number(r.guest_count ?? 0)}${Number(r.kids_count ?? 0) > 0 ? ` (מתוכם ${r.kids_count} ילדים)` : ""}`,
    times.length > 0 && `שעות: ${times.join(" · ")}`,
    (s("client_name") || s("client_phone")) && `איש קשר: ${[s("client_name"), s("client_phone")].filter(Boolean).join(" · ")}`,
    staff.length > 0 && `צוות: ${staff.join(", ")}`,
    s("notes") && `הערות: ${s("notes")}`,
    `תיק האירוע: ${siteUrl}/admin/kitchen/events/${r.id}`,
  ].filter(Boolean) as string[];
  const offsite = r.event_type === "offsite";
  return {
    summary: `${s("name")}${closed ? "" : " (לא סגור)"}`,
    description: lines.join("\n"),
    location: offsite ? [s("venue_name"), s("location")].filter(Boolean).join(", ") || undefined : undefined,
    ...whenFor(date, date, startTime, s("end_time")),
    extendedProperties: { private: { ybyType: "event", ybyId: String(r.id) } },
  };
}

function mealBody(m: MealRow, siteUrl: string): GoogleEventBody {
  return {
    summary: `🍽 ${m.title}`,
    description: `ארוחה פתוחה · ${m.taken}/${m.total_seats} מקומות\n${siteUrl}/admin/meals`,
    start: { date: m.date },
    end: { date: addDays(m.date, 1) },
    extendedProperties: { private: { ybyType: "meal", ybyId: m.id } },
  };
}

/** The fingerprint the single-calendar version stored for an entry (its body then also carried a colour). */
export function firstVersionHash(entry: CalendarEntry): string {
  const { summary, description, location, start, end, extendedProperties } = entryBody(entry);
  const colorId = { meeting: "7", note: "8", blocked: "11" }[entry.kind];
  return hashOf({ summary, description, location, start, end, colorId, extendedProperties });
}

/** Google's version of an entry's text and dates, laid over what the site has. */
function fromGoogle(current: CalendarEntry, ev: GoogleEvent): CalendarEntry {
  const prefix = PREFIX[current.kind];
  const summary = ev.summary ?? "";
  return {
    ...current,
    title: (prefix && summary.startsWith(prefix) ? summary.slice(prefix.length) : summary).trim() || current.title,
    details: ev.description ?? "",
    location: ev.location ?? "",
    ...parseWhen(ev),
  };
}

// ---------- run ----------

/** Pulls Google's changes into the site, then writes the site's items to Google. */
export async function runSync(ctx: SyncContext, report: SyncReport = emptyReport()): Promise<SyncReport> {
  const { store, google, calendars, generalId, siteUrl, today } = ctx;

  const byRowId = new Map(calendars.map((c) => [c.id, c]));
  const kindTarget = (kind: CalendarKind) => calendars.find((c) => c.kind === kind)?.googleId || generalId;
  const rowIdFor = (googleId: string) => {
    const found = calendars.find((c) => c.googleId === googleId) ?? (googleId === generalId ? calendars.find((c) => c.kind === "general") : undefined);
    // a fixed calendar without a database row yet has its kind as id, which is not something an entry can point at
    return found && found.id !== found.kind ? found.id : "";
  };
  const nameOf = (googleId: string) =>
    (calendars.find((c) => c.googleId === googleId) ?? calendars.find((c) => c.kind === "general"))?.name ?? googleId;
  const configured = [...new Set([generalId, ...calendars.map((c) => c.googleId)].filter(Boolean))];

  // 1. Read every calendar. One that cannot be read is left completely alone this time.
  const listed = new Map<string, Map<string, GoogleEvent>>();
  const unreadable = new Set<string>();
  const readOnly = new Set<string>();
  const timeMin = `${addDays(today, -READ_BACK_DAYS)}T00:00:00Z`;
  const timeMax = `${addDays(today, READ_AHEAD_DAYS)}T00:00:00Z`;
  for (const calendarId of configured) {
    try {
      const res = await google.list(calendarId, timeMin, timeMax);
      listed.set(calendarId, new Map(res.events.filter((e) => e.status !== "cancelled").map((e) => [e.id, e])));
      if (res.accessRole && res.accessRole !== "writer" && res.accessRole !== "owner") {
        readOnly.add(calendarId);
        report.errors.push(`${nameOf(calendarId)}: לחשבון השירות אין הרשאת עריכה ביומן`);
      }
    } catch (e) {
      unreadable.add(calendarId);
      report.errors.push(`${nameOf(calendarId)}: ${message(e)}`);
    }
  }

  const loaded = await store.loadItems();
  const events = new Map(loaded.events.map((r) => [String(r.id), r]));
  const meals = new Map(loaded.meals.map((m) => [m.id, m]));
  const entries = new Map(loaded.entries.map((e) => [e.id, e]));
  const links = await store.loadLinks();

  const calendarOf = (l: Link) => l.google_calendar_id || generalId;
  const keyOf = (type: string, id: string) => `${type}:${id}`;
  const exists = (type: string, id: string) => (type === "entry" ? entries.has(id) : type === "event" ? events.has(id) : meals.has(id));
  const datesOf = (l: Link): [string, string] => {
    if (l.entity_type === "entry") {
      const e = entries.get(l.entity_id)!;
      return [e.startDate, e.endDate];
    }
    const date = l.entity_type === "event" ? String(events.get(l.entity_id)?.date ?? "") : (meals.get(l.entity_id)?.date ?? "");
    return [date, date];
  };
  const insideRead = (l: Link) => {
    const [start, end] = datesOf(l);
    return end >= addDays(today, -(READ_BACK_DAYS - SAFE_MARGIN_DAYS)) && start <= addDays(today, READ_AHEAD_DAYS - SAFE_MARGIN_DAYS);
  };
  const dropLink = async (l: Link) => {
    await store.deleteLink(l.id);
    links.splice(links.indexOf(l), 1);
  };
  const saveLink = async (l: Link, patch: Partial<Omit<Link, "id">>) => {
    Object.assign(l, patch);
    await store.updateLink(l.id, patch);
  };

  /** Takes an outside change: entries copy it, events and meals will be written back over it. */
  const absorb = async (link: Link, ev: GoogleEvent) => {
    if (link.entity_type !== "entry") {
      await saveLink(link, { content_hash: "", google_updated: ev.updated ?? "" });
      return;
    }
    const next = fromGoogle(entries.get(link.entity_id)!, ev);
    await store.updateEntry(next);
    entries.set(next.id, next);
    await saveLink(link, { content_hash: hashOf(entryBody(next)), google_updated: ev.updated ?? "" });
    report.appliedFromGoogle++;
  };

  // 2. What happened in Google to the things we already know.
  const tracked = new Set(links.map((l) => l.google_event_id));
  for (const link of [...links]) {
    if (!exists(link.entity_type, link.entity_id)) continue; // gone from the site: removed from Google below
    const calendarId = calendarOf(link);
    const found = listed.get(calendarId)?.get(link.google_event_id);
    if (found) {
      if ((found.updated ?? "") !== link.google_updated) await absorb(link, found);
      continue;
    }
    if (!listed.has(calendarId)) continue;

    const moved = [...listed].find(([id, list]) => id !== calendarId && list.has(link.google_event_id));
    if (moved) {
      const [destination, list] = moved;
      await saveLink(link, { google_calendar_id: destination });
      if (link.entity_type === "entry") {
        entries.set(link.entity_id, { ...entries.get(link.entity_id)!, calendarId: rowIdFor(destination) });
      }
      await absorb(link, list.get(link.google_event_id)!);
      continue;
    }
    if (!insideRead(link)) continue;

    let current: GoogleEvent | null = null;
    try {
      current = await google.get(calendarId, link.google_event_id);
    } catch (e) {
      if (!gone(e)) {
        report.errors.push(`${nameOf(calendarId)}: ${message(e)}`);
        continue;
      }
    }
    const becameSeries = link.entity_type === "entry" && !!current?.recurrence && current.status !== "cancelled";
    if (!current || current.status === "cancelled" || becameSeries) {
      // Deleted in Google (or turned into a repeating event, whose dates are imported below). Events and meals
      // belong to the site, so only their link goes and the copy is written again.
      if (link.entity_type === "entry") {
        await store.deleteEntry(link.entity_id);
        entries.delete(link.entity_id);
        report.appliedFromGoogle++;
      }
      await dropLink(link);
    } else if ((current.updated ?? "") !== link.google_updated) {
      await absorb(link, current);
    }
  }

  // 3. Things in Google that the site does not know yet.
  const linkedItems = new Set(links.map((l) => keyOf(l.entity_type, l.entity_id)));
  for (const [calendarId, list] of listed) {
    for (const ev of list.values()) {
      if (tracked.has(ev.id) || !ev.start || !ev.end) continue;
      const ours = ev.extendedProperties?.private;
      if (ours?.ybyType === "event" || ours?.ybyType === "meal" || (ours?.ybyType === "entry" && !ev.recurringEventId)) {
        const type = ours.ybyType as EntityType;
        const id = ours.ybyId ?? "";
        if (!exists(type, id)) continue;
        if (!linkedItems.has(keyOf(type, id))) {
          // our own copy that lost its link: take it back instead of making a second one
          const link = await store.insertLink({
            entity_type: type,
            entity_id: id,
            google_event_id: ev.id,
            google_calendar_id: calendarId,
            content_hash: "",
            google_updated: ev.updated ?? "",
          });
          if (link) links.push(link);
          linkedItems.add(keyOf(type, id));
          tracked.add(ev.id);
          continue;
        }
        if (type !== "entry") continue; // a hand-made copy of an event or meal
      }

      const summary = (ev.summary ?? "").trim();
      const kind: EntryKind = summary.startsWith(PREFIX.blocked.trim()) ? "blocked" : summary.startsWith(PREFIX.note.trim()) ? "note" : "meeting";
      const entry = await store.insertEntry({
        kind,
        title: (kind === "meeting" ? summary : summary.slice(PREFIX[kind].trim().length).trim()) || "(ללא כותרת)",
        details: ev.description ?? "",
        location: ev.location ?? "",
        ...parseWhen(ev),
        source: "google",
        calendarId: rowIdFor(calendarId),
      });
      if (!entry) continue;
      const link = await store.insertLink({
        entity_type: "entry",
        entity_id: entry.id,
        google_event_id: ev.id,
        google_calendar_id: calendarId,
        content_hash: hashOf(entryBody(entry)),
        google_updated: ev.updated ?? "",
      });
      if (!link) {
        await store.deleteEntry(entry.id); // another run imported it first
        continue;
      }
      // The writing step must see this link, or it would write a second copy of the event to Google.
      entries.set(entry.id, entry);
      links.push(link);
      tracked.add(ev.id);
      report.imported++;
    }
  }

  // 4. Write the site's items to their calendars.
  const desired: { type: EntityType; id: string; target: string; body: GoogleEventBody }[] = [
    ...[...events.values()]
      .filter((r) => r.date)
      .map((r) => ({
        type: "event" as const,
        id: String(r.id),
        target: kindTarget(r.deal_status === "open" ? "events_open" : "events_closed"),
        body: eventBody(r, siteUrl),
      })),
    ...[...meals.values()].map((m) => ({ type: "meal" as const, id: m.id, target: kindTarget("meals"), body: mealBody(m, siteUrl) })),
    ...[...entries.values()].map((e) => ({
      type: "entry" as const,
      id: e.id,
      target: byRowId.get(e.calendarId)?.googleId || generalId,
      body: entryBody(e),
    })),
  ];

  const linkByItem = new Map(links.map((l) => [keyOf(l.entity_type, l.entity_id), l]));
  const wanted = new Set<string>();
  for (const item of desired) {
    const key = keyOf(item.type, item.id);
    wanted.add(key);
    const link = linkByItem.get(key);
    const { target, body } = item;
    if (!target || unreadable.has(target) || readOnly.has(target)) continue;
    if (link && unreadable.has(calendarOf(link))) continue;
    const hash = hashOf(body);
    if (link && calendarOf(link) === target && link.content_hash === hash) continue;

    // Something typed straight into Google and not changed since: only our bookkeeping is out of date, so the
    // person's event is not rewritten.
    const own = item.type === "entry" ? entries.get(item.id)! : null;
    if (link && own?.source === "google" && calendarOf(link) === target && link.content_hash === firstVersionHash(own)) {
      await saveLink(link, { content_hash: hash });
      continue;
    }

    const fresh = googleIdFor(item.type, item.id);
    // colorId null removes the per-event colour, so each calendar's own colour shows.
    const full: GoogleEventBody = { ...body, colorId: null, status: "confirmed" };
    const insertFresh = async () => {
      try {
        return await google.insert(target, fresh, body);
      } catch (e) {
        // the id exists already (an earlier run, or a deleted event): take it over
        if (e instanceof GoogleError && e.status === 409) return google.patch(target, fresh, full);
        throw e;
      }
    };

    try {
      let eventId = fresh;
      let result: GoogleEvent;
      if (!link) {
        result = await insertFresh();
      } else if (calendarOf(link) === target) {
        eventId = link.google_event_id;
        try {
          result = await google.patch(target, eventId, full);
        } catch (e) {
          if (!gone(e)) throw e;
          eventId = fresh;
          result = await insertFresh();
        }
      } else {
        const from = calendarOf(link);
        let moved = false;
        try {
          await google.move(from, link.google_event_id, target);
          moved = true;
        } catch {
          // some events cannot be moved (a single date of a repeating one): copy it and remove the original
        }
        if (moved) {
          eventId = link.google_event_id;
          await saveLink(link, { google_calendar_id: target, content_hash: "" });
          result = await google.patch(target, eventId, full);
        } else {
          result = await insertFresh();
          try {
            await google.remove(from, link.google_event_id);
          } catch (e) {
            report.errors.push(`${nameOf(from)}: ${message(e)}`);
          }
        }
      }
      const values = { google_event_id: eventId, google_calendar_id: target, content_hash: hash, google_updated: result.updated ?? "" };
      if (link) {
        await saveLink(link, values);
        report.updated++;
      } else {
        await store.insertLink({ entity_type: item.type, entity_id: item.id, ...values });
        report.created++;
      }
    } catch (e) {
      report.errors.push(`${body.summary}: ${message(e)}`);
    }
  }

  // 5. Gone from the site (deleted, or its date was removed): remove the Google copy.
  for (const link of [...links]) {
    if (wanted.has(keyOf(link.entity_type, link.entity_id))) continue;
    const calendarId = calendarOf(link);
    if (unreadable.has(calendarId)) continue;
    try {
      await google.remove(calendarId, link.google_event_id);
      await dropLink(link);
      report.deleted++;
    } catch (e) {
      if (!configured.includes(calendarId)) await dropLink(link); // a calendar we no longer use
      else report.errors.push(`מחיקה: ${message(e)}`);
    }
  }

  report.ok = report.errors.length === 0;
  return report;
}
