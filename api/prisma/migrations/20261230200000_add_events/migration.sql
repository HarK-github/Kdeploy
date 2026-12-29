-- CreateTable
CREATE TABLE "DeploymentEvent" (
    "id" SERIAL NOT NULL,
    "deployment_id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeploymentEvent_deployment_id_idx" ON "DeploymentEvent"("deployment_id");

-- AddForeignKey
ALTER TABLE "DeploymentEvent" ADD CONSTRAINT "DeploymentEvent_deployment_id_fkey" FOREIGN KEY ("deployment_id") REFERENCES "Deployment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
