-- CreateEnum
CREATE TYPE "account_type" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "voucher_type" AS ENUM ('JOURNAL', 'PAYMENT', 'RECEIPT', 'CONTRA', 'EXPENSE', 'OPENING', 'SALES_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'REVERSAL');

-- CreateTable
CREATE TABLE "financial_years" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "label" VARCHAR(20) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "is_closed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_years_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_groups" (
    "id" UUID NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "type" "account_type" NOT NULL,

    CONSTRAINT "account_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "group_id" UUID NOT NULL,
    "system_key" VARCHAR(30),
    "is_cash" BOOLEAN NOT NULL DEFAULT false,
    "is_bank" BOOLEAN NOT NULL DEFAULT false,
    "location_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_series" (
    "type" VARCHAR(30) NOT NULL,
    "financial_year_id" UUID NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "number_series_pkey" PRIMARY KEY ("type","financial_year_id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "number" VARCHAR(40) NOT NULL,
    "type" "voucher_type" NOT NULL,
    "entry_date" DATE NOT NULL,
    "financial_year_id" UUID NOT NULL,
    "narration" VARCHAR(500) NOT NULL,
    "location_id" UUID,
    "ref_type" VARCHAR(30),
    "ref_id" UUID,
    "reversal_of_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "customer_id" UUID,
    "debit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "due_date" DATE,
    "memo" VARCHAR(200),

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "financial_years_organization_id_label_key" ON "financial_years"("organization_id", "label");

-- CreateIndex
CREATE UNIQUE INDEX "account_groups_code_key" ON "account_groups"("code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_code_key" ON "accounts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_system_key_key" ON "accounts"("system_key");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_number_key" ON "journal_entries"("number");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reversal_of_id_key" ON "journal_entries"("reversal_of_id");

-- CreateIndex
CREATE INDEX "journal_entries_entry_date_idx" ON "journal_entries"("entry_date");

-- CreateIndex
CREATE INDEX "journal_entries_ref_type_ref_id_idx" ON "journal_entries"("ref_type", "ref_id");

-- CreateIndex
CREATE INDEX "journal_lines_account_id_idx" ON "journal_lines"("account_id");

-- CreateIndex
CREATE INDEX "journal_lines_customer_id_idx" ON "journal_lines"("customer_id");

-- CreateIndex
CREATE INDEX "journal_lines_entry_id_idx" ON "journal_lines"("entry_id");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "account_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_financial_year_id_fkey" FOREIGN KEY ("financial_year_id") REFERENCES "financial_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───── Rules the database itself enforces ─────
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_one_side" CHECK (
  debit >= 0 AND credit >= 0 AND ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)));
ALTER TABLE "financial_years" ADD CONSTRAINT "financial_years_dates" CHECK (end_date > start_date);

CREATE TRIGGER journal_entries_append_only BEFORE UPDATE OR DELETE ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER journal_lines_append_only BEFORE UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Every entry must balance (checked at commit, after all its lines are written).
CREATE OR REPLACE FUNCTION check_entry_balanced() RETURNS trigger AS $$
DECLARE d numeric; c numeric; n int;
BEGIN
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0), COUNT(*) INTO d, c, n
  FROM journal_lines WHERE entry_id = NEW.id;
  IF n < 2 OR d <> c OR d = 0 THEN
    RAISE EXCEPTION 'journal_entry_not_balanced: entry % debit % credit % lines %', NEW.number, d, c, n;
  END IF;
  RETURN NULL;
END; $$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER journal_entry_balanced AFTER INSERT ON "journal_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_entry_balanced();

-- ───── Default chart of accounts ─────
INSERT INTO account_groups (id, code, name, type) VALUES
 (gen_random_uuid(),'1000','Current assets','ASSET'),
 (gen_random_uuid(),'1500','Fixed assets','ASSET'),
 (gen_random_uuid(),'2000','Current liabilities','LIABILITY'),
 (gen_random_uuid(),'3000','Capital and reserves','EQUITY'),
 (gen_random_uuid(),'4000','Sales','INCOME'),
 (gen_random_uuid(),'5000','Direct costs','EXPENSE'),
 (gen_random_uuid(),'6000','Operating expenses','EXPENSE');

INSERT INTO accounts (id, code, name, group_id, system_key, is_cash, is_bank)
SELECT gen_random_uuid(), v.code, v.name, g.id, v.sk, v.cash, v.bank FROM (VALUES
 ('1001','Cash in hand','1000','CASH',true,false),
 ('1002','Bank account','1000','BANK',false,true),
 ('1100','Customers (receivable)','1000','RECEIVABLE',false,false),
 ('1200','Finished goods stock','1000','INVENTORY',false,false),
 ('2100','CGST payable','2000','CGST_OUT',false,false),
 ('2101','SGST payable','2000','SGST_OUT',false,false),
 ('2102','IGST payable','2000','IGST_OUT',false,false),
 ('3001','Owner capital','3000','CAPITAL',false,false),
 ('3002','Opening balance equity','3000','OPENING_EQUITY',false,false),
 ('4001','Feed sales','4000','SALES',false,false),
 ('4002','Sales returns','4000','SALES_RETURNS',false,false),
 ('4003','Round off','4000','ROUND_OFF',false,false),
 ('5001','Cost of goods sold','5000','COGS',false,false),
 ('5002','Stock received (finished goods)','5000','PRODUCTION',false,false),
 ('6100','Salaries','6000',NULL,false,false),
 ('6200','Rent','6000',NULL,false,false),
 ('6300','Transport and freight','6000',NULL,false,false),
 ('6400','Electricity and utilities','6000',NULL,false,false),
 ('6500','Marketing','6000',NULL,false,false),
 ('6600','Repairs and maintenance','6000',NULL,false,false),
 ('6700','Bank charges','6000',NULL,false,false),
 ('6800','Office and admin','6000',NULL,false,false),
 ('6900','Other expenses','6000',NULL,false,false)
) AS v(code,name,grp,sk,cash,bank) JOIN account_groups g ON g.code = v.grp;
