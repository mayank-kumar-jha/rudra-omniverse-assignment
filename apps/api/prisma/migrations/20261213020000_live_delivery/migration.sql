CREATE TYPE "DeliveryMode" AS ENUM ('MOCK', 'LIVE');

ALTER TABLE "PublishJob"
    ADD COLUMN "deliveryMode" "DeliveryMode" NOT NULL DEFAULT 'MOCK',
    ADD COLUMN "liveCredential" TEXT,
    ADD COLUMN "liveSessionHash" TEXT,
    ADD COLUMN "submissionStartedAt" TIMESTAMP(3),
    ADD COLUMN "remoteContainerId" TEXT;
