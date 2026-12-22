-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "location_type" AS ENUM ('CENTRAL_WAREHOUSE', 'GODOWN', 'OUTLET');

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "state_code" CHAR(2) NOT NULL,
    "gstin" CHAR(15),
    "address" VARCHAR(500) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "locations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "type" "location_type" NOT NULL,
    "state_code" CHAR(2) NOT NULL,
    "district" VARCHAR(100),
    "address" VARCHAR(500) NOT NULL,
    "gstin" CHAR(15),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_code_key" ON "organizations"("code");

-- CreateIndex
CREATE INDEX "locations_organization_id_type_idx" ON "locations"("organization_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "locations_organization_id_code_key" ON "locations"("organization_id", "code");

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity rules Prisma's schema language cannot express
ALTER TABLE "organizations"
  ADD CONSTRAINT "organizations_code_format" CHECK ("code" ~ '^[A-Z0-9_-]+$'),
  ADD CONSTRAINT "organizations_name_not_blank" CHECK (btrim("name") <> ''),
  ADD CONSTRAINT "organizations_state_code_format" CHECK ("state_code" ~ '^[0-9]{2}$'),
  ADD CONSTRAINT "organizations_gstin_format" CHECK ("gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  ADD CONSTRAINT "organizations_gstin_state" CHECK (left("gstin", 2) = "state_code");

ALTER TABLE "locations"
  ADD CONSTRAINT "locations_code_format" CHECK ("code" ~ '^[A-Z0-9_-]+$'),
  ADD CONSTRAINT "locations_name_not_blank" CHECK (btrim("name") <> ''),
  ADD CONSTRAINT "locations_state_code_format" CHECK ("state_code" ~ '^[0-9]{2}$'),
  ADD CONSTRAINT "locations_gstin_format" CHECK ("gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  ADD CONSTRAINT "locations_gstin_state" CHECK (left("gstin", 2) = "state_code");

CREATE UNIQUE INDEX "locations_one_central_warehouse"
  ON "locations" ("organization_id") WHERE "type" = 'CENTRAL_WAREHOUSE';
