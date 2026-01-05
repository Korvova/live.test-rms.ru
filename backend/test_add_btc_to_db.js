require('dotenv').config({ silent: true });
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function addBTCPosition() {
  try {
    const symbol = 'BTCUSDT';
    const entryPrice = 90292.5;

    console.log(`Adding ${symbol} to database...`);

    const coin = await prisma.tradedCoin.upsert({
      where: { symbol },
      update: {
        isActive: true,
        positionType: 'LONG',
        entryPrice: entryPrice,
        stopLoss: entryPrice * 0.99,
        trailingActive: false, // ВАЖНО: false, чтобы уведомление отправилось
        updatedAt: new Date(),
      },
      create: {
        symbol,
        isActive: true,
        positionType: 'LONG',
        entryPrice: entryPrice,
        stopLoss: entryPrice * 0.99,
        trailingActive: false,
        fibStep: 0,
        virtualBalance: 10.0,
      },
    });

    console.log('✅ Position added to database:', coin);
    console.log('\n🔍 Now WebSocket can detect trailing activation for BTCUSDT!');
    console.log('Monitoring for position updates...');

  } catch (error) {
    console.error('❌ Error:', error.message);
  } finally {
    await prisma.$disconnect();
  }
}

addBTCPosition();
