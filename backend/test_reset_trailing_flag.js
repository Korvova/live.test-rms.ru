require('dotenv').config({ silent: true });
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function resetFlag() {
  try {
    const symbol = 'BTCUSDT';

    console.log(`Resetting trailingActive flag for ${symbol}...`);

    const result = await prisma.tradedCoin.update({
      where: { symbol },
      data: { trailingActive: false },
    });

    console.log('✅ Flag reset:', result);
    console.log('\n🔄 Now the next position update should trigger notification!');

  } catch (error) {
    console.error('❌ Error:', error.message);
  } finally {
    await prisma.$disconnect();
  }
}

resetFlag();
