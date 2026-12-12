import "server-only";

// חשבונית ירוקה / Green Invoice integration. Roy's bookkeeping rule: a קבלה
// (receipt, type 400) when the money comes in, and a חשבונית מס (tax invoice,
// type 305) when the service is given — for the shop, when the order is marked
// as collected in the admin. The invoice is linked to the order's receipt.
// The service is now branded "morning": auth moved to the OAuth endpoint below
// (the old /account/token returns 404), the documents API base is unchanged.
// Docs: https://developers.morning.co/api

const API_BASE = "https://api.greeninvoice.co.il/api/v1";
const AUTH_URL = "https://api.morning.co/idp/v1/oauth/token";

export interface ReceiptLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface IssueReceiptParams {
  customerName: string;
  customerEmail: string;
  items: ReceiptLineItem[];
  total: number;
}

export interface IssueTaxInvoiceParams {
  customerName: string;
  customerEmail: string;
  /** Line items, prices before VAT. */
  items: ReceiptLineItem[];
  /** The receipt this invoice closes, when there is one. */
  linkedReceiptId?: string | null;
  /** true when item prices already include VAT (open meals); false/absent = before VAT (shop). */
  pricesIncludeVat?: boolean;
}

export interface IssueReceiptResult {
  documentId: string;
  documentUrl: string | null;
  /** The document's number in Green Invoice, when it returns one. */
  documentNumber?: string | null;
}

/** How a payment came in, as the site records it. */
export type PaymentMethod = "bank_transfer" | "credit_card" | "bit" | "paybox" | "cash";

/**
 * morning's payment row for a method. type: 1 cash, 3 credit card, 4 bank transfer,
 * 10 payment app (appType 1 = Bit, 3 = PayBox).
 */
function paymentRow(method: PaymentMethod, date: string, price: number): Record<string, unknown> {
  const base = { date, price, currency: "ILS" };
  switch (method) {
    case "cash":
      return { ...base, type: 1 };
    case "credit_card":
      return { ...base, type: 3 };
    case "bank_transfer":
      return { ...base, type: 4 };
    case "bit":
      return { ...base, type: 10, appType: 1 };
    case "paybox":
      return { ...base, type: 10, appType: 3 };
  }
}

export interface IssueOutsidePaymentParams {
  customerName: string;
  /** Empty = the document is made but not emailed to anyone. */
  customerEmail?: string | null;
  description: string;
  /** What was paid, VAT included. */
  amount: number;
  /** The day the money came in, YYYY-MM-DD. */
  paidOn: string;
  method: PaymentMethod;
  /** 320 = חשבונית מס/קבלה, 400 = קבלה. */
  docType: 320 | 400;
}

const isConfigured = () =>
  Boolean(process.env.GREEN_INVOICE_API_KEY && process.env.GREEN_INVOICE_API_SECRET);

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.token;
  }

  const res = await fetch(AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: process.env.GREEN_INVOICE_API_KEY,
      client_secret: process.env.GREEN_INVOICE_API_SECRET,
    }),
  });

  if (!res.ok) {
    throw new Error(`Green Invoice auth failed: ${res.status} ${await res.text()}`);
  }

  const data = (await res.json()) as { accessToken?: string; access_token?: string; expires_in?: number };
  const token = data.accessToken ?? data.access_token;
  if (!token) throw new Error("Green Invoice auth failed: no access token in response");
  cachedToken = { token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return token;
}

/** Today's date in Israel as YYYY-MM-DD — morning rejects a payment with no date (error 2426). */
function israelToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
}

async function createDocument(body: Record<string, unknown>): Promise<IssueReceiptResult> {
  const token = await getToken();
  const res = await fetch(`${API_BASE}/documents`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Green Invoice document creation failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as {
    id: string | number;
    number?: string | number;
    url?: { origin?: string; he?: string; en?: string };
  };
  return {
    documentId: String(data.id),
    documentUrl: data.url?.he ?? data.url?.origin ?? null,
    documentNumber: data.number != null ? String(data.number) : null,
  };
}

/** קבלה (type 400) for money received. The items only describe what was paid for. */
export async function issueReceipt(params: IssueReceiptParams): Promise<IssueReceiptResult> {
  if (!isConfigured()) {
    console.warn(
      `[green-invoice] Not configured — skipping receipt for ${params.customerEmail} (total ₪${params.total}).`
    );
    return { documentId: `unconfigured-${Date.now()}`, documentUrl: null };
  }

  return createDocument({
    type: 400, // קבלה
    lang: "he",
    currency: "ILS",
    description: params.items.map((i) => (i.quantity > 1 ? `${i.description} ×${i.quantity}` : i.description)).join(", ").slice(0, 250),
    // emails → morning emails the customer a link to the document;
    // attachment → the PDF is attached to that email as well.
    attachment: true,
    client: {
      name: params.customerName,
      emails: [params.customerEmail],
    },
    payment: [
      {
        type: 3, // כרטיס אשראי
        date: israelToday(),
        price: params.total,
        currency: "ILS",
      },
    ],
  });
}

/** חשבונית מס (type 305), issued when the service is given. Item prices are before VAT. */
export async function issueTaxInvoice(params: IssueTaxInvoiceParams): Promise<IssueReceiptResult> {
  if (!isConfigured()) {
    console.warn(`[green-invoice] Not configured — skipping tax invoice for ${params.customerEmail}.`);
    return { documentId: `unconfigured-${Date.now()}`, documentUrl: null };
  }

  return createDocument({
    type: 305, // חשבונית מס
    lang: "he",
    currency: "ILS",
    vatType: 0,
    attachment: true,
    client: {
      name: params.customerName,
      emails: params.customerEmail ? [params.customerEmail] : [],
    },
    income: params.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      price: item.unitPrice,
      currency: "ILS",
      vatType: params.pricesIncludeVat ? 1 : 0, // 0 = price before VAT, 1 = price includes VAT
    })),
    ...(params.linkedReceiptId && !params.linkedReceiptId.startsWith("unconfigured-")
      ? { linkedDocumentIds: [params.linkedReceiptId] }
      : {}),
  });
}

/**
 * One document for a payment that came in outside the site's checkout (bank transfer, PayBox,
 * a Grow link sent by hand). The document is dated today, as morning requires; the payment row
 * carries the day the money actually came in and how it was paid.
 */
export async function issueOutsidePaymentDocument(params: IssueOutsidePaymentParams): Promise<IssueReceiptResult> {
  if (!isConfigured()) {
    console.warn(`[green-invoice] Not configured — skipping document for ${params.customerName} (₪${params.amount}).`);
    return { documentId: `unconfigured-${Date.now()}`, documentUrl: null };
  }

  const emails = params.customerEmail ? [params.customerEmail] : [];
  const common = {
    type: params.docType,
    lang: "he",
    currency: "ILS",
    description: params.description.slice(0, 250),
    attachment: emails.length > 0,
    client: { name: params.customerName, emails },
    payment: [paymentRow(params.method, params.paidOn, params.amount)],
  };

  if (params.docType === 400) return createDocument(common);

  // חשבונית מס/קבלה: one income line, price includes VAT, equal to the payment.
  return createDocument({
    ...common,
    vatType: 0,
    income: [
      {
        description: params.description.slice(0, 250),
        quantity: 1,
        price: params.amount,
        currency: "ILS",
        vatType: 1, // price includes VAT
      },
    ],
  });
}
