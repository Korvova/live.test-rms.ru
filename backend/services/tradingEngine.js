const { RestClientV5, WebsocketClient } = require('bybit-api');
const prisma = require('../lib/prisma');
const telegramNotifier = require('./telegramNotifier');

class TradingEngine {
  constructor() {
    this.client = null;
    this.wsClient = null;
    this.isDemo = true;
    this.fibonacci = [1, 2, 3, 5, 8, 13]; // Обновлено: 6 шагов
    this.leverage = 50;
    this.isActive = false;
    this.reversalTimeouts = new Map(); // Хранение таймаутов для reversal логики
    this.trailingNotified = new Set(); // In-memory дедупликация trailing stop уведомлений
  }

  // Инициализация клиента
  async initialize() {
    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    this.isDemo = tradeMode === 'demo';

    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    console.log(`🔧 Trading Engine initializing in ${this.isDemo ? '🟡 DEMO' : '🔴 LIVE'} mode...`);

    this.client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    // Инициализируем WebSocket для position updates (private stream)
    const wsConfig = {
      key: apiKey,
      secret: apiSecret,
      market: 'v5',
      testnet: testnet,
    };

    this.wsClient = new WebsocketClient(wsConfig);

    // Обработчик подключения
    this.wsClient.on('open', (data) => {
      console.log('📡 Trading WS opened:', data);
    });

    // Обработчик обновлений
    this.wsClient.on('update', (message) => {
      // Логируем только position updates (полностью для дебага)
      if (message.topic && message.topic.includes('position')) {
        console.log('📡 Position WS update (FULL):', JSON.stringify(message));
      }
      this.handlePositionUpdate(message);
    });

    // Обработчик ошибок
    this.wsClient.on('error', (error) => {
      console.error('❌ Trading WS error:', error);
    });

    // Обработчик ответов (subscription confirmations)
    this.wsClient.on('response', (response) => {
      console.log('📡 Trading WS response:', JSON.stringify(response));
    });

    // Обработчик закрытия
    this.wsClient.on('close', (data) => {
      console.log('📡 Trading WS closed:', data);
    });

    // Подписываемся на position updates (private stream с category 'linear')
    this.wsClient.subscribeV5('position', 'linear');

    this.isActive = true;
    console.log(`Trading engine initialized in ${this.isDemo ? 'DEMO' : 'LIVE'} mode`);
    console.log('✅ Subscribed to position updates (WebSocket)');
  }

  // Обработка position updates от Bybit WebSocket
  async handlePositionUpdate(message) {
    try {
      if (message.topic === 'position' && message.data) {
        for (const posUpdate of message.data) {
          const symbol = posUpdate.symbol;
          const size = parseFloat(posUpdate.size || 0);
          const side = posUpdate.side; // "Buy" или "Sell"
          const trailingStop = posUpdate.trailingStop;
          const entryPrice = parseFloat(posUpdate.entryPrice || 0);
          const markPrice = parseFloat(posUpdate.markPrice || 0);

          // Если позиция открыта и trailing установлен
          if (size > 0 && trailingStop && trailingStop !== "0" && parseFloat(trailingStop) > 0) {

            const positionType = side === 'Buy' ? 'LONG' : 'SHORT';

            // Рассчитываем текущий профит
            const profitPercent = positionType === 'LONG'
              ? ((markPrice - entryPrice) / entryPrice * 100)
              : ((entryPrice - markPrice) / entryPrice * 100);

            // Если профит >= 1% - значит цена достигла activePrice и trailing активирован
            if (profitPercent >= 1.0) {

              // Проверяем in-memory флаг чтобы не слать дубликаты (защита от race condition)
              if (!this.trailingNotified.has(symbol)) {
                console.log(`🎯 ${symbol}: Trailing ACTIVATED! Profit: ${profitPercent.toFixed(2)}%, trailingStop=${trailingStop}`);

                // Ставим флаг СРАЗУ (до async операций)
                this.trailingNotified.add(symbol);

                // Отправляем уведомление в Telegram
                await telegramNotifier.notifyTrailingActivated(
                  symbol,
                  positionType,
                  entryPrice,
                  markPrice,
                  profitPercent
                );

                // Сохраняем флаг в БД
                await prisma.tradedCoin.upsert({
                  where: { symbol },
                  update: { trailingActive: true },
                  create: { symbol, trailingActive: true }
                });
              }
            }
          }
        }
      }
    } catch (error) {
      console.error('Error handling position update:', error.message);
      console.error('Stack:', error.stack);
    }
  }

  // Получить реальный баланс USDT
  async getBalance() {
    try {
      const walletBalance = await this.client.getWalletBalance({
        accountType: 'UNIFIED',
      });

      const usdtBalance = walletBalance.result.list[0]?.coin?.find(c => c.coin === 'USDT');
      return usdtBalance ? parseFloat(usdtBalance.walletBalance) : 0;
    } catch (error) {
      console.error('Error getting balance:', error.message);
      return 0;
    }
  }

  // Обработка сигнала
  async handleSignal(signal) {
    if (!this.isActive) {
      console.log('Trading engine is not active, skipping signal');
      return;
    }

    try {
      const { symbol, type, price } = signal;

      // Проверяем настройки направления торговли
      const settings = await prisma.tradingSettings.findFirst();
      const tradingDirection = settings?.tradingDirection || 'BOTH';

      // Фильтруем сигналы по направлению
      if (tradingDirection === 'LONG_ONLY' && type === 'SHORT') {
        console.log(`⛔ Skipping SHORT signal for ${symbol} - trading direction is LONG_ONLY`);
        return;
      }

      if (tradingDirection === 'SHORT_ONLY' && type === 'LONG') {
        console.log(`⛔ Skipping LONG signal for ${symbol} - trading direction is SHORT_ONLY`);
        return;
      }

      console.log(`✅ Signal accepted: ${type} for ${symbol} (direction: ${tradingDirection})`);

      // Получаем или создаем запись монеты в БД
      let coin = await prisma.tradedCoin.findUnique({
        where: { symbol }
      });

      if (!coin) {
        coin = await prisma.tradedCoin.create({
          data: { symbol }
        });
      }

      // Проверяем, не в черном списке ли монета
      if (coin.isBlacklisted) {
        console.log(`${symbol} is blacklisted, skipping signal`);
        return;
      }

      // Проверяем, есть ли уже активная позиция для этой монеты
      if (coin.isActive) {
        console.log(`${symbol} already has an active position, skipping signal`);
        return;
      }

      // Проверяем реальный баланс
      const realBalance = await this.getBalance();
      console.log(`Current real balance: ${realBalance.toFixed(2)} USDT`);

      // Рассчитываем stake
      const fibMultiplier = this.fibonacci[Math.min(coin.fibStep, this.fibonacci.length - 1)];
      const stake = coin.virtualBalance * 0.02 * fibMultiplier;

      // Получаем информацию об инструменте (qty limits и leverage limits)
      const instrumentInfo = await this.client.getInstrumentsInfo({
        category: 'linear',
        symbol: symbol,
      });

      const instrument = instrumentInfo.result.list[0];
      const minOrderQty = parseFloat(instrument.lotSizeFilter.minOrderQty);
      const qtyStep = parseFloat(instrument.lotSizeFilter.qtyStep);
      const maxLeverage = parseFloat(instrument.leverageFilter.maxLeverage);

      // Используем минимальный из (наш leverage, максимальный leverage символа)
      const actualLeverage = Math.min(this.leverage, maxLeverage);
      console.log(`📊 ${symbol} leverage: using ${actualLeverage}x (max allowed: ${maxLeverage}x)`);

      // ВАЖНО: qty должно быть в базовой валюте (для BTCUSDT = количество BTC)
      // stake * actualLeverage = размер позиции в USDT
      // размер позиции / текущая цена = qty в базовой валюте
      const positionSizeUSDT = stake * actualLeverage;
      const qty = positionSizeUSDT / price;

      console.log(`${symbol}: Virtual balance: ${coin.virtualBalance.toFixed(2)}, Fib step: ${coin.fibStep}, Stake: ${stake.toFixed(2)}, Position Size: ${positionSizeUSDT.toFixed(2)} USDT, Qty: ${qty.toFixed(6)} ${symbol.replace('USDT', '')}`);

      // Округляем qty до ближайшего значения, кратного qtyStep
      let adjustedQty = Math.floor(qty / qtyStep) * qtyStep;
      let finalStake = stake;
      let finalPositionSize = positionSizeUSDT;

      // Проверяем минимальный размер ордера
      if (adjustedQty < minOrderQty) {
        console.log(`⚠️ Qty ${adjustedQty.toFixed(6)} меньше минимума ${minOrderQty}, пытаюсь использовать минимальный размер...`);

        // Используем минимальный размер
        adjustedQty = minOrderQty;

        // Пересчитываем stake на основе минимального qty
        finalPositionSize = adjustedQty * price;
        finalStake = finalPositionSize / actualLeverage;

        console.log(`📊 Скорректировано до минимума: Qty=${adjustedQty}, Position Size=${finalPositionSize.toFixed(2)} USDT, Stake=${finalStake.toFixed(2)} USDT`);

        // Проверяем достаточность баланса для увеличенного stake
        if (realBalance < finalStake) {
          const errorMsg = `Недостаточно средств для минимального ордера ${symbol}. Требуется ${finalStake.toFixed(2)} USDT, доступно ${realBalance.toFixed(2)} USDT.`;
          console.log(`❌ ${errorMsg}`);

          await telegramNotifier.notifyError(
            'Недостаточно средств',
            symbol,
            `Минимальный ордер: ${minOrderQty} (${finalPositionSize.toFixed(2)} USDT)\nТребуется stake: ${finalStake.toFixed(2)} USDT\nДоступно: ${realBalance.toFixed(2)} USDT`
          );

          return;
        }
      } else {
        console.log(`✓ Qty adjusted to qtyStep: ${qty.toFixed(6)} → ${adjustedQty.toFixed(6)}`);

        // Проверяем достаточность баланса (для обычного случая)
        if (realBalance < finalStake) {
          const errorMsg = `Недостаточно средств для ${symbol}. Требуется ${finalStake.toFixed(2)} USDT, доступно ${realBalance.toFixed(2)} USDT.`;
          console.log(`❌ ${errorMsg}`);

          await telegramNotifier.notifyError(
            'Недостаточно средств',
            symbol,
            `Требуется: ${finalStake.toFixed(2)} USDT\nДоступно: ${realBalance.toFixed(2)} USDT\nФибоначчи шаг: ${coin.fibStep}`
          );

          return;
        }
      }

      // Рассчитываем stop loss (-1% от цены входа)
      const stopLossPrice = type === 'LONG'
        ? price * 0.99
        : price * 1.01;

      // НЕ устанавливаем take profit! Только trailing stop с activePrice
      // Когда цена достигнет +1%, активируется trailing и позиция НЕ закроется сразу

      // Рассчитываем activePrice для автоматической активации trailing stop
      // Устанавливаем на +1% (trailing активируется при достижении этой цены)
      const activePrice = type === 'LONG'
        ? price * 1.01  // +1% для LONG
        : price * 0.99;  // -1% для SHORT (= +1% профит)

      // Рассчитываем trailing stop distance (0.3% от цены входа)
      const trailingDistance = price * 0.003; // 0.3%
      const decimals = price < 1 ? 6 : price < 100 ? 4 : 2;
      const trailingStopDistance = trailingDistance.toFixed(decimals);

      console.log(`📈 Opening ${type} position for ${symbol} at ${price.toFixed(4)} with position size ${finalPositionSize.toFixed(2)} USDT (stake: ${finalStake.toFixed(2)} USDT × ${actualLeverage}x leverage)`);
      console.log(`   🛑 SL: ${stopLossPrice.toFixed(6)} (-1%)`);
      console.log(`   📊 Trailing: ${trailingStopDistance} (0.3%), activates at ${activePrice.toFixed(6)} (+1%)`);

      // Устанавливаем leverage перед открытием позиции
      try {
        await this.client.setLeverage({
          category: 'linear',
          symbol: symbol,
          buyLeverage: actualLeverage.toString(),
          sellLeverage: actualLeverage.toString(),
        });
      } catch (leverageError) {
        // Leverage может быть уже установлен, игнорируем ошибку
        console.log(`Leverage setting: ${leverageError.message}`);
      }

      // Открываем позицию
      // positionIdx: 0 = One-Way Mode
      const orderParams = {
        category: 'linear',
        symbol: symbol,
        side: type === 'LONG' ? 'Buy' : 'Sell',
        orderType: 'Market',
        qty: adjustedQty.toFixed(6).toString(), // Используем adjustedQty (округлённый до qtyStep)
        positionIdx: 0, // One-Way Mode
      };

      const order = await this.client.submitOrder(orderParams);

      if (order.retCode === 0) {
        console.log(`✅ Position opened successfully for ${symbol}`);

        // Устанавливаем SL и trailing stop с activePrice (БЕЗ TP!)
        try {
          const slResult = await this.client.setTradingStop({
            category: 'linear',
            symbol: symbol,
            stopLoss: stopLossPrice.toFixed(6).toString(),
            trailingStop: trailingStopDistance.toString(), // Дистанция trailing stop
            activePrice: activePrice.toFixed(6).toString(), // Цена активации trailing stop (+1%)
            positionIdx: 0, // One-Way Mode
          });

          if (slResult.retCode === 0) {
            console.log(`✅ SL: ${stopLossPrice.toFixed(6)}, Trailing: ${trailingStopDistance} (activates at ${activePrice.toFixed(6)})`);
          } else {
            console.log(`⚠️  Failed to set trading stops for ${symbol}: ${slResult.retMsg}`);
          }
        } catch (slError) {
          console.log(`⚠️  Error setting trading stops for ${symbol}: ${slError.message}`);
        }

        // Уведомление в Telegram
        if (signal.isReversal) {
          // Reversal вход - особое уведомление
          const bouncePercent = Math.abs((price - coin.reversalSlPrice) / coin.reversalSlPrice * 100);
          await telegramNotifier.notifyReversalEntry(
            symbol,
            type,
            price,
            finalPositionSize,
            finalStake,
            coin.fibStep,
            actualLeverage,
            bouncePercent,
            coin.consecutiveLosses
          );
        } else {
          // Обычное открытие позиции
          await telegramNotifier.notifyPositionOpened(symbol, type, price, finalPositionSize, finalStake, coin.fibStep, actualLeverage);
        }

        // Обновляем запись в БД
        await prisma.tradedCoin.update({
          where: { symbol },
          data: {
            isActive: true,
            positionType: type,
            entryPrice: price,
            stopLoss: stopLossPrice,
            trailingActive: false,
            updatedAt: new Date(),
          }
        });
      } else {
        console.error(`❌ Failed to open position for ${symbol}:`, order.retMsg);

        // Уведомление об ошибке в Telegram
        await telegramNotifier.notifyError(
          'Ошибка открытия позиции',
          symbol,
          `Код: ${order.retCode}\nСообщение: ${order.retMsg}`
        );
      }
    } catch (error) {
      console.error('Error handling signal:', error.message);
    }
  }

  // Мониторинг reversal логики (trailing stop активируется автоматически через activePrice)
  async monitorPositions() {
    if (!this.isActive) return;

    try {
      // Мониторинг reversal логики
      await this.monitorReversals();
    } catch (error) {
      console.error('Error monitoring positions:', error.message);
    }
  }

  // Мониторинг монет в режиме ожидания reversal
  async monitorReversals() {
    try {
      const waitingCoins = await prisma.tradedCoin.findMany({
        where: { waitingForReversal: true }
      });

      if (waitingCoins.length === 0) return;

      console.log(`⏳ Monitoring ${waitingCoins.length} coins waiting for reversal...`);

      for (const coin of waitingCoins) {
        const now = new Date();
        const elapsed = (now - new Date(coin.reversalStartTime)) / 1000; // секунды

        // Таймаут 5 минут (300 секунд)
        if (elapsed > 300) {
          console.log(`⏱️ ${coin.symbol}: Reversal timeout (5 min), cancelling...`);
          await prisma.tradedCoin.update({
            where: { symbol: coin.symbol },
            data: {
              waitingForReversal: false,
              reversalSide: null,
              reversalSlPrice: null,
              reversalStartTime: null,
            }
          });
          continue;
        }

        // Получаем текущую цену
        const currentPrice = await this.getCurrentPrice(coin.symbol);
        if (!currentPrice || !coin.reversalSlPrice) continue;

        // Динамический порог отскока в зависимости от consecutiveLosses
        let requiredBounce = 0.002; // 0.2% по умолчанию
        if (coin.consecutiveLosses >= 3) {
          requiredBounce = 0.006; // 0.6%
        } else if (coin.consecutiveLosses >= 2) {
          requiredBounce = 0.004; // 0.4%
        }

        // Проверяем отскок от SL
        let bounced = false;
        if (coin.reversalSide === 'LONG') {
          // Для LONG: цена должна вырасти на requiredBounce% от SL
          const bounceTarget = coin.reversalSlPrice * (1 + requiredBounce);
          bounced = currentPrice >= bounceTarget;
        } else if (coin.reversalSide === 'SHORT') {
          // Для SHORT: цена должна упасть на requiredBounce% от SL
          const bounceTarget = coin.reversalSlPrice * (1 - requiredBounce);
          bounced = currentPrice <= bounceTarget;
        }

        if (bounced && elapsed >= 15) {
          // Отскок произошел И прошло минимум 15 секунд
          const bouncePercent = Math.abs((currentPrice - coin.reversalSlPrice) / coin.reversalSlPrice * 100);
          console.log(`🔄 ${coin.symbol}: REVERSAL TRIGGERED! Bounce: ${bouncePercent.toFixed(2)}%, elapsed: ${elapsed.toFixed(0)}s`);

          // Входим в позицию заново
          const signal = {
            type: coin.reversalSide,
            symbol: coin.symbol,
            price: currentPrice,
            ma10: coin.lastMA,
            rsi14: coin.lastRSI,
            deviation: 0,
            isReversal: true // Флаг что это reversal вход
          };

          await this.handleSignal(signal);

          // Сбрасываем флаг ожидания reversal
          await prisma.tradedCoin.update({
            where: { symbol: coin.symbol },
            data: {
              waitingForReversal: false,
              reversalSide: null,
              reversalSlPrice: null,
              reversalStartTime: null,
            }
          });
        } else if (bounced) {
          // Отскок есть, но еще не прошло 15 секунд
          const bouncePercent = Math.abs((currentPrice - coin.reversalSlPrice) / coin.reversalSlPrice * 100);
          if (Math.random() < 0.1) { // Логируем редко, чтобы не спамить
            console.log(`⏳ ${coin.symbol}: Bounce detected (+${bouncePercent.toFixed(2)}%), waiting ${(15 - elapsed).toFixed(0)}s more...`);
          }
        }
      }
    } catch (error) {
      console.error('Error monitoring reversals:', error.message);
    }
  }

  // Получить текущую цену
  async getCurrentPrice(symbol) {
    try {
      const ticker = await this.client.getTickers({
        category: 'linear',
        symbol: symbol,
      });

      return ticker.result?.list?.[0]?.lastPrice
        ? parseFloat(ticker.result.list[0].lastPrice)
        : null;
    } catch (error) {
      console.error(`Error getting price for ${symbol}:`, error.message);
      return null;
    }
  }

  // Проверка закрытых позиций
  async checkClosedPositions() {
    if (!this.isActive) return;

    try {
      // Получаем все активные позиции из БД
      const activeCoins = await prisma.tradedCoin.findMany({
        where: { isActive: true }
      });

      if (activeCoins.length === 0) return;

      console.log(`🔍 Checking ${activeCoins.length} active positions in DB...`);

      // Получаем реальные позиции с Bybit
      const positions = await this.client.getPositionInfo({
        category: 'linear',
        settleCoin: 'USDT',
      });

      const openPositions = new Set();
      if (positions.result?.list) {
        positions.result.list.forEach(pos => {
          if (parseFloat(pos.size) > 0) {
            openPositions.add(pos.symbol);
          }
        });
      }

      console.log(`📊 Bybit has ${openPositions.size} open positions: ${Array.from(openPositions).join(', ') || 'none'}`);
      console.log(`🔍 DB active positions: ${activeCoins.map(c => c.symbol).join(', ')}`);

      // Проверяем какие позиции закрылись
      for (const coin of activeCoins) {
        if (!openPositions.has(coin.symbol)) {
          console.log(`✅ Position closed for ${coin.symbol}, processing PnL...`);
          await this.handleClosedPosition(coin);
        } else {
          console.log(`✔️  ${coin.symbol} still open`);
        }
      }
    } catch (error) {
      console.error('Error checking closed positions:', error.message);
    }
  }

  // Обработка закрытой позиции
  async handleClosedPosition(coin) {
    try {
      // Очищаем флаг trailing уведомления
      this.trailingNotified.delete(coin.symbol);

      // Ждем 3 секунды, чтобы Bybit обработал закрытие позиции
      console.log(`⏳ Waiting 3 seconds for Bybit to process closed position for ${coin.symbol}...`);
      await new Promise(resolve => setTimeout(resolve, 3000));

      // Получаем историю сделок для расчёта PnL
      const closedPnL = await this.client.getClosedPnL({
        category: 'linear',
        symbol: coin.symbol,
        limit: 1,
      });

      let pnl = 0;
      let isWin = false;
      let exitPrice = null;
      let realEntryPrice = coin.entryPrice; // Используем цену из БД как fallback

      if (closedPnL.result?.list?.[0]) {
        const lastTrade = closedPnL.result.list[0];

        // Детальное логирование ответа от Bybit
        console.log(`📊 Bybit closed PnL data for ${coin.symbol}:`);
        console.log(`   Entry Price: ${lastTrade.avgEntryPrice}`);
        console.log(`   Exit Price: ${lastTrade.avgExitPrice}`);
        console.log(`   Closed PnL: ${lastTrade.closedPnl} USDT`);
        console.log(`   Qty: ${lastTrade.qty}`);
        console.log(`   Side: ${lastTrade.side}`);

        pnl = parseFloat(lastTrade.closedPnl);
        exitPrice = parseFloat(lastTrade.avgExitPrice || 0);
        realEntryPrice = parseFloat(lastTrade.avgEntryPrice || coin.entryPrice); // Реальная цена от Bybit
        isWin = pnl > 0;
      } else {
        console.log(`⚠️  No closed PnL data found for ${coin.symbol}`);
      }

      console.log(`${coin.symbol} PnL: ${pnl.toFixed(2)} USDT (${isWin ? 'WIN' : 'LOSS'})`);

      // Определяем причину закрытия
      const exitReason = coin.trailingActive ? 'TRAILING_STOP' : 'STOP_LOSS';
      console.log(`Exit reason: ${exitReason}`);

      // Обновляем виртуальный баланс
      const newVirtualBalance = coin.virtualBalance + pnl;

      // Обновляем Fibonacci step и consecutiveLosses
      let newFibStep = coin.fibStep;
      let newConsecutiveLosses = coin.consecutiveLosses || 0;

      if (isWin) {
        newFibStep = 0; // Сброс после выигрыша
        newConsecutiveLosses = 0; // Сброс счетчика лоссов
      } else {
        // Увеличиваем шаг, если достигли 6-го (индекс 5) - сбрасываем на 0
        if (coin.fibStep >= this.fibonacci.length - 1) {
          newFibStep = 0; // Сброс на первый шаг после достижения максимума
          console.log(`🔄 ${coin.symbol}: Fibonacci reset from step ${coin.fibStep} to 0 after max losses`);
        } else {
          newFibStep = coin.fibStep + 1;
        }
        newConsecutiveLosses += 1; // Увеличиваем счетчик лоссов подряд
      }

      // Обновляем счётчики
      const updates = {
        virtualBalance: newVirtualBalance,
        fibStep: newFibStep,
        totalTrades: coin.totalTrades + 1,
        winCount: coin.winCount + (isWin ? 1 : 0),
        lossCount: coin.lossCount + (isWin ? 0 : 1),
        consecutiveLosses: newConsecutiveLosses,
        updatedAt: new Date(),
      };

      // Reversal логика: если закрытие по SL (не trailing) и это LOSS
      if (!isWin && exitReason === 'STOP_LOSS') {
        console.log(`🔄 ${coin.symbol}: SL triggered, activating reversal logic...`);

        // НЕ сбрасываем позицию, а переводим в режим ожидания reversal
        // Reversal входит в ТО ЖЕ направление после отскока от SL
        updates.waitingForReversal = true;
        updates.reversalSide = coin.positionType;
        updates.reversalSlPrice = exitPrice || coin.stopLoss;
        updates.reversalStartTime = new Date();
        updates.isActive = false; // Закрываем текущую позицию
        updates.positionType = null;
        updates.entryPrice = null;
        updates.stopLoss = null;
        updates.trailingSL = null;
        updates.trailingActive = false;
      } else {
        // Обычное закрытие (WIN или trailing)
        updates.isActive = false;
        updates.positionType = null;
        updates.entryPrice = null;
        updates.stopLoss = null;
        updates.trailingSL = null;
        updates.trailingActive = false;
        updates.waitingForReversal = false;
        updates.reversalSide = null;
        updates.reversalSlPrice = null;
        updates.reversalStartTime = null;
      }

      if (coin.positionType === 'LONG') {
        updates.longCount = coin.longCount + 1;
      } else if (coin.positionType === 'SHORT') {
        updates.shortCount = coin.shortCount + 1;
      }

      await prisma.tradedCoin.update({
        where: { symbol: coin.symbol },
        data: updates
      });

      // Уведомление в Telegram о закрытии позиции
      await telegramNotifier.notifyPositionClosed(
        coin.symbol,
        coin.positionType,
        isWin,
        pnl,
        realEntryPrice, // Реальная цена входа от Bybit API
        exitPrice,
        newFibStep,
        newVirtualBalance
      );

      console.log(`✅ ${coin.symbol} updated: Virtual balance: ${newVirtualBalance.toFixed(2)}, Fib step: ${newFibStep}, Total trades: ${updates.totalTrades}, Win rate: ${((updates.winCount / updates.totalTrades) * 100).toFixed(1)}%`);
    } catch (error) {
      console.error(`Error handling closed position for ${coin.symbol}:`, error.message);
    }
  }

  // Получить все позиции с Bybit
  async getAllBybitPositions() {
    try {
      const positions = await this.client.getPositionInfo({
        category: 'linear',
        settleCoin: 'USDT',
      });

      const balance = await this.getBalance();

      const openPositions = positions.result?.list?.filter(p => parseFloat(p.size) > 0) || [];

      return {
        balance,
        positionsCount: openPositions.length,
        positions: openPositions,
      };
    } catch (error) {
      console.error('Error getting all positions:', error.message);
      return { balance: 0, positionsCount: 0, positions: [] };
    }
  }

  // Остановка trading engine
  stop() {
    this.isActive = false;
    if (this.wsClient) {
      this.wsClient.closeAll();
    }
    console.log('Trading engine stopped');
  }
}

// Создаем синглтон
const tradingEngine = new TradingEngine();

module.exports = tradingEngine;
