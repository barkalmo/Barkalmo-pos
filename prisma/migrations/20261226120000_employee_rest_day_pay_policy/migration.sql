ALTER TABLE "EmployeePayProfile"
  ADD COLUMN "restDayPayTreatment" VARCHAR(20) NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN "restDayPaidHours" DECIMAL(5,2) NOT NULL DEFAULT 8;

ALTER TABLE "PayrollLine"
  ADD COLUMN "restDayPayTreatment" VARCHAR(20) NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN "restDayDays" DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "restDayHours" DECIMAL(10,2) NOT NULL DEFAULT 0;

ALTER TABLE "EmployeePayProfile"
  ADD CONSTRAINT "EmployeePayProfile_restDayPayTreatment_check"
  CHECK ("restDayPayTreatment" IN ('PAID', 'UNPAID')),
  ADD CONSTRAINT "EmployeePayProfile_restDayPaidHours_check"
  CHECK ("restDayPaidHours" >= 0 AND "restDayPaidHours" <= 24);

ALTER TABLE "PayrollLine"
  ADD CONSTRAINT "PayrollLine_restDayPayTreatment_check"
  CHECK ("restDayPayTreatment" IN ('PAID', 'UNPAID'));
