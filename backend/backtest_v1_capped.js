require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');

// RSI calculation
function calculateRSI(candles, period = 14) {
  if (candles.length < period + 1) return null;
  const closes = candles.map(c => c.close);
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) gains += change;
    else losses += Math.abs(change);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - (100 / (1 + rs));
}

// MA calculation
function calculateMA(candles, period = 10) {
  if (candles.length < period) return null;
  const closes = candles.slice(-period).map(c => c.close);
  return closes.reduce((sum, c) => sum + c, 0) / period;
}

// Симуляция сделки
function simulateTrade(entryPrice, type, futureCandles) {
  const stopLossPercent = -1.0; // -1%
  const trailingActivation = 1.0; // +1%
  const trailingStopPercent = 0.3; // 0.3% откат от пика

  let maxProfit = 0;
  let trailingActive = false;
  let trailingStop = null;

  for (let i = 0; i < futureCandles.length; i++) {
    const candle = futureCandles[i];
    const currentPrice = candle.close;

    let profit;
    if (type === 'LONG') {
      profit = ((currentPrice - entryPrice) / entryPrice) * 100;
    } else {
      profit = ((entryPrice - currentPrice) / entryPrice) * 100;
    }

    if (profit > maxProfit) {
      maxProfit = profit;
    }

    if (!trailingActive && profit >= trailingActivation) {
      trailingActive = true;
      trailingStop = currentPrice;
    }

    if (trailingActive) {
      if (type === 'LONG' && currentPrice > trailingStop) {
        trailingStop = currentPrice;
      } else if (type === 'SHORT' && currentPrice < trailingStop) {
        trailingStop = currentPrice;
      }
    }

    if (profit <= stopLossPercent) {
      return {
        result: 'LOSS',
        pnl: stopLossPercent,
        exitPrice: currentPrice,
        exitTime: candle.timestamp,
        reason: 'Stop Loss',
        maxProfit: maxProfit.toFixed(2),
      };
    }

    if (trailingActive) {
      let trailingTriggered = false;
      if (type === 'LONG') {
        const fromTrailing = ((currentPrice - trailingStop) / trailingStop) * 100;
        if (fromTrailing <= -trailingStopPercent) {
          trailingTriggered = true;
        }
      } else {
        const fromTrailing = ((trailingStop - currentPrice) / trailingStop) * 100;
        if (fromTrailing <= -trailingStopPercent) {
          trailingTriggered = true;
        }
      }

      if (trailingTriggered) {
        const finalProfit = type === 'LONG'
          ? ((currentPrice - entryPrice) / entryPrice) * 100
          : ((entryPrice - currentPrice) / entryPrice) * 100;

        return {
          result: 'WIN',
          pnl: finalProfit,
          exitPrice: currentPrice,
          exitTime: candle.timestamp,
          reason: 'Trailing Stop',
          maxProfit: maxProfit.toFixed(2),
        };
      }
    }
  }

  return null;
}

async function backtestRealistic() {
  try {
    const client = new RestClientV5({
      key: process.env.BYBIT_DEMO_API_KEY,
      secret: process.env.BYBIT_DEMO_API_SECRET,
      demoTrading: true,
    });

    console.log('🔍 Загружаю список монет с X50+...\n');

    const instrumentsResponse = await client.getInstrumentsInfo({
      category: 'linear',
    });

    const symbols = instrumentsResponse.result.list
      .filter(item => {
        const isUSDT = item.quoteCoin === 'USDT' && item.symbol.endsWith('USDT');
        const maxLeverage = parseFloat(item.leverageFilter?.maxLeverage || 0);
        return isUSDT && maxLeverage >= 50;
      })
      .map(item => item.symbol)
      .slice(0, 30); // 30 монет

    console.log(`✅ Тестируем ${symbols.length} монет\n`);

    // Настройки
    const INITIAL_REAL_BALANCE = 500;
    const MAX_VIRTUAL_BALANCE = 100; // Ограничение // Реальный депозит
    const INITIAL_VIRTUAL_BALANCE = 30; // Виртуальный баланс на монету
    const STAKE_PERCENT = 2; // 2% от виртуального баланса
    const LEVERAGE = 50;
    const FIBONACCI = [1, 2, 3, 5, 8, 13];

    // Состояние
    let realBalance = INITIAL_REAL_BALANCE;
    const coinStates = {}; // Состояние каждой монеты
    const allTrades = [];

    symbols.forEach(symbol => {
      coinStates[symbol] = {
        virtualBalance: INITIAL_VIRTUAL_BALANCE,
        fibStep: 0,
        consecutiveLosses: 0,
      };
    });

    console.log('📊 Загружаю свечи за ~14 дней...\n');

    const endTime = Date.now();
    const symbolCandles = {};

    // Загружаем свечи для всех монет
    for (const symbol of symbols) {
      try {
        let allCandles = [];
        let currentEnd = endTime;

        for (let batch = 0; batch < 20; batch++) {
          const klineResponse = await client.getKline({
            category: 'linear',
            symbol: symbol,
            interval: '1',
            limit: 1000,
            end: currentEnd,
          });

          if (!klineResponse.result?.list || klineResponse.result.list.length === 0) {
            break;
          }

          const candles = klineResponse.result.list.reverse().map(k => ({
            timestamp: parseInt(k[0]),
            close: parseFloat(k[4]),
          }));

          allCandles = [...candles, ...allCandles];
          currentEnd = candles[0].timestamp - 1;
          await new Promise(resolve => setTimeout(resolve, 50));
        }

        symbolCandles[symbol] = allCandles;
        console.log(`${symbol}: ${allCandles.length} свечей загружено`);
      } catch (error) {
        console.error(`Ошибка для ${symbol}:`, error.message);
      }
    }

    console.log('\n🎯 Симуляция торговли...\n');

    // Создаем временную шкалу из всех свечей
    const allTimestamps = new Set();
    Object.values(symbolCandles).forEach(candles => {
      candles.forEach(c => allTimestamps.add(c.timestamp));
    });
    const timeline = Array.from(allTimestamps).sort((a, b) => a - b);

    // Проходим по временной шкале
    for (let i = 15; i < timeline.length - 100; i++) {
      const currentTime = timeline[i];

      // Проверяем сигналы для каждой монеты
      for (const symbol of symbols) {
        const candles = symbolCandles[symbol];
        if (!candles) continue;

        // Находим индекс текущего времени в свечах монеты
        const candleIdx = candles.findIndex(c => c.timestamp >= currentTime);
        if (candleIdx < 15 || candleIdx >= candles.length - 100) continue;

        const historicalCandles = candles.slice(0, candleIdx + 1);
        const rsi = calculateRSI(historicalCandles, 14);
        const ma = calculateMA(historicalCandles, 10);

        if (!rsi || !ma) continue;

        const currentPrice = historicalCandles[historicalCandles.length - 1].close;
        const deviation = ((currentPrice - ma) / ma) * 100;

        let signal = null;
        if (rsi < 30 && deviation <= -1.618) {
          signal = { type: 'LONG', price: currentPrice };
        } else if (rsi > 70 && deviation >= 1.618) {
          signal = { type: 'SHORT', price: currentPrice };
        }

        if (signal) {
          const state = coinStates[symbol];
          const fibMultiplier = FIBONACCI[state.fibStep];
          const baseStake = (state.virtualBalance * STAKE_PERCENT) / 100; // 2% от виртуального баланса
          const margin = baseStake * fibMultiplier; // Требуемая маржа
          const positionSize = margin * LEVERAGE; // Размер позиции

          // Проверяем хватает ли денег
          if (realBalance < margin) {
            // console.log(`⚠️ Недостаточно средств для ${symbol} (нужно ${margin} USDT, есть ${realBalance.toFixed(2)} USDT)`);
            continue;
          }

          // Симулируем сделку
          const futureCandles = candles.slice(candleIdx + 1, candleIdx + 201);
          const tradeResult = simulateTrade(signal.price, signal.type, futureCandles);

          if (tradeResult) {
            // Рассчитываем реальный P&L в USDT
            const pnlUSDT = (positionSize * tradeResult.pnl) / 100;

            // Обновляем балансы
            realBalance += pnlUSDT;
            
            // Ограничиваем виртуальный баланс
            state.virtualBalance = Math.min(state.virtualBalance, MAX_VIRTUAL_BALANCE);
            state.virtualBalance += pnlUSDT;

            // Обновляем Fibonacci step
            if (tradeResult.result === 'WIN') {
              state.fibStep = 0;
              state.consecutiveLosses = 0;
            } else {
              state.consecutiveLosses++;
              if (state.fibStep >= FIBONACCI.length - 1) {
                // Достигли максимума, сбрасываем
                state.fibStep = 0;
                state.consecutiveLosses = 0;
              } else {
                state.fibStep++;
              }
            }

            allTrades.push({
              symbol,
              type: signal.type,
              result: tradeResult.result,
              fibStep: state.fibStep,
              margin,
              positionSize,
              pnlPercent: tradeResult.pnl,
              pnlUSDT: pnlUSDT.toFixed(2),
              realBalanceAfter: realBalance.toFixed(2),
              timestamp: currentTime,
            });
          }
        }
      }
    }

    console.log(`\n\n📊 РЕЗУЛЬТАТЫ БЭКТЕСТА:\n`);
    console.log(`Начальный баланс: ${INITIAL_REAL_BALANCE} USDT`);
    console.log(`Конечный баланс: ${realBalance.toFixed(2)} USDT`);
    console.log(`Профит: ${(realBalance - INITIAL_REAL_BALANCE).toFixed(2)} USDT (${((realBalance / INITIAL_REAL_BALANCE - 1) * 100).toFixed(2)}%)\n`);

    console.log(`Всего сделок: ${allTrades.length}`);
    const wins = allTrades.filter(t => t.result === 'WIN').length;
    const losses = allTrades.filter(t => t.result === 'LOSS').length;
    console.log(`Выигрышей: ${wins} (${(wins / allTrades.length * 100).toFixed(1)}%)`);
    console.log(`Проигрышей: ${losses} (${(losses / allTrades.length * 100).toFixed(1)}%)\n`);

    // Топ-10 лучших сделок
    console.log('🏆 ТОП-10 ЛУЧШИХ СДЕЛОК:\n');
    const topWins = [...allTrades].sort((a, b) => parseFloat(b.pnlUSDT) - parseFloat(a.pnlUSDT)).slice(0, 10);
    topWins.forEach((t, i) => {
      console.log(`${i + 1}. ${t.symbol} ${t.type} (Step ${t.fibStep}): ${t.pnlUSDT} USDT (${t.pnlPercent.toFixed(2)}%)`);
      console.log(`   Позиция: ${t.positionSize.toFixed(2)} USDT, Баланс после: ${t.realBalanceAfter} USDT\n`);
    });

    // Топ-10 худших
    console.log('💀 ТОП-10 ХУДШИХ СДЕЛОК:\n');
    const topLosses = [...allTrades].sort((a, b) => parseFloat(a.pnlUSDT) - parseFloat(b.pnlUSDT)).slice(0, 10);
    topLosses.forEach((t, i) => {
      console.log(`${i + 1}. ${t.symbol} ${t.type} (Step ${t.fibStep}): ${t.pnlUSDT} USDT (${t.pnlPercent.toFixed(2)}%)`);
      console.log(`   Позиция: ${t.positionSize.toFixed(2)} USDT, Баланс после: ${t.realBalanceAfter} USDT\n`);
    });

    // Минимальный баланс
    const minBalance = Math.min(...allTrades.map(t => parseFloat(t.realBalanceAfter)));
    const maxBalance = Math.max(...allTrades.map(t => parseFloat(t.realBalanceAfter)));
    console.log(`📊 Минимальный баланс: ${minBalance.toFixed(2)} USDT`);
    console.log(`📊 Максимальный баланс: ${maxBalance.toFixed(2)} USDT`);
    console.log(`📊 Просадка: ${(INITIAL_REAL_BALANCE - minBalance).toFixed(2)} USDT (${((1 - minBalance / INITIAL_REAL_BALANCE) * 100).toFixed(2)}%)`);

  } catch (error) {
    console.error('❌ Ошибка:', error.message);
  }
}

backtestRealistic();
