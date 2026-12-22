-- CreateTable
CREATE TABLE "visits" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "visit_date" DATE NOT NULL,
    "purpose" VARCHAR(200) NOT NULL,
    "notes" VARCHAR(1000),
    "outcome" VARCHAR(300),
    "next_follow_up" DATE,
    "follow_up_done" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_targets" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "bags" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "visits_employee_id_visit_date_idx" ON "visits"("employee_id", "visit_date");

-- CreateIndex
CREATE INDEX "visits_next_follow_up_idx" ON "visits"("next_follow_up");

-- CreateIndex
CREATE UNIQUE INDEX "sales_targets_employee_id_month_key" ON "sales_targets"("employee_id", "month");

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_positive" CHECK (bags > 0 AND EXTRACT(DAY FROM month) = 1);
