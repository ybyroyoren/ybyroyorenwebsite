-- Payments that came in outside the site's own checkout (bank transfer, PayBox, a Grow link
-- sent by hand, ...). Each row gets one document from Green Invoice, issued from the admin
-- ("מסמכים לתשלומים מבחוץ"), so no income document has to be made by hand in Green Invoice.
-- Only the server (service role) reads or writes this table.
create table if not exists outside_payments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- where the row came from: 'manual' (added in the admin) or 'grow' (a Grow transaction notice)
  source text not null default 'manual' check (source in ('manual', 'grow')),
  -- the payment's id at its source (Grow transaction id), so one payment is never documented twice
  external_id text unique,
  customer_name text not null,
  customer_email text,
  amount numeric(10, 2) not null check (amount > 0),
  paid_on date not null,
  -- bank_transfer | credit_card | bit | paybox | cash
  method text not null check (method in ('bank_transfer', 'credit_card', 'bit', 'paybox', 'cash')),
  description text not null,
  -- 320 = חשבונית מס/קבלה (service already given), 400 = קבלה (service still ahead)
  doc_type int not null default 320 check (doc_type in (320, 400)),
  -- draft -> issuing -> issued ; failed keeps the last error and can be pressed again
  status text not null default 'draft' check (status in ('draft', 'issuing', 'issued', 'failed')),
  doc_id text,
  doc_number text,
  doc_url text,
  error text,
  issued_at timestamptz
);

alter table outside_payments enable row level security;
