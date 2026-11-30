CREATE TABLE "NotificationRuleDailyRun" (
    "date" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "leaseOwner" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    CONSTRAINT "NotificationRuleDailyRun_pkey" PRIMARY KEY ("date")
);
CREATE TABLE "NotificationRuleDailyDelivery" (
    "date" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NotificationRuleDailyDelivery_pkey" PRIMARY KEY ("date", "ruleId", "clientId")
);
