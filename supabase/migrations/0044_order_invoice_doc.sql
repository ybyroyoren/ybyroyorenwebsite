-- Tax invoice (חשבונית מס) issued when a website order is marked as collected.
-- The receipt (קבלה) issued at payment stays in receipt_doc_id.
alter table orders add column if not exists invoice_doc_id text;

-- Tax invoice for an open-meal booking, issued once with the admin's "הוצאת חשבונית מס" button.
alter table meal_registrations add column if not exists invoice_doc_id text;
