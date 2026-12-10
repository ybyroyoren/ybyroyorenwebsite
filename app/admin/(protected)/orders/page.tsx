import { requireAdminSection, can } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  updateOrderFulfillmentStatus,
  updateOrderPayment,
  createManualOrder,
  deleteOrder,
} from "@/lib/actions/admin/orders";
import { formatCurrency } from "@/lib/pricing";
import { getActiveProducts } from "@/lib/products";
import { OrderFulfillmentSelect } from "@/components/admin/OrderFulfillmentSelect";
import { OrderPaymentControls } from "@/components/admin/OrderPaymentControls";
import { ManualOrderForm } from "@/components/admin/ManualOrderForm";
import { AdminTabs } from "@/components/admin/AdminTabs";
import styles from "../../admin.module.css";

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  website: "אתר",
  credit_card: "אשראי",
  bit: "ביט",
  paybox: "פייבוקס",
  cash: "מזומן",
  bank_transfer: "העברה בנקאית",
};

export default async function AdminOrdersPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const activeTab = tab === "closed" ? "closed" : "open";
  const admin = await requireAdminSection("orders");
  const isOwner = can(admin, "shop_orders");

  const db = supabaseAdmin();
  const { data: orders } = await db
    .from("orders")
    .select(
      "id, customer_name, customer_email, customer_phone, pickup_date, total, status, payment_method, fulfillment_status, created_at, notes, greeting_card_message, order_items(product_name, size_label, unit_price, qty)"
    )
    .order("created_at", { ascending: false });

  // "Closed" = handled and finished: completed (prepared and collected), or cancelled.
  // Everything else — including partly fulfilled and no-shows — still needs attention.
  const isClosed = (o: { status: string; fulfillment_status: string }) =>
    o.status === "cancelled" || o.fulfillment_status === "completed";
  const allOrders = orders ?? [];
  const openOrders = allOrders.filter((o) => !isClosed(o));
  const closedOrders = allOrders.filter(isClosed);
  const shownOrders = activeTab === "closed" ? closedOrders : openOrders;

  const products = isOwner ? await getActiveProducts() : [];
  const sizeOptions = products.flatMap((p) =>
    p.sizes.map((s) => ({ id: s.id, label: `${p.name} — ${s.label}`, priceBeforeVat: s.priceBeforeVat }))
  );

  return (
    <>
      <h1>הזמנות</h1>
      {!isOwner && <p className={styles.muted}>גישת מטבח: פרטי הזמנה והכנה, ללא סכומי תשלום.</p>}

      {isOwner && (
        <div className={styles.card}>
          <h2>הזמנה חדשה (ידנית)</h2>
          <ManualOrderForm sizeOptions={sizeOptions} createAction={createManualOrder} />
        </div>
      )}

      <AdminTabs
        basePath="/admin/orders"
        active={activeTab}
        tabs={[
          { key: "open", label: "פתוחות", count: openOrders.length },
          { key: "closed", label: "סגורות (הושלמו / בוטלו)", count: closedOrders.length },
        ]}
      />

      <div className={styles.card}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>לקוח</th>
              <th>טלפון</th>
              <th>אימייל</th>
              <th>מוצרים</th>
              <th>תאריך איסוף</th>
              {isOwner && <th>סה&quot;כ</th>}
              <th>סטטוס תשלום</th>
              <th>מצב הכנה</th>
              {isOwner && <th></th>}
            </tr>
          </thead>
          <tbody>
            {shownOrders.map((o) => (
              <tr key={o.id} className={o.fulfillment_status === "completed" ? styles.rowCompleted : ""}>
                <td>{o.customer_name}</td>
                <td>{o.customer_phone}</td>
                <td>{o.customer_email}</td>
                <td>
                  {o.order_items.map((item, i) => (
                    <div key={i}>
                      {item.product_name}
                      {item.size_label ? ` — ${item.size_label}` : ""} × {item.qty}
                    </div>
                  ))}
                  {o.notes?.trim() && (
                    <div style={{ marginTop: 4, whiteSpace: "pre-line", fontWeight: 600 }}>
                      📝 הערת לקוח: {o.notes}
                    </div>
                  )}
                  {o.greeting_card_message && (
                    <div className={styles.muted} style={{ marginTop: 4 }}>
                      🎁 כרטיס ברכה: &quot;{o.greeting_card_message}&quot;
                    </div>
                  )}
                </td>
                <td>{o.pickup_date}</td>
                {isOwner && <td>{formatCurrency(o.total)}</td>}
                <td>
                  {isOwner ? (
                    <OrderPaymentControls
                      orderId={o.id}
                      status={o.status}
                      paymentMethod={o.payment_method}
                      updateAction={updateOrderPayment}
                    />
                  ) : (
                    <span className={styles.muted}>
                      {o.status === "paid" ? "שולם" : o.status === "cancelled" ? "בוטל" : "ממתין לתשלום"}
                      {o.payment_method ? ` · ${PAYMENT_METHOD_LABEL[o.payment_method] ?? o.payment_method}` : ""}
                    </span>
                  )}
                </td>
                <td>
                  <OrderFulfillmentSelect
                    orderId={o.id}
                    value={o.fulfillment_status}
                    updateAction={updateOrderFulfillmentStatus}
                  />
                </td>
                {isOwner && (
                  <td>
                    <form action={deleteOrder}>
                      <input type="hidden" name="id" value={o.id} />
                      <button type="submit" className={styles.btnDanger}>
                        מחיקה
                      </button>
                    </form>
                  </td>
                )}
              </tr>
            ))}
            {shownOrders.length === 0 && (
              <tr>
                <td colSpan={9} className={styles.muted}>
                  {activeTab === "closed" ? "אין הזמנות סגורות." : "אין הזמנות פתוחות."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
