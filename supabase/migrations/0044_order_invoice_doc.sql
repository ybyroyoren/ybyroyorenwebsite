-- Tax invoice (חשבונית מס) issued when a website order is marked as collected.
-- The receipt (קבלה) issued at payment stays in receipt_doc_id.
alter table orders add column if not exists invoice_doc_id text;
