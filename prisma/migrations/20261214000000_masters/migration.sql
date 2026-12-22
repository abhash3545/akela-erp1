-- CreateEnum
CREATE TYPE "customer_category" AS ENUM ('DEALER', 'DISTRIBUTOR', 'FARMER', 'RETAILER');

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "location_id" UUID;

-- CreateTable
CREATE TABLE "grades" (
    "id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,

    CONSTRAINT "grades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feed_types" (
    "id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,

    CONSTRAINT "feed_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "sku" VARCHAR(30) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "grade_id" UUID NOT NULL,
    "feed_type_id" UUID NOT NULL,
    "weight_per_bag_g" INTEGER NOT NULL,
    "hsn_code" VARCHAR(8) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "business_name" VARCHAR(200) NOT NULL,
    "contact_person" VARCHAR(200),
    "mobile" CHAR(10) NOT NULL,
    "email" VARCHAR(200),
    "address" VARCHAR(500) NOT NULL,
    "district" VARCHAR(100) NOT NULL,
    "state_code" CHAR(2) NOT NULL,
    "gstin" CHAR(15),
    "category" "customer_category" NOT NULL,
    "territory" VARCHAR(100),
    "assigned_executive_id" UUID,
    "location_id" UUID,
    "credit_limit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit_days" INTEGER NOT NULL DEFAULT 0,
    "notes" VARCHAR(2000),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "grades_name_key" ON "grades"("name");

-- CreateIndex
CREATE UNIQUE INDEX "feed_types_name_key" ON "feed_types"("name");

-- CreateIndex
CREATE UNIQUE INDEX "products_sku_key" ON "products"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "customers_number_key" ON "customers"("number");

-- CreateIndex
CREATE INDEX "customers_organization_id_assigned_executive_id_idx" ON "customers"("organization_id", "assigned_executive_id");

-- CreateIndex
CREATE INDEX "customers_mobile_idx" ON "customers"("mobile");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_feed_type_id_fkey" FOREIGN KEY ("feed_type_id") REFERENCES "feed_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_assigned_executive_id_fkey" FOREIGN KEY ("assigned_executive_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "products"
  ADD CONSTRAINT "products_sku_format" CHECK ("sku" ~ '^[A-Z0-9_-]+$'),
  ADD CONSTRAINT "products_weight_positive" CHECK ("weight_per_bag_g" > 0),
  ADD CONSTRAINT "products_hsn_format" CHECK ("hsn_code" ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'),
  ADD CONSTRAINT "products_gst_range" CHECK ("gst_rate" >= 0 AND "gst_rate" <= 100);

ALTER TABLE "customers"
  ADD CONSTRAINT "customers_mobile_format" CHECK ("mobile" ~ '^[6-9][0-9]{9}$'),
  ADD CONSTRAINT "customers_state_code_format" CHECK ("state_code" ~ '^[0-9]{2}$'),
  ADD CONSTRAINT "customers_gstin_format" CHECK ("gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  ADD CONSTRAINT "customers_gstin_state" CHECK (left("gstin", 2) = "state_code"),
  ADD CONSTRAINT "customers_credit_not_negative" CHECK ("credit_limit" >= 0 AND "credit_days" >= 0);

-- The grades and feed types named in the business brief
INSERT INTO "grades" ("id", "name") SELECT gen_random_uuid(), n FROM unnest(ARRAY['Premium', 'Heavy', 'Healthy']) n;
INSERT INTO "feed_types" ("id", "name") SELECT gen_random_uuid(), n FROM unnest(ARRAY['Pre-starter', 'Starter', 'Finisher']) n;

-- Existing installations: let non-owner roles read the catalogue
INSERT INTO "role_permissions" ("role_id", "module", "action")
  SELECT "id", 'products', 'view' FROM "roles"
  WHERE "name" IN ('Sales Head', 'Sales Executive', 'Accounts Manager', 'Warehouse Manager', 'Outlet Manager', 'Purchase Manager')
  ON CONFLICT DO NOTHING;
