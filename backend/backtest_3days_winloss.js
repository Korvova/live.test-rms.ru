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

    // Рассчитываем текущую прибыль
    let profit;
    if (type === 'LONG') {
      profit = ((currentPrice - entryPrice) / entryPrice) * 100;
    } else {
      profit = ((entryPrice - currentPrice) / entryPrice) * 100;
    }

    // Обновляем максимальную прибыль
    if (profit > maxProfit) {
      maxProfit = profit;
    }

    // Активируем trailing stop при прибыли >= 1%
    if (!trailingActive && profit >= trailingActivation) {
      trailingActive = true;
      trailingStop = currentPrice;
    }

    // Обновляем trailing stop (следует за ценой)
    if (trailingActive) {
      if (type === 'LONG' && currentPrice > trailingStop) {
        trailingStop = currentPrice;
      } else if (type === 'SHORT' && currentPrice < trailingStop) {
        trailingStop = currentPrice;
      }
    }

    // Проверяем стоп-лосс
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

    // Проверяем trailing stop (откат 0.3% от пика)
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

  // Если не вышли, то позиция все еще открыта (не считаем)
  return null;
}

async function backtestWinLoss() {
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
      .slice(0, 20); // Берём первые 20 монет для скорости

    console.log(`✅ Тестируем ${symbols.length} монет\n`);
    console.log('📊 Загружаю свечи за последние ~3 дня (4320 минут)...\n');

    const allTrades = [];
    const endTime = Date.now();

    for (const symbol of symbols) {
      try {
        // Загружаем максимум свечей (1000 = ~16 часов)
        // Для 3 дней нужно несколько запросов
        let allCandles = [];
        let currentEnd = endTime;

        // Загружаем 4 раза по 1000 свечей (~66 часов)
        for (let batch = 0; batch < 4; batch++) {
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
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
          }));

          allCandles = [...candles, ...allCandles];
          currentEnd = candles[0].timestamp - 1;
        }

        if (allCandles.length < 100) continue;

        console.log(`${symbol}: ${allCandles.length} свечей загружено`);

        // Ищем сигналы и симулируем сделки
        for (let i = 15; i < allCandles.length - 100; i++) {
          const historicalCandles = allCandles.slice(0, i + 1);
          const rsi = calculateRSI(historicalCandles, 14);
          const ma = calculateMA(historicalCandles, 10);

          if (!rsi || !ma) continue;

          const currentPrice = historicalCandles[historicalCandles.length - 1].close;
          const deviation = ((currentPrice - ma) / ma) * 100;

          let signal = null;
          if (rsi < 30 && deviation <= -1.618) {
            signal = { type: 'LONG', price: currentPrice, rsi, deviation, timestamp: allCandles[i].timestamp };
          } else if (rsi > 70 && deviation >= 1.618) {
            signal = { type: 'SHORT', price: currentPrice, rsi, deviation, timestamp: allCandles[i].timestamp };
          }

          if (signal) {
            // Симулируем сделку на следующих 200 свечах (~3 часа)
            const futureCandles = allCandles.slice(i + 1, i + 201);
            const tradeResult = simulateTrade(signal.price, signal.type, futureCandles);

            if (tradeResult) {
              allTrades.push({
                symbol,
                type: signal.type,
                entryPrice: signal.price,
                entryTime: signal.timestamp,
                rsi: signal.rsi.toFixed(2),
                deviation: signal.deviation.toFixed(2),
                ...tradeResult,
              });
            }
          }
        }

      } catch (error) {
        console.error(`Ошибка для ${symbol}:`, error.message);
        continue;
      }
    }

    console.log(`\n\n🎯 Найдено сделок: ${allTrades.length}\n`);

    if (allTrades.length === 0) {
      console.log('❌ Нет сделок за этот период');
      return;
    }

    // Статистика
    const wins = allTrades.filter(t => t.result === 'WIN');
    const losses = allTrades.filter(t => t.result === 'LOSS');
    const totalPnL = allTrades.reduce((sum, t) => sum + t.pnl, 0);
    const avgWin = wins.length > 0 ? wins.reduce((sum, t) => sum + t.pnl, 0) / wins.length : 0;
    const avgLoss = losses.length > 0 ? losses.reduce((sum, t) => sum + t.pnl, 0) / losses.length : 0;
    const winRate = (wins.length / allTrades.length) * 100;

    console.log('📊 СТАТИСТИКА:\n');
    console.log(`Всего сделок: ${allTrades.length}`);
    console.log(`Выигрышей: ${wins.length} (${winRate.toFixed(1)}%)`);
    console.log(`Проигрышей: ${losses.length} (${(100 - winRate).toFixed(1)}%)`);
    console.log(`\nОбщий PnL: ${totalPnL.toFixed(2)}%`);
    console.log(`Средний выигрыш: ${avgWin.toFixed(2)}%`);
    console.log(`Средний проигрыш: ${avgLoss.toFixed(2)}%`);
    console.log(`Profit Factor: ${avgLoss !== 0 ? (Math.abs(avgWin / avgLoss)).toFixed(2) : 'N/A'}`);

    // Топ-10 лучших сделок
    console.log('\n\n🏆 ТОП-10 ЛУЧШИХ СДЕЛОК:\n');
    const topWins = [...allTrades].sort((a, b) => b.pnl - a.pnl).slice(0, 10);
    topWins.forEach((t, i) => {
      const icon = t.type === 'LONG' ? '🟢' : '🔴';
      const time = new Date(t.entryTime).toLocaleString('ru-RU');
      console.log(`${i + 1}. ${icon} ${t.symbol} ${t.type} @ ${time}`);
      console.log(`   Вход: ${t.entryPrice}, Выход: ${t.exitPrice} (${t.reason})`);
      console.log(`   PnL: ${t.pnl.toFixed(2)}%, Max: ${t.maxProfit}%\n`);
    });

    // Топ-10 худших сделок
    console.log('\n💀 ТОП-10 ХУДШИХ СДЕЛОК:\n');
    const topLosses = [...allTrades].sort((a, b) => a.pnl - b.pnl).slice(0, 10);
    topLosses.forEach((t, i) => {
      const icon = t.type === 'LONG' ? '🟢' : '🔴';
      const time = new Date(t.entryTime).toLocaleString('ru-RU');
      console.log(`${i + 1}. ${icon} ${t.symbol} ${t.type} @ ${time}`);
      console.log(`   Вход: ${t.entryPrice}, Выход: ${t.exitPrice} (${t.reason})`);
      console.log(`   PnL: ${t.pnl.toFixed(2)}%, Max: ${t.maxProfit}%\n`);
    });

  } catch (error) {
    console.error('❌ Ошибка:', error.message);
  }
}

backtestWinLoss();
