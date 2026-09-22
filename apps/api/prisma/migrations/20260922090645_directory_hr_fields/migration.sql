-- The directory's own HR fields, which it has carried all along.
--
-- `ts-EmployeeID` is the payroll number HR quotes when they ask about somebody.
-- `ts-EmploymentStatus` is Active / Inactive / Medical Leave on this forest; it
-- is RECORDED and deliberately not wired to `isActive`, which comes from
-- userAccountControl. Fifteen people are Inactive there with an enabled account,
-- and one is on Medical Leave and still staff — connecting the two would
-- deactivate all sixteen on the next sync, which is a decision about pay rather
-- than a mapping.
--
-- Hand-written for the third time and for the same reason: `prisma migrate dev`
-- will not generate without resetting the database, because it reads the
-- full-text GIN and trigram indexes as drift on every run.
ALTER TABLE "User" ADD COLUMN "employeeId" VARCHAR(32);
ALTER TABLE "User" ADD COLUMN "employmentStatus" VARCHAR(64);

-- Reconciling with HR means looking somebody up by the number on their payslip.
CREATE INDEX "User_employeeId_idx" ON "User" ("employeeId") WHERE "employeeId" IS NOT NULL;
