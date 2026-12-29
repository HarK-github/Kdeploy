-- AlterTable
ALTER TABLE "Deployment" ADD COLUMN     "available" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "commit_sha" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "live_deployment_id" TEXT;
