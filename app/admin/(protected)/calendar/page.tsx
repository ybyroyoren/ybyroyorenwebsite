import Link from "next/link";
import { requireAdminSection } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { todayIsraelIso } from "@/lib/date";
import { MONTH_NAMES, monthKey, monthWeeks, parseMonth, shiftMonth } from "@/lib/calendar";
import { ChevronIcon } from "@/components/site/ChevronIcon";
import { categoryLabel } from "@/lib/kitchen/eventDossier";
import { ENTRY_KIND_LABEL, datesBetween, entryFromRow } from "@/lib/calendarEntries";
import { loadCalendars } from "@/lib/calendarsData";
import type { CalendarKind } from "@/lib/calendars";
import { getSyncStatus, scheduleCalendarSyncIfStale } from "@/lib/calendarSync";
import { MonthView, type CalItem } from "@/components/admin/calendar/MonthView";
import styles from "../../admin.module.css";
import cal from "./calendar.module.css";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const byTimeThenTitle = (a: CalItem, b: CalItem) =>
  (a.time || "99:99").localeCompare(b.time || "99:99") || a.title.localeCompare(b.title, "he");

export default async function AdminCalendarPage({ searchParams }: { searchParams: Promise<{ m?: string; d?: string }> }) {
  const { m, d } = await searchParams;
  const admin = await requireAdminSection("calendar");
  const isOwner = admin.role === "owner";

  // Keep the Google copy fresh whenever someone looks at the calendar (at most once every two minutes).
  scheduleCalendarSyncIfStale();

  const today = todayIsraelIso();
  const [ty, tm] = today.split("-").map(Number);
  const selected = d && ISO_DATE.test(d) ? d : null;
  const { year, month } = parseMonth(m ?? selected?.slice(0, 7)) ?? { year: ty, month: tm };
  const weeks = monthWeeks(year, month);
  const rangeStart = weeks[0][0].iso;
  const rangeEnd = weeks[weeks.length - 1][6].iso;

  const db = supabaseAdmin();
  const [{ data: events }, { data: undatedEvents }, { data: meals }, { data: availability }, { data: entryRows }, calendars] = await Promise.all([
    db
      .from("kl_events")
      .select("id, name, date, deal_status, gather_time, start_time, end_time, guest_count, event_type, location, category, category_other")
      .gte("date", rangeStart)
      .lte("date", rangeEnd),
    db.from("kl_events").select("id, name, deal_status, guest_count, category, category_other").is("date", null),
    db.from("meals").select("id, title, date, total_seats, status").gte("date", rangeStart).lte("date", rangeEnd),
    db.from("meal_availability").select("meal_id, taken_seats"),
    db.from("calendar_entries").select("*").lte("start_date", rangeEnd).gte("end_date", rangeStart),
    loadCalendars(),
  ]);

  const calendarId = (kind: CalendarKind) => calendars.find((c) => c.kind === kind)!.id;
  const calendarById = new Map(calendars.map((c) => [c.id, c]));
  const takenByMeal = new Map<string, number>((availability ?? []).map((a: { meal_id: string; taken_seats: number }) => [a.meal_id, a.taken_seats]));
  const eventHref = (id: string) => (isOwner ? `/admin/kitchen/events/${id}` : `/admin/kitchen/events/${id}/summary`);

  type EventRow = {
    id: string;
    name: string;
    date?: string | null;
    deal_status: string;
    gather_time?: string;
    start_time?: string;
    end_time?: string;
    guest_count: number;
    event_type?: string;
    location?: string;
    category: string;
    category_other: string;
  };
  const toItem = (e: EventRow): CalItem => {
    const cat = categoryLabel(e.category, e.category_other);
    const where = e.event_type === "offsite" ? (e.location ? `חוץ · ${e.location}` : "חוץ") : "אצלנו";
    const closed = e.deal_status === "closed";
    return {
      key: `e-${e.id}`,
      calendarId: calendarId(closed ? "events_closed" : "events_open"),
      date: e.date ?? "",
      time: e.start_time || e.gather_time || "",
      endTime: e.end_time || "",
      title: e.name,
      meta: [closed ? "אירוע סגור" : "עדיין לא סגור", cat, `${e.guest_count} סועדים`, e.date ? where : ""].filter(Boolean).join(" · "),
      href: eventHref(e.id),
      tentative: !closed,
    };
  };

  const items: CalItem[] = [
    ...((events ?? []) as EventRow[]).map(toItem),
    ...(meals ?? []).map((meal: { id: string; title: string; date: string; total_seats: number; status: string }): CalItem => ({
      key: `m-${meal.id}`,
      calendarId: calendarId("meals"),
      date: meal.date,
      time: "",
      endTime: "",
      title: `🍽 ${meal.title}`,
      meta: `ארוחה פתוחה · ${takenByMeal.get(meal.id) ?? 0}/${meal.total_seats} מקומות${meal.status === "closed" ? " · נסגרה" : ""}`,
      href: "/admin/meals",
      done: meal.status === "closed",
    })),
  ];

  // Hand-made entries: one item per day they cover.
  for (const row of entryRows ?? []) {
    const entry = entryFromRow(row);
    const calendar = calendarById.get(entry.calendarId) ?? calendarById.get(calendarId("general"))!;
    for (const day of datesBetween(entry.startDate, entry.endDate)) {
      if (day < rangeStart || day > rangeEnd) continue;
      items.push({
        key: `n-${entry.id}-${day}`,
        calendarId: calendar.id,
        date: day,
        time: entry.startTime,
        endTime: entry.endTime,
        title: `${entry.kind === "blocked" ? "⛔ " : entry.kind === "note" ? "📝 " : ""}${entry.title}`,
        meta: [calendar.name, entry.kind === "meeting" ? "" : ENTRY_KIND_LABEL[entry.kind], entry.location, entry.details].filter(Boolean).join(" · "),
        href: `/admin/calendar/entry?id=${entry.id}`,
        blocked: entry.kind === "blocked" && calendar.kind !== "personal",
      });
    }
  }
  items.sort(byTimeThenTitle);
  const undated = ((undatedEvents ?? []) as EventRow[]).map(toItem);

  const prev = shiftMonth(year, month, -1);
  const next = shiftMonth(year, month, 1);
  const key = monthKey(year, month);
  const thisMonth = monthKey(ty, tm);
  const initialDay = selected?.startsWith(key) ? selected : key === thisMonth ? today : `${key}-01`;
  const status = isOwner ? await getSyncStatus() : null;

  return (
    <>
      <h1 className={cal.pageTitle}>לוח שנה</h1>

      <div className={cal.toolbar}>
        <Link className={cal.navBtn} href={`/admin/calendar?m=${monthKey(prev.year, prev.month)}`} aria-label="החודש הקודם">
          <ChevronIcon dir="prev" />
        </Link>
        <h2 className={cal.monthTitle}>
          {MONTH_NAMES[month - 1]} {year}
        </h2>
        <Link className={cal.navBtn} href={`/admin/calendar?m=${monthKey(next.year, next.month)}`} aria-label="החודש הבא">
          <ChevronIcon dir="next" />
        </Link>
        {key !== thisMonth && (
          <Link className={styles.btnSecondary} href="/admin/calendar">
            חזרה להיום
          </Link>
        )}
        <form className={cal.jump} method="get">
          <input type="month" name="m" defaultValue={key} aria-label="קפיצה לחודש" />
          <button type="submit" className={styles.btnSecondary}>
            מעבר
          </button>
        </form>
      </div>

      {status?.lastError && (
        <p className={styles.error}>
          הסנכרון האחרון עם Google נתקל בבעיה. <Link href="/admin/calendar/settings">לפרטים</Link>
        </p>
      )}

      {undated.length > 0 && (
        <>
          <p className={styles.muted} style={{ margin: "0 0 8px" }}>
            תיקי אירוע בלי תאריך עדיין ({undated.length}):
          </p>
          <div className={cal.undated}>
            {undated.map((u) => (
              <Link key={u.key} href={u.href} className={cal.undatedItem}>
                <b>{u.title}</b> · {u.meta}
              </Link>
            ))}
          </div>
        </>
      )}

      <MonthView
        key={key}
        month={key}
        label={`${MONTH_NAMES[month - 1]} ${year}`}
        weeks={weeks}
        items={items}
        calendars={calendars.map(({ id, name, color }) => ({ id, name, color }))}
        today={today}
        initialDay={initialDay}
        canAddEvent={isOwner}
      />

      {isOwner && (
        <p className={cal.settingsLink}>
          <Link className={styles.btnSecondary} href="/admin/calendar/settings">
            הגדרות יומנים וסנכרון
          </Link>
        </p>
      )}
    </>
  );
}
