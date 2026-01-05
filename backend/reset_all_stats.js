require('dotenv').config({ silent: true });
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function resetAllStats() {
  try {
    console.log('🗑️  Очищаю всю статистику и историю...\n');

    // Удаляем все tracked coins
    const deletedCoins = await prisma.tradedCoin.deleteMany({});
    console.log(`✅ Удалено TradedCoin записей: ${deletedCoins.count}`);

    // Удаляем историю сделок
    const deletedTrades = await prisma.trade_history.deleteMany({});
    console.log(`✅ Удалено trade_history записей: ${deletedTrades.count}`);

    // Удаляем сигналы
    const deletedSignals = await prisma.trading_signals.deleteMany({});
    console.log(`✅ Удалено trading_signals записей: ${deletedSignals.count}`);

    // Удаляем виртуальные позиции
    const deletedPositions = await prisma.virtual_positions.deleteMany({});
    console.log(`✅ Удалено virtual_positions записей: ${deletedPositions.count}`);

    console.log('\n🎉 Вся статистика очищена! Можно начинать заново.');

  } catch (error) {
    console.error('❌ Ошибка:', error.message);
  } finally {
    await prisma.$disconnect();
  }
}

resetAllStats();
