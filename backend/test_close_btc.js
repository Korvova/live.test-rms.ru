require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function closeBTC() {
  try {
    const client = new RestClientV5({
      key: process.env.BYBIT_DEMO_API_KEY,
      secret: process.env.BYBIT_DEMO_API_SECRET,
      demoTrading: true,
    });

    const symbol = 'BTCUSDT';

    console.log(`Closing ${symbol} position...`);

    // Получаем позицию
    const positions = await client.getPositionInfo({
      category: 'linear',
      symbol: symbol,
    });

    const pos = positions.result.list[0];
    const size = parseFloat(pos.size);

    if (size === 0) {
      console.log('No position to close');
      return;
    }

    const side = pos.side === 'Buy' ? 'Sell' : 'Buy';

    console.log(`Closing ${pos.side} position, size: ${size}`);

    // Закрываем позицию
    const order = await client.submitOrder({
      category: 'linear',
      symbol: symbol,
      side: side,
      orderType: 'Market',
      qty: size.toString(),
      positionIdx: 0,
      reduceOnly: true,
    });

    console.log('✅ Position closed:', order.result.orderId);

    // Обновляем БД
    await prisma.tradedCoin.update({
      where: { symbol },
      data: {
        isActive: false,
        positionType: null,
        entryPrice: null,
        stopLoss: null,
        trailingActive: false,
      },
    });

    console.log('✅ Database updated');

  } catch (error) {
    console.error('❌ Error:', error.message);
  } finally {
    await prisma.$disconnect();
  }
}

closeBTC();
