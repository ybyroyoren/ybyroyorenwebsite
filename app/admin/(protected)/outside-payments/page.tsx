import { requireAdminSection } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { todayIsraelIso } from "@/lib/date";
import { addOutsidePayment, deleteOutsidePayment, issueOutsidePayment } from "@/lib/actions/admin/outside-payments";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import styles from "../../admin.module.css";

const shekels = (n: number) => `₪${n.toLocaleString("he-IL")}`;

const METHOD_LABEL: Record<string, string> = {
  bank_transfer: "העברה בנקאית",
  credit_card: "כרטיס אשראי",
  bit: "ביט",
  paybox: "פייבוקס",
  cash: "מזומן",
};

const DOC_LABEL: Record<number, string> = { 320: "חשבונית מס/קבלה", 400: "קבלה" };

const STATUS_LABEL: Record<string, string> = {
  draft: "טיוטה, עוד לא יצא",
  issuing: "יוצא עכשיו",
  issued: "יצא",
  failed: "נכשל",
};

const ERRORS: Record<string, string> = {
  fields: "חסר פרט: שם, תיאור, סכום, אמצעי תשלום ותאריך שלא בעתיד.",
  email: "כתובת המייל לא תקינה.",
  save: "השמירה נכשלה, אפשר לנסות שוב.",
};

const dateIl = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("he-IL");

export default async function OutsidePaymentsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireAdminSection("outside_payments");
  const { error } = await searchParams;
  const { data: rows } = await supabaseAdmin()
    .from("outside_payments")
    .select("id, source, customer_name, customer_email, amount, paid_on, method, description, doc_type, status, doc_number, doc_url, error")
    .order("paid_on", { ascending: true });

  const drafts = (rows ?? []).filter((r) => r.status !== "issued");
  const issued = (rows ?? []).filter((r) => r.status === "issued");

  return (
    <div>
      <h1>מסמכים לתשלומים מבחוץ</h1>
      <p className={styles.muted}>
        תשלום שנכנס לא דרך הקופה של האתר (העברה בנקאית, פייבוקס, לינק ששלחת ביד) מקבל כאן מסמך מחשבונית ירוקה.
        המסמך יוצא בתאריך של היום, ותאריך התשלום ואמצעי התשלום נרשמים בו כמו שהם. בלי מייל, המסמך לא נשלח ללקוח.
      </p>
      {error && ERRORS[error] ? <p style={{ color: "var(--danger)", fontWeight: 600 }}>{ERRORS[error]}</p> : null}

      <div className={styles.card}>
        <h2>מחכים למסמך ({drafts.length})</h2>
        {drafts.length === 0 ? (
          <p className={styles.muted}>אין תשלומים שמחכים.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>תאריך תשלום</th>
                <th>לקוח</th>
                <th>סכום</th>
                <th>אמצעי תשלום</th>
                <th>תיאור</th>
                <th>מסמך</th>
                <th>מצב</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((r) => (
                <tr key={r.id}>
                  <td>{dateIl(r.paid_on)}</td>
                  <td>
                    <b>{r.customer_name}</b>
                    <div className={styles.muted}>{r.customer_email ?? "בלי מייל"}</div>
                  </td>
                  <td>{shekels(Number(r.amount))}</td>
                  <td>{METHOD_LABEL[r.method] ?? r.method}</td>
                  <td>{r.description}</td>
                  <td>{DOC_LABEL[r.doc_type] ?? r.doc_type}</td>
                  <td>
                    {STATUS_LABEL[r.status] ?? r.status}
                    {r.error ? <div style={{ color: "var(--danger)" }}>{r.error}</div> : null}
                  </td>
                  <td>
                    {r.status === "issuing" ? null : (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <form action={issueOutsidePayment}>
                          <input type="hidden" name="id" value={r.id} />
                          <ConfirmButton
                            className={styles.btn}
                            message={`להוציא ${DOC_LABEL[r.doc_type]} ל${r.customer_name} על ${shekels(Number(r.amount))}? אי אפשר לבטל מסמך שיצא, רק להוציא מסמך זיכוי.`}
                          >
                            הוצאת מסמך
                          </ConfirmButton>
                        </form>
                        <form action={deleteOutsidePayment}>
                          <input type="hidden" name="id" value={r.id} />
                          <ConfirmButton className={styles.btnSecondary} message="למחוק את התשלום מהרשימה? שום מסמך לא יצא.">
                            מחיקה
                          </ConfirmButton>
                        </form>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className={styles.card}>
        <h2>הוספת תשלום</h2>
        <form action={addOutsidePayment} className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="op-name">שם הלקוח</label>
            <input id="op-name" name="customerName" required />
          </div>
          <div className={styles.field}>
            <label htmlFor="op-email">מייל (לא חובה, אם יש המסמך יישלח אליו)</label>
            <input id="op-email" name="customerEmail" type="email" />
          </div>
          <div className={styles.field}>
            <label htmlFor="op-amount">סכום ששולם, כולל מע&quot;מ</label>
            <input id="op-amount" name="amount" type="number" min="0.01" step="0.01" required />
          </div>
          <div className={styles.field}>
            <label htmlFor="op-date">תאריך התשלום</label>
            <input id="op-date" name="paidOn" type="date" max={todayIsraelIso()} required />
          </div>
          <div className={styles.field}>
            <label htmlFor="op-method">אמצעי תשלום</label>
            <select id="op-method" name="method" required defaultValue="bank_transfer">
              {Object.entries(METHOD_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="op-desc">על מה שולם (יופיע במסמך)</label>
            <input id="op-desc" name="description" required maxLength={250} />
          </div>
          <div className={styles.field}>
            <label htmlFor="op-doc">סוג מסמך</label>
            <select id="op-doc" name="docType" defaultValue="320">
              <option value="320">חשבונית מס/קבלה (השירות כבר ניתן)</option>
              <option value="400">קבלה (השירות עוד לפני)</option>
            </select>
          </div>
          <button type="submit" className={styles.btnSecondary}>
            הוספה לרשימה
          </button>
        </form>
      </div>

      {issued.length > 0 ? (
        <div className={styles.card}>
          <h2>יצאו ({issued.length})</h2>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>תאריך תשלום</th>
                <th>לקוח</th>
                <th>סכום</th>
                <th>אמצעי תשלום</th>
                <th>מסמך</th>
              </tr>
            </thead>
            <tbody>
              {issued.map((r) => (
                <tr key={r.id}>
                  <td>{dateIl(r.paid_on)}</td>
                  <td>{r.customer_name}</td>
                  <td>{shekels(Number(r.amount))}</td>
                  <td>{METHOD_LABEL[r.method] ?? r.method}</td>
                  <td>
                    {DOC_LABEL[r.doc_type]} {r.doc_number ?? ""}
                    {r.doc_url ? (
                      <>
                        {" · "}
                        <a href={r.doc_url} target="_blank" rel="noreferrer">
                          פתיחה
                        </a>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
