const express = require('express');
const router = express.Router();
const prisma = require('../lib/prisma');
const marketScanner = require('../services/marketScanner');
const tradingEngine = require('../services/tradingEngine');

// GET /api/scanner/coins - список отслеживаемых монет
router.get('/coins', async (req, res) => {
  try {
    const coins = await prisma.tradedCoin.findMany({
      orderBy: { updatedAt: 'desc' }
    });

    res.json({
      count: coins.length,
      coins: coins
    });
  } catch (error) {
    console.error('Error getting coins:', error);
    res.status(500).json({ error: 'Failed to get coins', message: error.message });
  }
});

// GET /api/scanner/status - проверить статус сканера
router.get('/status', (req, res) => {
  res.json({
    isRunning: marketScanner.isRunning,
    symbolsCount: marketScanner.symbols.length,
    mode: tradingEngine.isDemo ? 'demo' : 'live'
  });
});

// GET /api/scanner/stats - статистика по монетам
router.get('/stats', async (req, res) => {
  try {
    const coins = await prisma.tradedCoin.findMany();

    const stats = {
      totalCoins: coins.length,
      activePositions: coins.filter(c => c.isActive).length,
      totalTrades: coins.reduce((sum, c) => sum + c.totalTrades, 0),
      totalWins: coins.reduce((sum, c) => sum + c.winCount, 0),
      totalLosses: coins.reduce((sum, c) => sum + c.lossCount, 0),
      totalLongs: coins.reduce((sum, c) => sum + c.longCount, 0),
      totalShorts: coins.reduce((sum, c) => sum + c.shortCount, 0),
      totalVirtualBalance: coins.reduce((sum, c) => sum + c.virtualBalance, 0),
    };

    stats.winRate = stats.totalTrades > 0
      ? ((stats.totalWins / stats.totalTrades) * 100).toFixed(2)
      : 0;

    res.json(stats);
  } catch (error) {
    console.error('Error getting stats:', error);
    res.status(500).json({ error: 'Failed to get stats', message: error.message });
  }
});

// GET /api/scanner/positions - получить открытые позиции
router.get('/positions', async (req, res) => {
  try {
    const positions = await prisma.tradedCoin.findMany({
      where: { isActive: true },
      orderBy: { updatedAt: 'desc' }
    });

    res.json({
      count: positions.length,
      positions: positions
    });
  } catch (error) {
    console.error('Error getting positions:', error);
    res.status(500).json({ error: 'Failed to get positions', message: error.message });
  }
});

// GET /api/scanner/bybit-positions - получить реальные позиции с Bybit
router.get('/bybit-positions', async (req, res) => {
  try {
    const data = await tradingEngine.getAllBybitPositions();

    res.json({
      balance: data.balance,
      positionsCount: data.positionsCount,
      positions: data.positions.map(p => ({
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        positionIdx: p.positionIdx,
        avgPrice: p.avgPrice,
        unrealisedPnl: p.unrealisedPnl,
        leverage: p.leverage,
      })),
      mode: tradingEngine.isDemo ? 'DEMO' : 'LIVE',
    });
  } catch (error) {
    console.error('Error getting Bybit positions:', error);
    res.status(500).json({ error: 'Failed to get Bybit positions', message: error.message });
  }
});

// GET /api/scanner/trade-history - получить историю закрытых сделок
router.get('/trade-history', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 20;

    const history = await tradingEngine.client.getClosedPnL({
      category: 'linear',
      limit: limit,
    });

    const trades = history.result?.list || [];

    res.json({
      count: trades.length,
      trades: trades.map(t => ({
        symbol: t.symbol,
        side: t.side,
        qty: t.qty,
        avgEntryPrice: t.avgEntryPrice,
        avgExitPrice: t.avgExitPrice,
        closedPnl: t.closedPnl,
        leverage: t.leverage,
        updatedTime: new Date(parseInt(t.updatedTime)).toLocaleString(),
      })),
    });
  } catch (error) {
    console.error('Error getting trade history:', error);
    res.status(500).json({ error: 'Failed to get trade history', message: error.message });
  }
});

// POST /api/scanner/start - запустить сканер
router.post('/start', async (req, res) => {
  try {
    if (marketScanner.isRunning) {
      return res.status(400).json({ error: 'Scanner is already running' });
    }

    // Инициализируем и запускаем сканер (подписка на сигналы уже выполнена в index.js)
    await marketScanner.initialize();

    // Запускаем мониторинг позиций каждую минуту
    const monitorInterval = setInterval(async () => {
      if (!marketScanner.isRunning) {
        clearInterval(monitorInterval);
        return;
      }

      await tradingEngine.monitorPositions();
      await tradingEngine.checkClosedPositions();
    }, 60000); // Каждую минуту

    res.json({
      success: true,
      message: 'Scanner started successfully',
      symbolsCount: marketScanner.symbols.length
    });
  } catch (error) {
    console.error('Error starting scanner:', error);
    res.status(500).json({ error: 'Failed to start scanner', message: error.message });
  }
});

// POST /api/scanner/stop - остановить сканер
router.post('/stop', async (req, res) => {
  try {
    await marketScanner.stop();
    tradingEngine.stop();

    res.json({
      success: true,
      message: 'Scanner stopped successfully'
    });
  } catch (error) {
    console.error('Error stopping scanner:', error);
    res.status(500).json({ error: 'Failed to stop scanner', message: error.message });
  }
});

// POST /api/scanner/test-signal - создать тестовую сделку (только для DEMO)
router.post('/test-signal', async (req, res) => {
  try {
    const settings = await prisma.tradingSettings.findFirst();
    const isDemo = settings?.mode === 'demo';

    if (!isDemo) {
      return res.status(400).json({ error: 'Test signal only available in DEMO mode' });
    }

    // Используем BTCUSDT для теста
    const testSymbol = 'BTCUSDT';

    // Получаем текущую цену
    const { RestClientV5 } = require('bybit-api');
    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    const ticker = await client.getTickers({
      category: 'linear',
      symbol: testSymbol,
    });

    const currentPrice = parseFloat(ticker.result.list[0].lastPrice);

    // Создаем фейковый сигнал
    const testSignal = {
      type: 'LONG',
      symbol: testSymbol,
      price: currentPrice,
      ma10: currentPrice * 1.02, // Фейковое MA
      rsi14: 25, // Фейковое RSI
      deviation: -2.0, // Фейковое отклонение
    };

    console.log('🧪 TEST SIGNAL CREATED:', testSignal);

    // Отправляем сигнал в trading engine
    await tradingEngine.handleSignal(testSignal);

    res.json({
      success: true,
      message: 'Test signal sent to trading engine. Check Telegram for updates.',
      signal: testSignal,
      mode: 'DEMO',
    });
  } catch (error) {
    console.error('Error creating test signal:', error);
    res.status(500).json({ error: 'Failed to create test signal', message: error.message });
  }
});

// POST /api/scanner/blacklist/:symbol - добавить/убрать монету из черного списка
router.post('/blacklist/:symbol', async (req, res) => {
  try {
    const { symbol } = req.params;

    // Проверяем существует ли монета
    const coin = await prisma.tradedCoin.findUnique({
      where: { symbol }
    });

    if (!coin) {
      return res.status(404).json({ error: 'Coin not found' });
    }

    // Проверяем что у монеты нет активной позиции
    if (coin.isActive) {
      return res.status(400).json({ error: 'Cannot blacklist coin with active position. Close position first.' });
    }

    // Переключаем статус черного списка
    const updated = await prisma.tradedCoin.update({
      where: { symbol },
      data: { isBlacklisted: !coin.isBlacklisted }
    });

    res.json({
      success: true,
      symbol: symbol,
      isBlacklisted: updated.isBlacklisted
    });
  } catch (error) {
    console.error('Error toggling blacklist:', error);
    res.status(500).json({ error: 'Failed to toggle blacklist', message: error.message });
  }
});

// POST /api/scanner/close/:symbol - закрыть позицию вручную
router.post('/close/:symbol', async (req, res) => {
  try {
    const { symbol } = req.params;

    // Get position info from Bybit
    const positions = await tradingEngine.client.getPositionInfo({
      category: 'linear',
      symbol: symbol,
    });

    const position = positions.result?.list?.find(p => parseFloat(p.size) > 0);

    if (!position) {
      return res.status(404).json({ error: 'No open position found for ' + symbol });
    }

    console.log(`Manually closing position for ${symbol}: ${position.size} @ ${position.side}`);

    // Close the position
    const closeSide = position.side === 'Buy' ? 'Sell' : 'Buy';
    const result = await tradingEngine.client.submitOrder({
      category: 'linear',
      symbol: symbol,
      side: closeSide,
      orderType: 'Market',
      qty: position.size,
      positionIdx: parseInt(position.positionIdx),
      reduceOnly: true,
    });

    if (result.retCode === 0) {
      console.log(`✅ Position closed for ${symbol}`);

      // Обновляем статус в БД через handleClosedPosition
      const coin = await prisma.tradedCoin.findUnique({ where: { symbol } });
      if (coin && coin.isActive) {
        await tradingEngine.handleClosedPosition(coin);
      }

      res.json({
        success: true,
        message: `Position closed for ${symbol}`,
        orderId: result.result.orderId,
      });
    } else {
      console.error(`❌ Failed to close position for ${symbol}:`, result.retMsg);
      res.status(400).json({
        error: 'Failed to close position',
        message: result.retMsg,
      });
    }
  } catch (error) {
    console.error('Error closing position:', error);
    res.status(500).json({ error: 'Failed to close position', message: error.message });
  }
});

// GET /api/scanner/settings - получить настройки
router.get('/settings', async (req, res) => {
  try {
    let settings = await prisma.tradingSettings.findFirst();

    // Если настроек нет, создаем с defaults
    if (!settings) {
      settings = await prisma.tradingSettings.create({
        data: {
          mode: 'demo',
          demoBalance: 10.0,
          autoStart: true,
          tradingDirection: 'BOTH',
        },
      });
    }

    res.json(settings);
  } catch (error) {
    console.error('Error getting settings:', error);
    res.status(500).json({ error: 'Failed to get settings', message: error.message });
  }
});

// POST /api/scanner/settings/direction - обновить направление торговли
router.post('/settings/direction', async (req, res) => {
  try {
    const { direction } = req.body;

    // Валидация
    const validDirections = ['LONG_ONLY', 'SHORT_ONLY', 'BOTH'];
    if (!validDirections.includes(direction)) {
      return res.status(400).json({
        error: 'Invalid direction',
        message: `Direction must be one of: ${validDirections.join(', ')}`,
      });
    }

    let settings = await prisma.tradingSettings.findFirst();

    if (!settings) {
      // Создаем если не существует
      settings = await prisma.tradingSettings.create({
        data: {
          mode: 'demo',
          demoBalance: 10.0,
          autoStart: true,
          tradingDirection: direction,
        },
      });
    } else {
      // Обновляем существующую запись
      settings = await prisma.tradingSettings.update({
        where: { id: settings.id },
        data: { tradingDirection: direction },
      });
    }

    console.log(`✅ Trading direction updated to: ${direction}`);

    res.json({
      success: true,
      message: 'Trading direction updated successfully',
      settings,
    });
  } catch (error) {
    console.error('Error updating trading direction:', error);
    res.status(500).json({ error: 'Failed to update trading direction', message: error.message });
  }
});

module.exports = router;
