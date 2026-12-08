-- AlterTable: admin-set small-sample minimum (BR-27, BR-34). Additive, with a default.
ALTER TABLE "Organization" ADD COLUMN "minSampleSize" INTEGER NOT NULL DEFAULT 30;
