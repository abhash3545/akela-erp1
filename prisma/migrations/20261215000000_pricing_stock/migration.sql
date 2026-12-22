-- CreateEnum
CREATE TYPE "movement_type" AS ENUM ('OPENING', 'RECEIPT', 'TRANSFER_OUT', 'TRANSFER_IN', 'DISPATCH', 'SALES_RETURN', 'DAMAGE', 'EXPIRY', 'COUNT_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "stock_doc_type" AS ENUM ('OPENING', 'RECEIPT', 'DAMAGE', 'EXPIRY', 'COUNT');

-- CreateEnum
CREATE TYPE "transfer_status" AS ENUM ('SUBMITTED', 'IN_TRANSIT', 'RECEIVED', 'REJECTED');

-- CreateTable
CREATE TABLE "price_rules" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "category" "customer_category",
    "customer_id" UUID,
    "location_id" UUID,
    "rate" DECIMAL(12,2) NOT NULL,
    "effective_from" DATE NOT NULL,
    "reason" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balances" (
    "location_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "bags" INTEGER NOT NULL,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("location_id","product_id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "posting_date" DATE NOT NULL,
    "location_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "type" "movement_type" NOT NULL,
    "bags" INTEGER NOT NULL,
    "unit_cost" DECIMAL(12,2),
    "ref_type" VARCHAR(30) NOT NULL,
    "ref_id" VARCHAR(64) NOT NULL,
    "note" VARCHAR(500),
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_documents" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "type" "stock_doc_type" NOT NULL,
    "location_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "doc_date" DATE NOT NULL,
    "bags" INTEGER NOT NULL,
    "book_bags" INTEGER,
    "unit_cost" DECIMAL(12,2),
    "reference" VARCHAR(100),
    "note" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "from_location_id" UUID NOT NULL,
    "to_location_id" UUID NOT NULL,
    "status" "transfer_status" NOT NULL DEFAULT 'SUBMITTED',
    "note" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "received_by_id" UUID,
    "received_at" TIMESTAMPTZ(3),

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_lines" (
    "id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "bags_sent" INTEGER NOT NULL,
    "bags_received" INTEGER,

    CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "price_rules_product_id_effective_from_idx" ON "price_rules"("product_id", "effective_from");

-- CreateIndex
CREATE INDEX "stock_movements_location_id_product_id_posting_date_idx" ON "stock_movements"("location_id", "product_id", "posting_date");

-- CreateIndex
CREATE INDEX "stock_movements_ref_type_ref_id_idx" ON "stock_movements"("ref_type", "ref_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_documents_number_key" ON "stock_documents"("number");

-- CreateIndex
CREATE INDEX "stock_documents_location_id_doc_date_idx" ON "stock_documents"("location_id", "doc_date");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_number_key" ON "stock_transfers"("number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_lines_transfer_id_product_id_key" ON "stock_transfer_lines"("transfer_id", "product_id");

-- AddForeignKey
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER price_rules_no_change BEFORE UPDATE OR DELETE ON "price_rules" FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER stock_movements_no_change BEFORE UPDATE OR DELETE ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER stock_documents_no_change BEFORE UPDATE OR DELETE ON "stock_documents" FOR EACH ROW EXECUTE FUNCTION forbid_change();

ALTER TABLE "price_rules"
  ADD CONSTRAINT "price_rules_rate_not_negative" CHECK ("rate" >= 0),
  ADD CONSTRAINT "price_rules_one_target" CHECK (("category" IS NOT NULL) <> ("customer_id" IS NOT NULL)),
  ADD CONSTRAINT "price_rules_outlet_needs_category" CHECK ("location_id" IS NULL OR "category" IS NOT NULL);

ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_non_negative" CHECK ("bags" >= 0);
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_nonzero" CHECK ("bags" <> 0);
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_bags_valid" CHECK ("bags" >= 0 AND ("type" = 'COUNT' OR "bags" > 0));
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_different_places" CHECK ("from_location_id" <> "to_location_id");
ALTER TABLE "stock_transfer_lines"
  ADD CONSTRAINT "stock_transfer_lines_sent_positive" CHECK ("bags_sent" > 0),
  ADD CONSTRAINT "stock_transfer_lines_received_valid" CHECK ("bags_received" IS NULL OR ("bags_received" >= 0 AND "bags_received" <= "bags_sent"));

-- Existing installations: new default permissions
INSERT INTO "role_permissions" ("role_id", "module", "action")
  SELECT "id", 'inventory', 'approve' FROM "roles" WHERE "name" = 'Warehouse Manager'
  ON CONFLICT DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "module", "action")
  SELECT "id", 'inventory', 'view' FROM "roles" WHERE "name" = 'Accounts Manager'
  ON CONFLICT DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "module", "action")
  SELECT "id", 'inventory', 'edit' FROM "roles" WHERE "name" = 'Outlet Manager'
  ON CONFLICT DO NOTHING;
