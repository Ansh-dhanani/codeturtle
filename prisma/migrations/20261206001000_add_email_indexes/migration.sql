-- Indexes supporting the daily email jobs (re-engagement + digest scans).
CREATE INDEX IF NOT EXISTS "user_lastActiveAt_idx" ON "user"("lastActiveAt");
CREATE INDEX IF NOT EXISTS "user_emailOptIn_emailReEngagement_idx" ON "user"("emailOptIn", "emailReEngagement");
