require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');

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

function calculateMA(candles, period = 10) {
  if (candles.length < period) return null;
  const closes = candles.slice(-period).map(c => c.close);
  return closes.reduce((sum, c) => sum + c, 0) / period;
}

function simulateTrade(entryPrice, type, futureCandles) {
  const stopLossPercent = -1.0;
  const trailingActivation = 1.0;
  const trailingStopPercent = 0.3;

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

    if (profit > maxProfit) maxProfit = profit;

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
      return { result: 'LOSS', pnl: stopLossPercent };
    }

    if (trailingActive) {
      let trailingTriggered = false;
      if (type === 'LONG') {
        const fromTrailing = ((currentPrice - trailingStop) / trailingStop) * 100;
        if (fromTrailing <= -trailingStopPercent) trailingTriggered = true;
      } else {
        const fromTrailing = ((trailingStop - currentPrice) / trailingStop) * 100;
        if (fromTrailing <= -trailingStopPercent) trailingTriggered = true;
      }

      if (trailingTriggered) {
        const finalProfit = type === 'LONG'
          ? ((currentPrice - entryPrice) / entryPrice) * 100
          : ((entryPrice - currentPrice) / entryPrice) * 100;
        return { result: 'WIN', pnl: finalProfit };
      }
    }
  }
  return null;
}

async function runBacktest(variant) {
  const client = new RestClientV5({
    key: process.env.BYBIT_DEMO_API_KEY,
    secret: process.env.BYBIT_DEMO_API_SECRET,
    demoTrading: true,
  });

  const instrumentsResponse = await client.getInstrumentsInfo({ category: 'linear' });
  const symbols = instrumentsResponse.result.list
    .filter(item => {
      const isUSDT = item.quoteCoin === 'USDT' && item.symbol.endsWith('USDT');
      const maxLeverage = parseFloat(item.leverageFilter?.maxLeverage || 0);
      return isUSDT && maxLeverage >= 50;
    })
    .map(item => item.symbol)
    .slice(0, 30);

  const INITIAL_REAL_BALANCE = 500;
  const INITIAL_VIRTUAL_BALANCE = 30;
  const STAKE_PERCENT = 2;
  const LEVERAGE = 50;
  const FIBONACCI = [1, 2, 3, 5, 8, 13];
  const MAX_VIRTUAL_BALANCE = 100; // Для варианта 1

  let realBalance = INITIAL_REAL_BALANCE;
  const coinStates = {};
  const allTrades = [];

  symbols.forEach(symbol => {
    coinStates[symbol] = {
      virtualBalance: INITIAL_VIRTUAL_BALANCE,
      fibStep: 0,
      consecutiveLosses: 0,
    };
  });

  const endTime = Date.now();
  const symbolCandles = {};

  // Загружаем свечи (быстро, без вывода)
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
        if (!klineResponse.result?.list || klineResponse.result.list.length === 0) break;
        const candles = klineResponse.result.list.reverse().map(k => ({
          timestamp: parseInt(k[0]),
          close: parseFloat(k[4]),
        }));
        allCandles = [...candles, ...allCandles];
        currentEnd = candles[0].timestamp - 1;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      symbolCandles[symbol] = allCandles;
    } catch (error) {}
  }

  const allTimestamps = new Set();
  Object.values(symbolCandles).forEach(candles => {
    candles.forEach(c => allTimestamps.add(c.timestamp));
  });
  const timeline = Array.from(allTimestamps).sort((a, b) => a - b);

  for (let i = 15; i < timeline.length - 100; i++) {
    const currentTime = timeline[i];

    for (const symbol of symbols) {
      const candles = symbolCandles[symbol];
      if (!candles) continue;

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

        let baseStake;
        if (variant === 1) {
          // Вариант 1: Ограничен макс 100 USDT
          baseStake = (Math.min(state.virtualBalance, MAX_VIRTUAL_BALANCE) * STAKE_PERCENT) / 100;
        } else if (variant === 2) {
          // Вариант 2: Фиксированная ставка 0.6 USDT
          baseStake = (INITIAL_VIRTUAL_BALANCE * STAKE_PERCENT) / 100; // 0.6
        } else {
          // Вариант 3: Всегда 2% от текущего виртуального баланса
          baseStake = (state.virtualBalance * STAKE_PERCENT) / 100;
        }

        const margin = baseStake * fibMultiplier;
        const positionSize = margin * LEVERAGE;

        if (realBalance < margin) continue;

        const futureCandles = candles.slice(candleIdx + 1, candleIdx + 201);
        const tradeResult = simulateTrade(signal.price, signal.type, futureCandles);

        if (tradeResult) {
          const pnlUSDT = (positionSize * tradeResult.pnl) / 100;

          realBalance += pnlUSDT;
          state.virtualBalance += pnlUSDT;

          // Для варианта 1: ограничиваем после обновления
          if (variant === 1) {
            state.virtualBalance = Math.min(state.virtualBalance, MAX_VIRTUAL_BALANCE);
          }

          if (tradeResult.result === 'WIN') {
            state.fibStep = 0;
            state.consecutiveLosses = 0;
          } else {
            state.consecutiveLosses++;
            if (state.fibStep >= FIBONACCI.length - 1) {
              state.fibStep = 0;
              state.consecutiveLosses = 0;
            } else {
              state.fibStep++;
            }
          }

          allTrades.push({
            result: tradeResult.result,
            pnlUSDT,
          });
        }
      }
    }
  }

  const wins = allTrades.filter(t => t.result === 'WIN').length;
  const losses = allTrades.filter(t => t.result === 'LOSS').length;
  const totalPnL = realBalance - INITIAL_REAL_BALANCE;
  const minBalance = Math.min(...allTrades.map((t, idx) => {
    return INITIAL_REAL_BALANCE + allTrades.slice(0, idx + 1).reduce((sum, tr) => sum + tr.pnlUSDT, 0);
  }));

  return {
    variant,
    finalBalance: realBalance,
    profit: totalPnL,
    profitPercent: ((realBalance / INITIAL_REAL_BALANCE - 1) * 100),
    trades: allTrades.length,
    wins,
    losses,
    winRate: (wins / allTrades.length * 100),
    minBalance,
    drawdown: ((INITIAL_REAL_BALANCE - minBalance) / INITIAL_REAL_BALANCE * 100),
  };
}

(async () => {
  console.log('🔍 Загружаю данные...\n');

  const results = [];

  console.log('📊 Вариант 1: Виртуальный баланс ограничен макс 100 USDT...');
  const r1 = await runBacktest(1);
  results.push(r1);

  console.log('📊 Вариант 2: Фиксированная ставка 0.6 USDT...');
  const r2 = await runBacktest(2);
  results.push(r2);

  console.log('📊 Вариант 3: Всегда 2% от текущего баланса...');
  const r3 = await runBacktest(3);
  results.push(r3);

  console.log('\n\n🏆 СРАВНЕНИЕ РЕЗУЛЬТАТОВ:\n');
  console.log('─'.repeat(100));
  console.log('Метрика'.padEnd(30) + 'Вариант 1'.padEnd(25) + 'Вариант 2'.padEnd(25) + 'Вариант 3');
  console.log('─'.repeat(100));

  console.log('Описание:'.padEnd(30) + 'Макс 100 USDT'.padEnd(25) + 'Фикс 0.6 USDT'.padEnd(25) + '2% текущий');
  console.log('');
  console.log('Конечный баланс:'.padEnd(30) + `${r1.finalBalance.toFixed(2)} USDT`.padEnd(25) + `${r2.finalBalance.toFixed(2)} USDT`.padEnd(25) + `${r3.finalBalance.toFixed(2)} USDT`);
  console.log('Профит:'.padEnd(30) + `${r1.profit.toFixed(2)} USDT (${r1.profitPercent.toFixed(2)}%)`.padEnd(25) + `${r2.profit.toFixed(2)} USDT (${r2.profitPercent.toFixed(2)}%)`.padEnd(25) + `${r3.profit.toFixed(2)} USDT (${r3.profitPercent.toFixed(2)}%)`);
  console.log('Сделок:'.padEnd(30) + r1.trades.toString().padEnd(25) + r2.trades.toString().padEnd(25) + r3.trades.toString());
  console.log('Win rate:'.padEnd(30) + `${r1.winRate.toFixed(1)}%`.padEnd(25) + `${r2.winRate.toFixed(1)}%`.padEnd(25) + `${r3.winRate.toFixed(1)}%`);
  console.log('Просадка:'.padEnd(30) + `${r1.drawdown.toFixed(2)}%`.padEnd(25) + `${r2.drawdown.toFixed(2)}%`.padEnd(25) + `${r3.drawdown.toFixed(2)}%`);
  console.log('─'.repeat(100));

  const best = results.sort((a, b) => b.profit - a.profit)[0];
  console.log(`\n✅ ЛУЧШИЙ ВАРИАНТ: Вариант ${best.variant} с профитом ${best.profit.toFixed(2)} USDT (${best.profitPercent.toFixed(2)}%)`);
})();
