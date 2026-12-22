-- Narration (discount and other remarks) on invoices. Not covered by the invoice_guard trigger, so it stays editable on live invoices.
ALTER TABLE "invoices" ADD COLUMN "narration" VARCHAR(1000);
