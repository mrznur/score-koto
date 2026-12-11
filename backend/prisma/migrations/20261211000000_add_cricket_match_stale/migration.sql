-- AlterTable
ALTER TABLE "CricketMatch" ADD COLUMN "stale" BOOLEAN NOT NULL DEFAULT false;

-- Retire only matches that disappeared while active; scheduled/history rows remain queryable.
CREATE INDEX "CricketMatch_stale_idx" ON "CricketMatch"("stale");
