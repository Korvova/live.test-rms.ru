require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function closeAllPositions() {
  try {
    const client = new RestClientV5({
      key: process.env.BYBIT_DEMO_API_KEY,
      secret: process.env.BYBIT_DEMO_API_SECRET,
      demoTrading: true,
    });

    console.log('📊 Получаем все открытые позиции...\n');

    const positions = await client.getPositionInfo({
      category: 'linear',
      settleCoin: 'USDT',
    });

    const openPositions = positions.result.list.filter(p => parseFloat(p.size) > 0);

    console.log(`Найдено открытых позиций: ${openPositions.length}\n`);

    if (openPositions.length === 0) {
      console.log('✅ Нет открытых позиций для закрытия');
      return;
    }

    for (const pos of openPositions) {
      const symbol = pos.symbol;
      const size = parseFloat(pos.size);
      const side = pos.side; // "Buy" или "Sell"
      const closeSide = side === 'Buy' ? 'Sell' : 'Buy';
      const positionIdx = pos.positionIdx; // Используем positionIdx из позиции

      console.log(`Закрываю ${symbol}: ${side} ${size} (positionIdx: ${positionIdx})`);

      try {
        const order = await client.submitOrder({
          category: 'linear',
          symbol: symbol,
          side: closeSide,
          orderType: 'Market',
          qty: size.toString(),
          positionIdx: positionIdx,
          reduceOnly: true,
        });

        if (order.retCode === 0) {
          console.log(`✅ ${symbol} закрыт`);
        } else {
          console.log(`❌ ${symbol} ошибка: ${order.retMsg}`);
        }
      } catch (error) {
        console.log(`❌ ${symbol} ошибка: ${error.message}`);
      }
    }

    console.log('\n✅ Все позиции закрыты!');

  } catch (error) {
    console.error('❌ Ошибка:', error.message);
  } finally {
    await prisma.$disconnect();
  }
}

closeAllPositions();
