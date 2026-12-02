-- AlterTable
ALTER TABLE "Usuario" ADD COLUMN     "resetTokenExpira" TIMESTAMP(3),
ADD COLUMN     "resetTokenHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_resetTokenHash_key" ON "Usuario"("resetTokenHash");
