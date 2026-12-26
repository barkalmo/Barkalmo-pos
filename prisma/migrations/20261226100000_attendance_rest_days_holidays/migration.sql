-- Attendance, recurring rest days and branch public holidays.
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'REST_DAY', 'PUBLIC_HOLIDAY', 'LEAVE');

ALTER TABLE "EmployeePayProfile"
  ADD COLUMN "payBasis" VARCHAR(20) NOT NULL DEFAULT 'FIXED_MONTHLY';

ALTER TABLE "PayrollLine"
  ADD COLUMN "attendanceDays" DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "attendanceHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN "payBasis" VARCHAR(20) NOT NULL DEFAULT 'FIXED_MONTHLY';

CREATE TABLE "RestDaySchedule" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  "weekdays" INTEGER[] NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "effectiveTo" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RestDaySchedule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RestDaySchedule_organizationId_branchId_membershipId_effectiveFrom_idx"
  ON "RestDaySchedule"("organizationId","branchId","membershipId","effectiveFrom");
ALTER TABLE "RestDaySchedule"
  ADD CONSTRAINT "RestDaySchedule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "RestDaySchedule_organizationId_branchId_fkey" FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "RestDaySchedule_organizationId_membershipId_fkey" FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PublicHoliday" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "holidayDate" DATE NOT NULL,
  "paid" BOOLEAN NOT NULL DEFAULT TRUE,
  "paidHours" DECIMAL(5,2) NOT NULL DEFAULT 8,
  "appliesToAll" BOOLEAN NOT NULL DEFAULT TRUE,
  "membershipIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PublicHoliday_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PublicHoliday_branchId_holidayDate_name_key" ON "PublicHoliday"("branchId","holidayDate","name");
CREATE INDEX "PublicHoliday_organizationId_branchId_holidayDate_idx" ON "PublicHoliday"("organizationId","branchId","holidayDate");
ALTER TABLE "PublicHoliday"
  ADD CONSTRAINT "PublicHoliday_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "PublicHoliday_organizationId_branchId_fkey" FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AttendanceRecord" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  "workDate" DATE NOT NULL,
  "status" "AttendanceStatus" NOT NULL,
  "clockIn" TIMESTAMP(3),
  "clockOut" TIMESTAMP(3),
  "hoursWorked" DECIMAL(8,2) NOT NULL DEFAULT 0,
  "note" VARCHAR(500),
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AttendanceRecord_branchId_membershipId_workDate_key" ON "AttendanceRecord"("branchId","membershipId","workDate");
CREATE INDEX "AttendanceRecord_organizationId_branchId_workDate_status_idx" ON "AttendanceRecord"("organizationId","branchId","workDate","status");
CREATE INDEX "AttendanceRecord_organizationId_membershipId_workDate_idx" ON "AttendanceRecord"("organizationId","membershipId","workDate");
ALTER TABLE "AttendanceRecord"
  ADD CONSTRAINT "AttendanceRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "AttendanceRecord_organizationId_branchId_fkey" FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "AttendanceRecord_organizationId_membershipId_fkey" FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE;
