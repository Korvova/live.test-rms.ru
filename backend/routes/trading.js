const express = require('express');
const router = express.Router();
const prisma = require('../lib/prisma');
const { RestClientV5 } = require('bybit-api');

// Получить текущий режим торговли
router.get('/mode', async (req, res) => {
  try {
    let settings = await prisma.tradingSettings.findFirst();

    if (!settings) {
      // Создаем настройки по умолчанию если их нет
      settings = await prisma.tradingSettings.create({
        data: { mode: 'demo' }
      });
    }

    res.json({ mode: settings.mode });
  } catch (error) {
    console.error('Error getting trading mode:', error);
    res.status(500).json({ error: 'Failed to get trading mode' });
  }
});

// Переключить режим торговли
router.post('/mode', async (req, res) => {
  try {
    const { mode } = req.body;

    if (!mode || !['demo', 'live'].includes(mode)) {
      return res.status(400).json({ error: 'Invalid mode. Must be "demo" or "live"' });
    }

    let settings = await prisma.tradingSettings.findFirst();

    if (!settings) {
      settings = await prisma.tradingSettings.create({
        data: { mode }
      });
    } else {
      settings = await prisma.tradingSettings.update({
        where: { id: settings.id },
        data: { mode }
      });
    }

    res.json({ mode: settings.mode, message: `Trading mode switched to ${mode}` });
  } catch (error) {
    console.error('Error setting trading mode:', error);
    res.status(500).json({ error: 'Failed to set trading mode' });
  }
});

// Получить баланс с Bybit
router.get('/balance', async (req, res) => {
  try {
    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    const mode = tradeMode;

    // Используем API ключи из .env
    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    // Создаем клиент Bybit
    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    // Получаем баланс кошелька
    const walletBalance = await client.getWalletBalance({
      accountType: 'UNIFIED',
    });

    if (!walletBalance.result) {
      throw new Error('Failed to fetch balance from Bybit');
    }

    // Парсим баланс USDT
    const usdtBalance = walletBalance.result.list[0]?.coin?.find(c => c.coin === 'USDT');

    res.json({
      mode,
      balance: usdtBalance ? parseFloat(usdtBalance.walletBalance) : 0,
      currency: 'USDT',
      timestamp: new Date(),
    });
  } catch (error) {
    console.error('Error getting balance:', error);
    res.status(500).json({
      error: 'Failed to get balance',
      message: error.message
    });
  }
});

// Перевести средства между аккаунтами
router.post('/transfer', async (req, res) => {
  try {
    const { amount, fromAccountType, toAccountType } = req.body;

    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    // Создаем клиент Bybit
    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    // Генерируем уникальный transferId
    const transferId = `transfer_${Date.now()}`;

    // Выполняем перевод
    const result = await client.createInternalTransfer({
      transferId: transferId,
      coin: 'USDT',
      amount: amount.toString(),
      fromAccountType: fromAccountType,
      toAccountType: toAccountType,
    });

    res.json({
      success: true,
      transferId: transferId,
      result: result,
    });
  } catch (error) {
    console.error('Error transferring funds:', error);
    res.status(500).json({
      error: 'Failed to transfer funds',
      message: error.message
    });
  }
});

// Получить открытые позиции и все балансы
router.get('/positions', async (req, res) => {
  try {
    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    // Получаем позиции linear (USDT Perpetual)
    const linearPositions = await client.getPositionInfo({
      category: 'linear',
      settleCoin: 'USDT',
    });

    // Получаем позиции inverse (Inverse Perpetual/Futures)
    let inversePositions = null;
    try {
      inversePositions = await client.getPositionInfo({
        category: 'inverse',
      });
    } catch (e) {
      console.log('Inverse positions not available:', e.message);
    }

    // Получаем все балансы всех типов аккаунтов
    const balances = {};
    const accountTypes = ['UNIFIED', 'CONTRACT', 'SPOT', 'FUND'];

    for (const accountType of accountTypes) {
      try {
        const balance = await client.getWalletBalance({
          accountType: accountType,
        });
        balances[accountType] = balance.result;
      } catch (e) {
        console.log(`${accountType} balance not available:`, e.message);
      }
    }

    res.json({
      mode: tradeMode,
      linearPositions: linearPositions.result,
      inversePositions: inversePositions?.result || null,
      balances: balances,
    });
  } catch (error) {
    console.error('Error getting positions:', error);
    res.status(500).json({
      error: 'Failed to get positions',
      message: error.message
    });
  }
});

// Получить активные ордера
router.get('/orders', async (req, res) => {
  try {
    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    const orders = await client.getActiveOrders({
      category: 'linear',
    });

    res.json({
      mode: tradeMode,
      orders: orders.result,
    });
  } catch (error) {
    console.error('Error getting orders:', error);
    res.status(500).json({
      error: 'Failed to get orders',
      message: error.message
    });
  }
});

// Отменить все ордера и закрыть позиции
router.post('/stop-all', async (req, res) => {
  try {
    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    // Отменяем все ордера
    const cancelResult = await client.cancelAllOrders({
      category: 'linear',
    });

    // Получаем все позиции
    const positions = await client.getPositionInfo({
      category: 'linear',
      settleCoin: 'USDT',
    });

    const closedPositions = [];

    // Закрываем все открытые позиции
    if (positions.result.list && positions.result.list.length > 0) {
      for (const pos of positions.result.list) {
        if (parseFloat(pos.size) > 0) {
          const orderParams = {
            category: 'linear',
            symbol: pos.symbol,
            side: pos.side === 'Buy' ? 'Sell' : 'Buy',
            orderType: 'Market',
            qty: pos.size,
            reduceOnly: true,
          };

          // Добавляем positionIdx если он есть (для hedge mode)
          if (pos.positionIdx !== undefined && pos.positionIdx !== null) {
            orderParams.positionIdx = pos.positionIdx;
          }

          const closeOrder = await client.submitOrder(orderParams);
          closedPositions.push({ symbol: pos.symbol, result: closeOrder });
        }
      }
    }

    res.json({
      success: true,
      canceledOrders: cancelResult.result,
      closedPositions: closedPositions,
    });
  } catch (error) {
    console.error('Error stopping all:', error);
    res.status(500).json({
      error: 'Failed to stop all',
      message: error.message
    });
  }
});

// Установить баланс демо аккаунта
router.post('/set-demo-balance', async (req, res) => {
  try {
    const { targetBalance } = req.body; // целевой баланс в USDT

    let settings = await prisma.tradingSettings.findFirst();
    if (!settings) {
      settings = await prisma.tradingSettings.create({
        data: { mode: 'demo', demoBalance: 1000.0 }
      });
    }

    const mode = settings.mode;

    if (mode !== 'demo') {
      return res.status(400).json({
        error: 'This operation is only allowed in demo mode'
      });
    }

    const apiKey = process.env.BYBIT_DEMO_API_KEY;
    const apiSecret = process.env.BYBIT_DEMO_API_SECRET;

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      demoTrading: true,
    });

    // Получаем текущий баланс
    const walletBalance = await client.getWalletBalance({
      accountType: 'UNIFIED',
    });

    const usdtBalance = walletBalance.result.list[0]?.coin?.find(c => c.coin === 'USDT');
    const currentBalance = parseFloat(usdtBalance.walletBalance);

    const difference = currentBalance - targetBalance;

    if (Math.abs(difference) < 0.01) {
      return res.json({
        success: true,
        message: 'Balance is already at target',
        currentBalance: currentBalance,
        targetBalance: targetBalance,
      });
    }

    // Если разница положительная - уменьшаем, если отрицательная - увеличиваем
    const adjustType = difference > 0 ? 1 : 0;
    // Округляем до целого числа, так как API требует целые числа
    const amount = Math.ceil(Math.abs(difference)).toString();

    const result = await client.requestDemoTradingFunds({
      adjustType: adjustType,
      utaDemoApplyMoney: [
        {
          coin: 'USDT',
          amountStr: amount,
        }
      ]
    });

    res.json({
      success: true,
      adjustType: adjustType === 0 ? 'add' : 'reduce',
      amount: amount,
      result: result,
    });
  } catch (error) {
    console.error('Error setting demo balance:', error);
    res.status(500).json({
      error: 'Failed to set demo balance',
      message: error.message
    });
  }
});

// Закрыть ВСЕ позиции во всех категориях
router.post('/close-all-positions', async (req, res) => {
  try {
    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    const results = [];
    const categories = ['linear', 'inverse', 'option'];

    for (const category of categories) {
      try {
        // Отменяем все ордера
        await client.cancelAllOrders({ category });

        // Получаем позиции
        const positionParams = { category };
        if (category === 'linear') {
          positionParams.settleCoin = 'USDT';
        }
        const positions = await client.getPositionInfo(positionParams);

        if (positions.result && positions.result.list) {
          for (const pos of positions.result.list) {
            if (parseFloat(pos.size || 0) > 0) {
              try {
                const orderParams = {
                  category: category,
                  symbol: pos.symbol,
                  side: pos.side === 'Buy' ? 'Sell' : 'Buy',
                  orderType: 'Market',
                  qty: pos.size,
                  reduceOnly: true,
                };

                // Добавляем positionIdx если он есть (для hedge mode)
                if (pos.positionIdx !== undefined && pos.positionIdx !== null) {
                  orderParams.positionIdx = pos.positionIdx;
                }

                const closeOrder = await client.submitOrder(orderParams);
                results.push({ category, symbol: pos.symbol, result: closeOrder });
              } catch (e) {
                results.push({ category, symbol: pos.symbol, error: e.message });
              }
            }
          }
        }
      } catch (e) {
        console.log(`Error processing ${category}:`, e.message);
      }
    }

    res.json({
      success: true,
      results: results,
    });
  } catch (error) {
    console.error('Error closing all positions:', error);
    res.status(500).json({
      error: 'Failed to close all positions',
      message: error.message
    });
  }
});

// Изменить виртуальный баланс всех монет на процент
router.post('/balance/adjust', async (req, res) => {
  try {
    const { percentage } = req.body;

    if (percentage === undefined || percentage === null) {
      return res.status(400).json({ error: 'Percentage is required' });
    }

    const percentValue = parseFloat(percentage);

    if (isNaN(percentValue)) {
      return res.status(400).json({ error: 'Invalid percentage value' });
    }

    // Получаем все монеты
    const coins = await prisma.tradedCoin.findMany();

    // Обновляем баланс каждой монеты
    const multiplier = 1 + (percentValue / 100);

    const updatePromises = coins.map(coin =>
      prisma.tradedCoin.update({
        where: { id: coin.id },
        data: { virtualBalance: coin.virtualBalance * multiplier }
      })
    );

    await Promise.all(updatePromises);

    // Получаем новую статистику
    const updatedCoins = await prisma.tradedCoin.findMany({
      select: { virtualBalance: true }
    });

    const totalBalance = updatedCoins.reduce((sum, c) => sum + c.virtualBalance, 0);
    const avgBalance = updatedCoins.length > 0 ? totalBalance / updatedCoins.length : 0;

    res.json({
      success: true,
      percentage: percentValue,
      coinsUpdated: coins.length,
      avgBalance: avgBalance.toFixed(2),
      message: `Updated ${coins.length} coins by ${percentValue}%`
    });

  } catch (error) {
    console.error('Error adjusting balance:', error);
    res.status(500).json({
      error: 'Failed to adjust balance',
      message: error.message
    });
  }
});

// Получить текущий средний баланс
router.get('/balance/stats', async (req, res) => {
  try {
    const coins = await prisma.tradedCoin.findMany({
      select: { virtualBalance: true, symbol: true }
    });

    const totalBalance = coins.reduce((sum, c) => sum + c.virtualBalance, 0);
    const avgBalance = coins.length > 0 ? totalBalance / coins.length : 0;
    const minBalance = coins.length > 0 ? Math.min(...coins.map(c => c.virtualBalance)) : 0;
    const maxBalance = coins.length > 0 ? Math.max(...coins.map(c => c.virtualBalance)) : 0;

    res.json({
      totalCoins: coins.length,
      avgBalance: avgBalance.toFixed(2),
      minBalance: minBalance.toFixed(2),
      maxBalance: maxBalance.toFixed(2),
      totalBalance: totalBalance.toFixed(2)
    });

  } catch (error) {
    console.error('Error getting balance stats:', error);
    res.status(500).json({
      error: 'Failed to get balance stats',
      message: error.message
    });
  }
});

module.exports = router;
