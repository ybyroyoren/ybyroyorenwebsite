"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { issueOutsidePaymentDocument, type PaymentMethod } from "@/lib/green-invoice";
import { todayIsraelIso } from "@/lib/date";

const METHODS: PaymentMethod[] = ["bank_transfer", "credit_card", "bit", "paybox", "cash"];
const PAGE = "/admin/outside-payments";

/** Adds a payment as a draft. Nothing is sent to Green Invoice until its button is pressed. */
export async function addOutsidePayment(formData: FormData): Promise<void> {
  const admin = await requireOwner();
  if (!admin) return;

  const customerName = String(formData.get("customerName") ?? "").trim();
  const customerEmail = String(formData.get("customerEmail") ?? "").trim() || null;
  const amount = Math.round(Number(formData.get("amount")) * 100) / 100;
  const paidOn = String(formData.get("paidOn") ?? "");
  const method = String(formData.get("method") ?? "") as PaymentMethod;
  const description = String(formData.get("description") ?? "").trim();
  const docType = Number(formData.get("docType")) === 400 ? 400 : 320;

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(paidOn) && paidOn <= todayIsraelIso();
  if (!customerName || !description || !(amount > 0) || !validDate || !METHODS.includes(method)) {
    redirect(`${PAGE}?error=fields`);
  }
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) redirect(`${PAGE}?error=email`);

  const { error } = await supabaseAdmin().from("outside_payments").insert({
    source: "manual",
    customer_name: customerName,
    customer_email: customerEmail,
    amount,
    paid_on: paidOn,
    method,
    description,
    doc_type: docType,
  });
  if (error) redirect(`${PAGE}?error=save`);
  revalidatePath(PAGE);
}

/** Removes a draft that has no document yet. */
export async function deleteOutsidePayment(formData: FormData): Promise<void> {
  const admin = await requireOwner();
  if (!admin) return;
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await supabaseAdmin().from("outside_payments").delete().eq("id", id).in("status", ["draft", "failed"]);
  revalidatePath(PAGE);
}

/**
 * Issues the row's document in Green Invoice. Works once per row: the row is claimed
 * (draft/failed -> issuing) before the document is created, so a second press does nothing.
 */
export async function issueOutsidePayment(formData: FormData): Promise<void> {
  const admin = await requireOwner();
  if (!admin) return;
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await issueOne(id);
  revalidatePath(PAGE);
}

async function issueOne(id: string): Promise<void> {
  const db = supabaseAdmin();
  const { data: row } = await db
    .from("outside_payments")
    .update({ status: "issuing", error: null })
    .eq("id", id)
    .in("status", ["draft", "failed"])
    .is("doc_id", null)
    .select("id, customer_name, customer_email, amount, paid_on, method, description, doc_type")
    .maybeSingle();
  if (!row) return;

  try {
    const doc = await issueOutsidePaymentDocument({
      customerName: row.customer_name,
      customerEmail: row.customer_email,
      description: row.description,
      amount: Number(row.amount),
      paidOn: row.paid_on,
      method: row.method as PaymentMethod,
      docType: row.doc_type === 400 ? 400 : 320,
    });
    await db
      .from("outside_payments")
      .update({
        status: "issued",
        doc_id: doc.documentId,
        doc_number: doc.documentNumber ?? null,
        doc_url: doc.documentUrl,
        issued_at: new Date().toISOString(),
      })
      .eq("id", id);
  } catch (err) {
    console.error(`[green-invoice] Failed to issue document for outside payment ${id}:`, err);
    await db
      .from("outside_payments")
      .update({ status: "failed", error: err instanceof Error ? err.message.slice(0, 500) : "שגיאה לא ידועה" })
      .eq("id", id);
  }
}
