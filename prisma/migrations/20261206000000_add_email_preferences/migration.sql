-- Email consent, preferences, activity tracking, and send log.
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailOptIn" BOOLEAN;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailConsentAskedAt" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailConsentSnoozedUntil" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailReviewUpdates" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailProductUpdates" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailSubscriptionUpdates" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailReEngagement" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "emailUnsubscribeToken" TEXT;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "lastActiveAt" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "lastEmailAt" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "reEngagementStage" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "lastReEngagementAt" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "usageWarningPeriod" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "user_emailUnsubscribeToken_key" ON "user"("emailUnsubscribeToken");
CREATE INDEX IF NOT EXISTS "user_lastActiveAt_idx" ON "user"("lastActiveAt");

CREATE TABLE IF NOT EXISTS "email_log" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "provider" TEXT,
  "status" TEXT NOT NULL,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "email_log_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "email_log_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "email_log_userId_createdAt_idx" ON "email_log"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "email_log_status_createdAt_idx" ON "email_log"("status", "createdAt");
