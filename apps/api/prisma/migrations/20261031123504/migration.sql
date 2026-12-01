-- AlterTable
ALTER TABLE "WebhookEvent" ADD COLUMN     "bodyText" TEXT,
ADD COLUMN     "contentType" TEXT,
ADD COLUMN     "sourceIp" TEXT;
