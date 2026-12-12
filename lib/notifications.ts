import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/resend";
import { sendWhatsAppAlert, type WhatsAppAlert } from "@/lib/whatsapp";
import { sendSms, smsText } from "@/lib/sms";

export type NotificationType = "shop_order" | "event_inquiry" | "meal_registration" | "contact_message";

const COLUMN: Record<NotificationType, string> = {
  shop_order: "notify_shop_order",
  event_inquiry: "notify_event_inquiry",
  meal_registration: "notify_meal_registration",
  contact_message: "notify_contact_message",
};

export interface NotificationRecipient {
  id: string;
  email: string;
  notifyShopOrder: boolean;
  notifyEventInquiry: boolean;
  notifyMealRegistration: boolean;
  notifyContactMessage: boolean;
}

export async function getNotificationRecipients(): Promise<NotificationRecipient[]> {
  const db = supabaseAdmin();
  const { data } = await db
    .from("notification_recipients")
    .select("id, email, notify_shop_order, notify_event_inquiry, notify_meal_registration, notify_contact_message")
    .order("created_at", { ascending: true });

  return (data ?? []).map((r) => ({
    id: r.id,
    email: r.email,
    notifyShopOrder: r.notify_shop_order,
    notifyEventInquiry: r.notify_event_inquiry,
    notifyMealRegistration: r.notify_meal_registration,
    notifyContactMessage: r.notify_contact_message,
  }));
}

async function getRecipientEmails(type: NotificationType): Promise<string[]> {
  const db = supabaseAdmin();
  const { data } = await db
    .from("notification_recipients")
    .select("email, notify_shop_order, notify_event_inquiry, notify_meal_registration, notify_contact_message");
  return (data ?? [])
    .filter((r) => (r as unknown as Record<string, boolean>)[COLUMN[type]])
    .map((r) => r.email);
}

export interface WhatsAppRecipient {
  id: string;
  name: string;
  phone: string;
  notifyShopOrder: boolean;
  notifyEventInquiry: boolean;
  notifyMealRegistration: boolean;
  notifyContactMessage: boolean;
}

export async function getWhatsAppRecipients(): Promise<WhatsAppRecipient[]> {
  const { data } = await supabaseAdmin()
    .from("whatsapp_recipients")
    .select("id, name, phone, notify_shop_order, notify_event_inquiry, notify_meal_registration, notify_contact_message")
    .order("created_at", { ascending: true });
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    notifyShopOrder: r.notify_shop_order,
    notifyEventInquiry: r.notify_event_inquiry,
    notifyMealRegistration: r.notify_meal_registration,
    notifyContactMessage: r.notify_contact_message,
  }));
}

async function getPhones(table: "whatsapp_recipients" | "sms_recipients", type: NotificationType): Promise<string[]> {
  const { data } = await supabaseAdmin()
    .from(table)
    .select("phone, notify_shop_order, notify_event_inquiry, notify_meal_registration, notify_contact_message");
  return (data ?? []).filter((r) => (r as unknown as Record<string, boolean>)[COLUMN[type]]).map((r) => r.phone);
}

export async function getSmsRecipients(): Promise<WhatsAppRecipient[]> {
  const { data } = await supabaseAdmin()
    .from("sms_recipients")
    .select("id, name, phone, notify_shop_order, notify_event_inquiry, notify_meal_registration, notify_contact_message")
    .order("created_at", { ascending: true });
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    notifyShopOrder: r.notify_shop_order,
    notifyEventInquiry: r.notify_event_inquiry,
    notifyMealRegistration: r.notify_meal_registration,
    notifyContactMessage: r.notify_contact_message,
  }));
}

/** Records the result of a send (shown on the notifications admin page). Never throws. */
async function logSend(channel: "whatsapp" | "sms", type: string, phone: string, result: { ok: boolean; error?: string }): Promise<void> {
  if (!result.ok) console.error(`[${channel}] ${type} to ${phone.slice(0, 5)}… failed:`, result.error);
  try {
    await supabaseAdmin().from("notification_log").insert({
      channel,
      type,
      recipient: phone,
      ok: result.ok,
      error: result.ok ? null : (result.error ?? null),
    });
  } catch {
    // the log is a convenience; a failed insert must not affect the customer's order
  }
}

/** Sends one WhatsApp alert and records the result. Never throws. */
export async function sendAndLogWhatsApp(type: NotificationType | "test", phone: string, alert: WhatsAppAlert): Promise<{ ok: boolean; error?: string }> {
  let result: { ok: boolean; error?: string };
  try {
    result = await sendWhatsAppAlert(phone, alert);
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : "שגיאה לא ידועה" };
  }
  await logSend("whatsapp", type, phone, result);
  return result;
}

/** Sends one SMS alert and records the result. Never throws. */
export async function sendAndLogSms(type: NotificationType | "test", phone: string, alert: WhatsAppAlert): Promise<{ ok: boolean; error?: string }> {
  let result: { ok: boolean; error?: string };
  try {
    result = await sendSms(phone, smsText(alert));
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : "שגיאה לא ידועה" };
  }
  await logSend("sms", type, phone, result);
  return result;
}

function escapeHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function alert(type: NotificationType, subject: string, html: string, whatsapp: WhatsAppAlert): Promise<void> {
  try {
    const [emails, whatsappPhones, smsPhones] = await Promise.all([
      getRecipientEmails(type),
      getPhones("whatsapp_recipients", type),
      getPhones("sms_recipients", type),
    ]);
    // E-mail, SMS and WhatsApp go out in parallel, and one failing never stops the others (or the customer's order).
    await Promise.allSettled([
      ...emails.map((to) => sendEmail({ to, subject, html })),
      ...smsPhones.map((phone) => sendAndLogSms(type, phone, whatsapp)),
      ...whatsappPhones.map((phone) => sendAndLogWhatsApp(type, phone, whatsapp)),
    ]);
  } catch (e) {
    console.error("[notifications] alert failed", e);
  }
}

export async function notifyNewOrder(params: {
  orderId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  pickupDate: string;
  totalFormatted: string;
  items: { name: string; qty: number }[];
  notes?: string | null;
}): Promise<void> {
  const note = params.notes?.trim() || "";
  await alert(
    "shop_order",
    `הזמנה חדשה מהחנות — ${params.customerName}`,
    `
      <div dir="rtl" style="font-family: sans-serif;">
        <h2>הזמנה חדשה נכנסה</h2>
        <p><b>מספר הזמנה:</b> ${params.orderId}</p>
        <p><b>לקוח:</b> ${params.customerName} · ${params.customerPhone} · ${params.customerEmail}</p>
        <p><b>תאריך איסוף:</b> ${params.pickupDate}</p>
        <p><b>מוצרים:</b></p>
        <ul>${params.items.map((i) => `<li>${i.name} × ${i.qty}</li>`).join("")}</ul>
        <p><b>סה&quot;כ שולם:</b> ${params.totalFormatted}</p>
        ${note ? `<p style="white-space: pre-line;"><b>הערת הלקוח:</b> ${escapeHtml(note)}</p>` : ""}
      </div>
    `,
    {
      kind: "הזמנה חדשה בחנות",
      customer: `${params.customerName} · ${params.customerPhone}`,
      details: `${params.items.map((i) => `${i.name} × ${i.qty}`).join(", ")} · סה״כ ${params.totalFormatted} · איסוף ${params.pickupDate}${note ? ` · הערה: ${note}` : ""}`,
    }
  );
}

/** The tax document could not be issued/e-mailed — the owner must handle it by hand. */
export async function notifyReceiptFailed(params: {
  orderId: string;
  customerName: string;
  customerEmail: string;
  totalFormatted: string;
  reason: string;
  /** Which document failed: "קבלה" (at payment, the default) or "חשבונית מס" (at pickup). */
  docKind?: string;
}): Promise<void> {
  const doc = params.docKind ?? "קבלה";
  await alert(
    "shop_order",
    `שגיאה בהנפקת ${doc} — ${params.customerName}`,
    `
      <div dir="rtl" style="font-family: sans-serif;">
        <h2>ה${doc} לא הונפקה אוטומטית</h2>
        <p>ה${doc} להזמנה לא נוצרה ולא נשלחה ללקוח. יש להפיק אותה ידנית.</p>
        <p><b>לקוח:</b> ${escapeHtml(params.customerName)} · ${escapeHtml(params.customerEmail)}</p>
        <p><b>מספר הזמנה:</b> ${params.orderId}</p>
        <p><b>סכום:</b> ${params.totalFormatted}</p>
        <p><b>סיבה:</b> ${escapeHtml(params.reason)}</p>
      </div>
    `,
    {
      kind: `${doc} לא הונפקה`,
      customer: `${params.customerName} · ${params.customerEmail}`,
      details: `הזמנה ${params.orderId.slice(0, 8)} · ${params.totalFormatted} · יש להפיק ${doc} ידנית`,
    }
  );
}

export async function notifyNewEventInquiry(params: {
  fullName: string;
  phone: string;
  email: string;
  summary: string;
}): Promise<void> {
  await alert(
    "event_inquiry",
    `פנייה חדשה לאירוע פרטי — ${params.fullName}`,
    `
      <div dir="rtl" style="font-family: sans-serif;">
        <p><b>שם:</b> ${params.fullName}</p>
        <p><b>טלפון:</b> ${params.phone}</p>
        <p><b>אימייל:</b> ${params.email}</p>
        <p style="white-space: pre-line;">${params.summary}</p>
      </div>
    `,
    {
      kind: "פנייה חדשה לאירוע פרטי",
      customer: `${params.fullName} · ${params.phone}`,
      details: params.summary.split("\n").slice(1).join(" | "),
    }
  );
}

export async function notifyNewMealRegistration(params: {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  mealTitle: string;
  mealDate: string;
  seats: number;
}): Promise<void> {
  await alert(
    "meal_registration",
    `הרשמה חדשה לארוחה פתוחה — ${params.customerName}`,
    `
      <div dir="rtl" style="font-family: sans-serif;">
        <h2>הרשמה חדשה לארוחה</h2>
        <p><b>לקוח:</b> ${params.customerName} · ${params.customerPhone} · ${params.customerEmail}</p>
        <p><b>ארוחה:</b> ${params.mealTitle} — ${params.mealDate}</p>
        <p><b>מספר סועדים:</b> ${params.seats}</p>
      </div>
    `,
    {
      kind: "הרשמה חדשה לארוחה פתוחה",
      customer: `${params.customerName} · ${params.customerPhone}`,
      details: `${params.mealTitle} · ${params.mealDate} · ${params.seats} סועדים`,
    }
  );
}

export async function notifyNewContactMessage(params: {
  name: string;
  phone: string;
  email: string;
  message: string;
}): Promise<void> {
  await alert(
    "contact_message",
    `הודעה חדשה מהאתר — ${params.name}`,
    `
      <div dir="rtl" style="font-family: sans-serif;">
        <p><b>שם:</b> ${params.name}</p>
        <p><b>טלפון:</b> ${params.phone}</p>
        <p><b>אימייל:</b> ${params.email}</p>
        <p><b>הודעה:</b> ${params.message}</p>
      </div>
    `,
    {
      kind: "הודעה חדשה מ״צרו קשר״",
      customer: `${params.name} · ${params.phone}`,
      details: params.message,
    }
  );
}
