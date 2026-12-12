-- AlterTable
ALTER TABLE "Delivery" ADD COLUMN     "cycleStartAttempt" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "replayCount" INTEGER NOT NULL DEFAULT 0;
