require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');

// RSI calculation
function calculateRSI(candles, period = 14) {
  if (candles.length < period + 1) return null;

  const closes = candles.map(c => c.close);
  let gains = 0;
  let losses = 0;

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

async function backtestYesterday() {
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
      .map(item => item.symbol);

    console.log(`✅ Найдено ${symbols.length} монет с X50+\n`);
    console.log('📊 Скачиваю свечи за последние 24 часа и ищу сигналы...\n');

    const allSignals = [];
    const endTime = Date.now();
    const startTime = endTime - (24 * 60 * 60 * 1000); // 24 часа назад

    for (const symbol of symbols) {
      try {
        // Получаем 1000 минутных свечей (максимум за запрос)
        const klineResponse = await client.getKline({
          category: 'linear',
          symbol: symbol,
          interval: '1',
          limit: 1000,
          end: endTime,
        });

        if (!klineResponse.result?.list || klineResponse.result.list.length < 20) {
          continue;
        }

        // Свечи приходят от новых к старым, разворачиваем
        const candles = klineResponse.result.list.reverse().map(k => ({
          timestamp: parseInt(k[0]),
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
          volume: parseFloat(k[5]),
        }));

        // Проходим по каждой свече начиная с 15-й (нужно минимум 15 для RSI)
        for (let i = 15; i < candles.length; i++) {
          const historicalCandles = candles.slice(0, i + 1);

          const rsi = calculateRSI(historicalCandles, 14);
          const ma = calculateMA(historicalCandles, 10);

          if (!rsi || !ma) continue;

          const currentPrice = historicalCandles[historicalCandles.length - 1].close;
          const deviation = ((currentPrice - ma) / ma) * 100;

          // Проверяем условия для LONG
          if (rsi < 30 && deviation <= -3) {
            allSignals.push({
              symbol,
              time: new Date(candles[i].timestamp),
              type: 'LONG',
              rsi: rsi.toFixed(2),
              ma: ma.toFixed(4),
              price: currentPrice.toFixed(4),
              deviation: deviation.toFixed(2) + '%',
            });
          }

          // Проверяем условия для SHORT
          if (rsi > 70 && deviation >= 3) {
            allSignals.push({
              symbol,
              time: new Date(candles[i].timestamp),
              type: 'SHORT',
              rsi: rsi.toFixed(2),
              ma: ma.toFixed(4),
              price: currentPrice.toFixed(4),
              deviation: deviation.toFixed(2) + '%',
            });
          }
        }

      } catch (error) {
        // Пропускаем монеты с ошибками
        continue;
      }
    }

    console.log(`\n🎯 Найдено сигналов за последние 24 часа: ${allSignals.length}\n`);

    if (allSignals.length === 0) {
      console.log('❌ Нет сигналов за этот период');
      return;
    }

    // Сортируем по времени
    allSignals.sort((a, b) => a.time - b.time);

    // Группируем по часам
    const byHour = {};
    allSignals.forEach(s => {
      const hour = s.time.getHours();
      if (!byHour[hour]) byHour[hour] = [];
      byHour[hour].push(s);
    });

    console.log('📈 Сигналы по часам:\n');
    Object.keys(byHour).sort((a, b) => a - b).forEach(hour => {
      const signals = byHour[hour];
      console.log(`\n⏰ ${hour}:00 - ${hour}:59 (${signals.length} сигналов):`);
      signals.forEach(s => {
        const time = s.time.toLocaleTimeString('ru-RU');
        console.log(`  ${s.type === 'LONG' ? '🟢' : '🔴'} ${s.symbol} ${s.type} @ ${time}`);
        console.log(`     Цена: ${s.price}, RSI: ${s.rsi}, MA: ${s.ma}, Откл: ${s.deviation}`);
      });
    });

    // Статистика
    const longCount = allSignals.filter(s => s.type === 'LONG').length;
    const shortCount = allSignals.filter(s => s.type === 'SHORT').length;
    const uniqueCoins = [...new Set(allSignals.map(s => s.symbol))].length;

    console.log('\n\n📊 Статистика:');
    console.log(`  Всего сигналов: ${allSignals.length}`);
    console.log(`  LONG: ${longCount} (${(longCount/allSignals.length*100).toFixed(1)}%)`);
    console.log(`  SHORT: ${shortCount} (${(shortCount/allSignals.length*100).toFixed(1)}%)`);
    console.log(`  Уникальных монет: ${uniqueCoins}`);

  } catch (error) {
    console.error('❌ Ошибка:', error.message);
  }
}

backtestYesterday();
