"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { WEEKDAYS_LONG, WEEKDAYS_SHORT, weekdayOf, type CalendarDay } from "@/lib/calendar";
import { textOn } from "@/lib/calendars";
import styles from "@/app/admin/admin.module.css";
import cal from "@/app/admin/(protected)/calendar/calendar.module.css";

export interface CalItem {
  key: string;
  calendarId: string;
  date: string;
  time: string;
  endTime: string;
  title: string;
  meta: string;
  href: string;
  /** a private event that is not closed yet */
  tentative?: boolean;
  /** a meal that is already over */
  done?: boolean;
  /** the whole business is not working that day */
  blocked?: boolean;
}

interface CalendarChip {
  id: string;
  name: string;
  color: string;
}

// Which calendars are switched off is remembered on this device.
const HIDDEN_KEY = "yby-calendars-hidden";
const CHANGED = "yby-calendars-changed";
const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
};
const readHidden = () => {
  try {
    return window.localStorage.getItem(HIDDEN_KEY) ?? "";
  } catch {
    return "";
  }
};

const dayTitle = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return `יום ${WEEKDAYS_LONG[weekdayOf(iso)]}, ${d}.${m}`;
};

export function MonthView({
  month,
  label,
  weeks,
  items,
  calendars,
  today,
  initialDay,
  canAddEvent,
}: {
  month: string;
  label: string;
  weeks: CalendarDay[][];
  items: CalItem[];
  calendars: CalendarChip[];
  today: string;
  initialDay: string;
  canAddEvent: boolean;
}) {
  const [selected, setSelected] = useState(initialDay);
  const [wholeMonth, setWholeMonth] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const stored = useSyncExternalStore(subscribe, readHidden, () => "");
  const hidden = useMemo(() => new Set(stored.split(",").filter(Boolean)), [stored]);

  const colors = useMemo(() => new Map(calendars.map((c) => [c.id, c.color])), [calendars]);
  const byDate = useMemo(() => {
    const map = new Map<string, CalItem[]>();
    for (const item of items) {
      if (hidden.has(item.calendarId)) continue;
      const list = map.get(item.date) ?? [];
      list.push(item);
      map.set(item.date, list);
    }
    return map;
  }, [items, hidden]);

  const toggle = (id: string) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    try {
      window.localStorage.setItem(HIDDEN_KEY, [...next].join(","));
    } catch {
      return;
    }
    window.dispatchEvent(new Event(CHANGED));
  };

  const select = (iso: string) => {
    setSelected(iso);
    setWholeMonth(false);
    // Keeps the chosen day when coming back to this page.
    window.history.replaceState(null, "", `/admin/calendar?m=${month}&d=${iso}`);
    requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  const look = (item: CalItem): React.CSSProperties => {
    const color = colors.get(item.calendarId) ?? "#616161";
    if (item.tentative) return { background: `color-mix(in srgb, ${color} 28%, white)`, color: "#1a1712", border: `1px dashed ${color}` };
    return { background: color, color: textOn(color), border: `1px solid ${color}`, opacity: item.done ? 0.55 : 1 };
  };

  const listDays = wholeMonth ? [...byDate.keys()].filter((d) => d.startsWith(month)).sort() : [selected];
  const q = `&date=${selected}`;

  return (
    <>
      <div className={cal.filters} role="group" aria-label="יומנים להצגה">
        {calendars.map((c) => (
          <button key={c.id} type="button" className={`${cal.filter} ${hidden.has(c.id) ? cal.filterOff : ""}`} aria-pressed={!hidden.has(c.id)} onClick={() => toggle(c.id)}>
            <i className={cal.swatch} style={{ background: c.color }} />
            {c.name}
          </button>
        ))}
      </div>

      <div className={cal.grid} role="grid" aria-label={label}>
        <div className={cal.weekdays}>
          {WEEKDAYS_SHORT.map((w, i) => (
            <div key={w} title={`יום ${WEEKDAYS_LONG[i]}`}>
              {w}
            </div>
          ))}
        </div>
        {weeks.map((week, wi) => (
          <div key={wi} className={cal.week}>
            {week.map((day) => {
              const list = byDate.get(day.iso) ?? [];
              const classes = [
                cal.cell,
                day.inMonth ? "" : cal.outside,
                day.iso === today ? cal.today : "",
                day.iso === selected ? cal.selected : "",
                list.some((i) => i.blocked) ? cal.blockedDay : "",
              ];
              return (
                <div key={day.iso} className={classes.join(" ")} onClick={() => select(day.iso)}>
                  <button type="button" className={cal.dayNum} aria-label={`${dayTitle(day.iso)}, ${list.length} פריטים`} aria-pressed={day.iso === selected}>
                    {day.day}
                  </button>
                  {list.map((item) => (
                    <Link
                      key={item.key}
                      href={item.href}
                      className={cal.chip}
                      dir="auto"
                      style={look(item)}
                      title={`${item.title} — ${item.meta}`}
                      onClick={(e) => e.stopPropagation()}
                      tabIndex={-1}
                    >
                      {item.time && <b className={cal.chipTime}>{item.time} </b>}
                      {item.title}
                    </Link>
                  ))}
                  {list.length > 3 && <span className={cal.moreSmall}>+{list.length - 3}</span>}
                  {list.length > 4 && <span className={cal.moreLarge}>עוד {list.length - 4}</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div ref={panel} className={cal.panel}>
        <div className={cal.panelHead}>
          <h2 className={cal.sectionTitle} aria-live="polite">
            {wholeMonth ? `כל ${label}` : dayTitle(selected)}
          </h2>
          <details key={selected} className={cal.addMenu}>
            <summary className={styles.btn}>+ הוספה</summary>
            <div className={cal.menuList}>
              {canAddEvent && <Link href={`/admin/kitchen/events/new?date=${selected}`}>תיק אירוע</Link>}
              <Link href={`/admin/calendar/entry?kind=meeting${q}`}>פגישה</Link>
              <Link href={`/admin/calendar/entry?kind=note${q}`}>הערה</Link>
              <Link href={`/admin/calendar/entry?kind=blocked${q}`}>לא עובדים</Link>
            </div>
          </details>
          <button type="button" className={styles.btnSecondary} onClick={() => setWholeMonth((v) => !v)}>
            {wholeMonth ? "רק היום שנבחר" : "כל החודש"}
          </button>
        </div>

        {listDays.every((iso) => (byDate.get(iso) ?? []).length === 0) ? (
          <p className={cal.empty}>{wholeMonth ? "אין אירועים בחודש הזה." : "אין כלום ביום הזה."}</p>
        ) : (
          <div className={cal.agenda}>
            {listDays.map((iso) => (
              <div key={iso} className={cal.agendaDay}>
                {wholeMonth && (
                  <button type="button" className={cal.agendaDate} onClick={() => select(iso)}>
                    {dayTitle(iso)}
                  </button>
                )}
                {(byDate.get(iso) ?? []).map((item) => (
                  <Link key={item.key} href={item.href} className={cal.agendaItem}>
                    <i className={cal.bar} style={{ background: colors.get(item.calendarId) }} />
                    <span className={cal.agendaTime}>
                      {item.time ? <b>{item.time}</b> : "כל היום"}
                      {item.time && item.endTime && <small>{item.endTime}</small>}
                    </span>
                    <span className={cal.agendaText}>
                      <span className={cal.title} dir="auto">
                        {item.title}
                      </span>
                      <span className={cal.meta}>{item.meta}</span>
                    </span>
                  </Link>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
