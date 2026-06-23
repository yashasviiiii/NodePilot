-- AlterTable
ALTER TABLE "Services" ADD COLUMN     "autoscaling" JSONB,
ADD COLUMN     "healthCheck" JSONB,
ADD COLUMN     "nodeSelector" TEXT,
ADD COLUMN     "simulatedCpu" INTEGER;
