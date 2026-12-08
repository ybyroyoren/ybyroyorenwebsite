import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdminSection } from "@/lib/admin-auth";
import { loadGoogleConfig } from "@/lib/googleCalendar";
import { getSyncStatus } from "@/lib/calendarSync";
import { loadCalendars } from "@/lib/calendarsData";
import { PERSONAL_COLORS, colorName, type CalendarInfo } from "@/lib/calendars";
import {
  addPersonalCalendar,
  disconnectGoogle,
  removePersonalCalendar,
  saveCalendars,
  saveServiceKey,
  syncCalendarNow,
  testGoogleConnection,
} from "@/lib/actions/admin/calendar";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { ColorSelect } from "@/components/admin/ColorSelect";
import styles from "../../../admin.module.css";
import s from "./settings.module.css";

const FLASH: Record<string, { ok: boolean; text: string }> = {
  saved: { ok: true, text: "נשמר." },
  added: { ok: true, text: "היומן נוסף." },
  removed: { ok: true, text: "היומן נותק מהאתר. ב-Google הוא נשאר כמו שהוא." },
  ok: { ok: true, text: "כל היומנים מחוברים:" },
  synced: { ok: true, text: "הסנכרון הסתיים." },
  disconnected: { ok: true, text: "הסנכרון נותק. מה שכבר נמצא ב-Google נשאר שם." },
  badkey: { ok: false, text: "קובץ המפתח לא תקין. צריך להדביק את כל תוכן קובץ ה-JSON שהורד מ-Google." },
  failed: { ok: false, text: "השמירה נכשלה." },
  incomplete: { ok: false, text: "צריך שם ומזהה יומן." },
  duplicate: { ok: false, text: "אותו מזהה יומן מופיע פעמיים. לכל יומן צריך מזהה משלו." },
  missing: { ok: false, text: "החיבור עוד לא הוגדר: חסר מפתח או מזהה יומן." },
  error: { ok: false, text: "יש יומנים שלא מחוברים:" },
  syncerror: { ok: false, text: "הסנכרון הסתיים עם שגיאות:" },
};

const PURPOSE: Record<CalendarInfo["kind"], string> = {
  events_closed: "נכתב מתיקי האירוע. לצוות: צפייה בלבד",
  events_open: "נכתב מתיקי האירוע. לצוות: צפייה בלבד",
  meals: "נכתב מהארוחות הפתוחות. לצוות: צפייה בלבד",
  general: "פגישות, הערות וימים סגורים. לצוות: עריכה",
  personal: "יומן אישי. לצוות: עריכה",
};

export default async function CalendarSettingsPage({ searchParams }: { searchParams: Promise<{ google?: string; msg?: string }> }) {
  const admin = await requireAdminSection("calendar");
  if (admin.role !== "owner") redirect("/admin/calendar");
  const { google, msg } = await searchParams;

  const [connection, status, calendars] = await Promise.all([loadGoogleConfig(), getSyncStatus(), loadCalendars()]);
  const personal = calendars.filter((c) => c.kind === "personal");
  const flash = google ? FLASH[google] : undefined;
  const missing = calendars.filter((c) => c.kind !== "general" && c.kind !== "personal" && !c.googleId);

  return (
    <>
      <h1>הגדרות יומנים</h1>
      <p>
        <Link href="/admin/calendar" className={styles.btnSecondary}>
          חזרה ללוח
        </Link>
      </p>

      {flash && (
        <p className={`${flash.ok ? styles.success : styles.error} ${s.flash}`}>
          {flash.text}
          {msg ? `\n${msg}` : ""}
        </p>
      )}

      <div className={styles.card}>
        <h2>מצב הסנכרון</h2>
        <div className={s.status}>
          {connection.config ? <span className={s.ok}>מחובר ל-Google</span> : <span className={s.bad}>לא מחובר{connection.problem ? ` — ${connection.problem}` : ""}</span>}
          {status.lastSync && <span>סנכרון אחרון: {new Date(status.lastSync).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}</span>}
          {status.lastSummary && <span className={styles.muted}>{status.lastSummary}</span>}
          {status.lastError && <span className={s.bad}>שגיאה אחרונה: {status.lastError}</span>}
          {connection.clientEmail && (
            <span>
              כתובת חשבון השירות (כל יומן צריך להיות משותף איתה): <code dir="ltr">{connection.clientEmail}</code>
            </span>
          )}
        </div>
        <div className={s.buttons}>
          <form action={testGoogleConnection}>
            <button type="submit" className={styles.btnSecondary}>
              בדיקת חיבור
            </button>
          </form>
          <form action={syncCalendarNow}>
            <button type="submit" className={styles.btnSecondary} disabled={!connection.config}>
              סנכרון עכשיו
            </button>
          </form>
        </div>
      </div>

      <div className={styles.card}>
        <h2>היומנים</h2>
        {missing.length > 0 && (
          <p className={styles.muted}>
            כל עוד שדה ריק, הפריטים שלו נכתבים ליומן &quot;פגישות וכללי&quot;. כשמדביקים מזהה, הם עוברים ליומן החדש לבד.
          </p>
        )}
        <form action={saveCalendars}>
          {calendars.map((c) => (
            <div key={c.id} className={s.row}>
              <div className={s.rowName}>
                {c.kind === "personal" ? <input name={`name:${c.id}`} defaultValue={c.name} aria-label="שם היומן" /> : <b>{c.name}</b>}
                <small>{PURPOSE[c.kind]}</small>
              </div>
              <input
                className={s.gid}
                name={`gid:${c.id}`}
                defaultValue={c.googleId}
                dir="ltr"
                placeholder="Calendar ID"
                aria-label={`מזהה היומן ${c.name}`}
                autoComplete="off"
              />
              <ColorSelect key={c.color} name={`color:${c.id}`} value={c.color} className={s.colorField} swatchClass={s.swatch} />
              {c.kind === "personal" ? (
                <ConfirmButton
                  form={`remove-${c.id}`}
                  className={styles.btnDanger}
                  message={`לנתק את היומן של ${c.name}? הרשומות שלו יוסרו מהאתר, וב-Google הן יישארו.`}
                >
                  ניתוק
                </ConfirmButton>
              ) : (
                <span />
              )}
            </div>
          ))}
          <button type="submit" className={styles.btn}>
            שמירת היומנים
          </button>
        </form>
        {personal.map((c) => (
          <form key={c.id} id={`remove-${c.id}`} action={removePersonalCalendar}>
            <input type="hidden" name="id" value={c.id} />
          </form>
        ))}
      </div>

      <div className={styles.card}>
        <h2>הוספת יומן אישי</h2>
        <form action={addPersonalCalendar} className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="newName">שם איש הצוות</label>
            <input id="newName" name="name" required />
          </div>
          <div className={styles.field} style={{ flex: "1 1 260px" }}>
            <label htmlFor="newId">מזהה היומן (Calendar ID)</label>
            <input id="newId" name="googleId" dir="ltr" required autoComplete="off" />
          </div>
          <div className={styles.field}>
            <label>צבע</label>
            <ColorSelect
              key={personal.length}
              name="color"
              value={PERSONAL_COLORS[personal.length % PERSONAL_COLORS.length]}
              className={s.colorField}
              swatchClass={s.swatch}
            />
          </div>
          <button type="submit" className={styles.btn}>
            הוספה
          </button>
        </form>
      </div>

      <div className={styles.card}>
        <h2>מפתח צבעים לצוות</h2>
        <p className={styles.muted}>ב-Google כל אחד בוחר צבע לעצמו. שלחו את הרשימה, וכל אחד יגדיר פעם אחת את אותם צבעים.</p>
        <ul className={s.key}>
          {calendars.map((c) => (
            <li key={c.id}>
              <i className={s.swatch} style={{ background: c.color }} />
              {c.name} — {colorName(c.color)}
            </li>
          ))}
        </ul>
      </div>

      <div className={styles.card}>
        <h2>איך מוסיפים יומן</h2>
        <ol className={s.steps}>
          <li>
            במחשב, ב-<code dir="ltr">calendar.google.com</code>: ליד &quot;יומנים אחרים&quot; לוחצים <b>+</b> ← <b>יצירת יומן חדש</b>.
          </li>
          <li>
            בהגדרות היומן ← <b>שיתוף עם אנשים או קבוצות מסוימים</b> מוסיפים את כתובת חשבון השירות עם <b>ביצוע שינויים באירועים</b>.
          </li>
          <li>
            באותו מקום מוסיפים את אנשי הצוות. בשלושת היומנים הראשונים: <b>הצגת כל פרטי האירועים</b>. ב&quot;פגישות וכללי&quot; וביומנים האישיים: <b>ביצוע שינויים באירועים</b>.
          </li>
          <li>
            תחת <b>שילוב היומן</b> מעתיקים את <b>מזהה היומן</b>, מדביקים כאן ושומרים. אחר כך לוחצים <b>בדיקת חיבור</b>.
          </li>
        </ol>
      </div>

      <details className={styles.card}>
        <summary className={s.summary}>מפתח חשבון השירות {connection.clientEmail ? "(שמור)" : "(לא הוגדר)"}</summary>
        <form action={saveServiceKey} style={{ marginTop: 14 }}>
          <textarea name="key" className={s.keyBox} required placeholder='{"type": "service_account", ...}' spellCheck={false} aria-label="תוכן קובץ המפתח" />
          <button type="submit" className={styles.btnSecondary}>
            שמירת מפתח חדש
          </button>
        </form>
        {connection.config && (
          <form action={disconnectGoogle} style={{ marginTop: 12 }}>
            <ConfirmButton className={styles.btnDanger} message="לנתק את הסנכרון עם Google? מה שכבר נמצא ב-Google יישאר שם.">
              ניתוק הסנכרון
            </ConfirmButton>
          </form>
        )}
      </details>
    </>
  );
}
