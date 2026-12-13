-- AlterTable
ALTER TABLE "user" ADD COLUMN "isSpecialLimitless" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "subscription" ADD COLUMN "compProStartsAt" TIMESTAMP(3);
