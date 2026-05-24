import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Applying raw PostgreSQL CHECK constraints to Inventory table...');
  
  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "Inventory" 
      ADD CONSTRAINT "stock_positive" 
      CHECK ("totalStock" >= 0 AND "reservedStock" >= 0);
    `);
    console.log('✅ Integrity constraints applied successfully! Negative stock is now impossible at the DB level.');
  } catch (error: any) {
    if (error.message.includes('already exists')) {
      console.log('✅ Constraints already exist. No action needed.');
    } else {
      console.error('❌ Failed to apply constraints:', error);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main();
