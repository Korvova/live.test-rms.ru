-- AlterTable
ALTER TABLE "TradedCoin" ADD COLUMN "isBlacklisted" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "TradedCoin_isBlacklisted_idx" ON "TradedCoin"("isBlacklisted");
