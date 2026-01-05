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

async function findNearSignals() {
  try {
    const client = new RestClientV5({
      key: process.env.BYBIT_DEMO_API_KEY,
      secret: process.env.BYBIT_DEMO_API_SECRET,
      demoTrading: true,
    });

    console.log('🔍 Анализирую близкие к сигналу моменты за 24 часа...\n');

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

    const nearSignals = [];
    const endTime = Date.now();

    for (const symbol of symbols) {
      try {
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

        const candles = klineResponse.result.list.reverse().map(k => ({
          timestamp: parseInt(k[0]),
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
          volume: parseFloat(k[5]),
        }));

        // Проверяем последние 100 свечей
        for (let i = Math.max(15, candles.length - 100); i < candles.length; i++) {
          const historicalCandles = candles.slice(0, i + 1);

          const rsi = calculateRSI(historicalCandles, 14);
          const ma = calculateMA(historicalCandles, 10);

          if (!rsi || !ma) continue;

          const currentPrice = historicalCandles[historicalCandles.length - 1].close;
          const deviation = ((currentPrice - ma) / ma) * 100;

          // LONG: RSI < 35 и отклонение < 0 (проверяем более мягкие условия)
          if (rsi < 35 && deviation < 0) {
            nearSignals.push({
              symbol,
              time: new Date(candles[i].timestamp),
              type: 'LONG',
              rsi: rsi.toFixed(2),
              ma: ma.toFixed(4),
              price: currentPrice.toFixed(4),
              deviation: deviation.toFixed(2),
              missedBy: {
                rsi: rsi < 30 ? '✅' : `❌ RSI ${rsi.toFixed(1)} > 30`,
                dev: deviation <= -3 ? '✅' : `❌ откл. ${deviation.toFixed(1)}% > -3%`,
              }
            });
          }

          // SHORT: RSI > 65 и отклонение > 0
          if (rsi > 65 && deviation > 0) {
            nearSignals.push({
              symbol,
              time: new Date(candles[i].timestamp),
              type: 'SHORT',
              rsi: rsi.toFixed(2),
              ma: ma.toFixed(4),
              price: currentPrice.toFixed(4),
              deviation: deviation.toFixed(2),
              missedBy: {
                rsi: rsi > 70 ? '✅' : `❌ RSI ${rsi.toFixed(1)} < 70`,
                dev: deviation >= 3 ? '✅' : `❌ откл. ${deviation.toFixed(1)}% < 3%`,
              }
            });
          }
        }

      } catch (error) {
        continue;
      }
    }

    console.log(`\n🎯 Найдено близких к сигналу моментов: ${nearSignals.length}\n`);

    if (nearSignals.length === 0) {
      console.log('❌ Даже близких к сигналу моментов не найдено');
      return;
    }

    // Сортируем по времени (новые первые)
    nearSignals.sort((a, b) => b.time - a.time);

    // Показываем топ-20 самых близких
    console.log('🔥 Топ-20 самых близких к сигналу моментов (за последние 100 минут каждой монеты):\n');

    nearSignals.slice(0, 20).forEach((s, i) => {
      const time = s.time.toLocaleString('ru-RU');
      console.log(`${i + 1}. ${s.type === 'LONG' ? '🟢' : '🔴'} ${s.symbol} ${s.type} @ ${time}`);
      console.log(`   Цена: ${s.price}, RSI: ${s.rsi}, Откл: ${s.deviation}%`);
      console.log(`   Не хватило: ${s.missedBy.rsi}, ${s.missedBy.dev}\n`);
    });

    // Статистика
    const longCount = nearSignals.filter(s => s.type === 'LONG').length;
    const shortCount = nearSignals.filter(s => s.type === 'SHORT').length;

    console.log('\n📊 Статистика:');
    console.log(`  Всего близких моментов: ${nearSignals.length}`);
    console.log(`  LONG-подобные: ${longCount}`);
    console.log(`  SHORT-подобные: ${shortCount}`);

  } catch (error) {
    console.error('❌ Ошибка:', error.message);
  }
}

findNearSignals();
