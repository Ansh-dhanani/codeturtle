-- CreateTable
CREATE TABLE "review_feedback" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "findingKey" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "review_feedback_userId_idx" ON "review_feedback"("userId");

-- CreateIndex
CREATE INDEX "review_feedback_reviewId_idx" ON "review_feedback"("reviewId");

-- CreateIndex
CREATE INDEX "review_feedback_reviewId_findingKey_idx" ON "review_feedback"("reviewId", "findingKey");

-- AddForeignKey
ALTER TABLE "review_feedback" ADD CONSTRAINT "review_feedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_feedback" ADD CONSTRAINT "review_feedback_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "code_review"("id") ON DELETE CASCADE ON UPDATE CASCADE;
