require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');

async function triggerWSUpdate() {
  try {
    const apiKey = process.env.BYBIT_DEMO_API_KEY;
    const apiSecret = process.env.BYBIT_DEMO_API_SECRET;

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      demoTrading: true,
    });

    const symbol = 'BTCUSDT';

    console.log(`\n🔄 Triggering WebSocket update for ${symbol}...`);
    console.log('Making small adjustment to stop loss to trigger WS event...\n');

    // Получаем текущую позицию
    const positions = await client.getPositionInfo({
      category: 'linear',
      symbol: symbol,
    });

    const pos = positions.result.list[0];
    const currentSL = parseFloat(pos.stopLoss);

    // Немного изменяем SL (на 0.01%)
    const newSL = currentSL * 0.9999;

    console.log(`Current SL: ${currentSL}`);
    console.log(`New SL: ${newSL.toFixed(2)}`);

    const result = await client.setTradingStop({
      category: 'linear',
      symbol: symbol,
      stopLoss: newSL.toFixed(2),
      trailingStop: pos.trailingStop,
      positionIdx: 0,
    });

    console.log('✅ Stop loss updated:', result.retCode === 0 ? 'SUCCESS' : result.retMsg);
    console.log('\n📡 WebSocket position update should be sent now!');
    console.log('🔍 Check backend logs for: "🎯 Trailing ACTIVATED by Bybit!"');
    console.log('📱 Check Telegram for notification!');

    // Ждем немного чтобы увидеть результат
    await new Promise(resolve => setTimeout(resolve, 3000));

    console.log('\n✅ Done! Check logs and Telegram.');

  } catch (error) {
    console.error('❌ Error:', error.message);
  }
}

triggerWSUpdate();
