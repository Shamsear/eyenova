import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

let extendedSchemaPromise: Promise<void> | null = null;

/**
 * Ensures runtime columns added after initial deployment exist on live Postgres DBs.
 */
export function ensureExtendedSchema(): Promise<void> {
  if (!extendedSchemaPromise) {
    extendedSchemaPromise = (async () => {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "CashRegisterShift" ADD COLUMN IF NOT EXISTS "fawranSales" DECIMAL(12, 2) NOT NULL DEFAULT 0.00`
      );
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "discountQar" DECIMAL(12, 2) NOT NULL DEFAULT 0.00`
      );
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "SupplierPayment" ADD COLUMN IF NOT EXISTS "discountQar" DECIMAL(12, 2) NOT NULL DEFAULT 0.00`
      );
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "SupplierPayment" ADD COLUMN IF NOT EXISTS "commissionQar" DECIMAL(12, 2) NOT NULL DEFAULT 0.00`
      );
    })().catch((err) => {
      extendedSchemaPromise = null;
      throw err;
    });
  }
  return extendedSchemaPromise;
}
