require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');

async function testLongTrailing() {
  try {
    const apiKey = process.env.BYBIT_DEMO_API_KEY;
    const apiSecret = process.env.BYBIT_DEMO_API_SECRET;

    if (!apiKey || !apiSecret) {
      throw new Error('API credentials not found');
    }

    const client = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      demoTrading: true,
    });

    // Используем волатильную монету
    const symbol = 'BTCUSDT';

    console.log(`\n📊 Getting ${symbol} ticker...`);
    const ticker = await client.getTickers({
      category: 'linear',
      symbol: symbol,
    });

    const markPrice = parseFloat(ticker.result.list[0].markPrice);
    console.log(`Current ${symbol} mark price: ${markPrice}`);

    // Открываем минимальную LONG позицию
    const qty = 0.001; // Минимум для BTC
    const leverage = 10;

    console.log(`\n🚀 Opening LONG position:`);
    console.log(`├ Symbol: ${symbol}`);
    console.log(`├ Qty: ${qty} BTC`);
    console.log(`├ Leverage: ${leverage}x`);
    console.log(`└ Side: Buy\n`);

    // Устанавливаем кредитное плечо
    await client.setLeverage({
      category: 'linear',
      symbol: symbol,
      buyLeverage: leverage.toString(),
      sellLeverage: leverage.toString(),
    });

    // Открываем позицию
    const order = await client.submitOrder({
      category: 'linear',
      symbol: symbol,
      side: 'Buy',
      orderType: 'Market',
      qty: qty.toString(),
      positionIdx: 0,
    });

    console.log('✅ Order placed:', order.result.orderId);

    // Ждем исполнения
    await new Promise(resolve => setTimeout(resolve, 2000));

    // Получаем позицию
    const positions = await client.getPositionInfo({
      category: 'linear',
      symbol: symbol,
    });

    const position = positions.result.list[0];
    const entryPrice = parseFloat(position.avgPrice);

    console.log(`\n📊 Position opened:`);
    console.log(`├ Entry: ${entryPrice}`);
    console.log(`├ Size: ${position.size}`);
    console.log(`└ Value: ${position.positionValue} USDT\n`);

    // Сразу устанавливаем трейлинг с activePrice чуть выше entry
    // Для LONG: activePrice = entry + 0.1% (чтобы сразу активировалось при малом движении)
    const activePrice = entryPrice * 1.001; // +0.1%
    const stopLossPrice = entryPrice * 0.99; // -1%
    const trailingDistance = entryPrice * 0.003; // 0.3%

    console.log(`🎯 Setting trailing stop:`);
    console.log(`├ Entry: ${entryPrice.toFixed(2)}`);
    console.log(`├ activePrice: ${activePrice.toFixed(2)} (+0.1%)`);
    console.log(`├ Stop Loss: ${stopLossPrice.toFixed(2)} (-1%)`);
    console.log(`├ Trailing: ${trailingDistance.toFixed(2)} (0.3%)`);
    console.log(`└ NO Take Profit\n`);

    const slResult = await client.setTradingStop({
      category: 'linear',
      symbol: symbol,
      stopLoss: stopLossPrice.toFixed(2),
      trailingStop: trailingDistance.toFixed(2),
      activePrice: activePrice.toFixed(2),
      takeProfit: '0',
      positionIdx: 0,
    });

    console.log('✅ Trading stop set:', JSON.stringify(slResult, null, 2));

    if (slResult.retCode === 0) {
      console.log('\n✅ SUCCESS! Trailing stop configured.');
      console.log('\n🔍 Now waiting for price movement to activate trailing...');
      console.log(`Price needs to reach: ${activePrice.toFixed(2)} (currently: ${markPrice.toFixed(2)})`);
      console.log('\n📡 Monitoring WebSocket for trailing activation message...');
      console.log('Check backend logs for: "🎯 Trailing ACTIVATED by Bybit!"');

      // Проверяем позицию через 3 секунды
      await new Promise(resolve => setTimeout(resolve, 3000));

      const updatedPos = await client.getPositionInfo({
        category: 'linear',
        symbol: symbol,
      });

      const pos = updatedPos.result.list[0];
      console.log('\n📊 Current position state:');
      console.log(`├ Mark Price: ${pos.markPrice}`);
      console.log(`├ takeProfit: "${pos.takeProfit}"`);
      console.log(`├ stopLoss: "${pos.stopLoss}"`);
      console.log(`├ trailingStop: "${pos.trailingStop}"`);
      console.log(`└ PnL: ${pos.unrealisedPnl} USDT`);

      if (pos.takeProfit === "0" && parseFloat(pos.trailingStop || 0) > 0) {
        console.log('\n🎯 TRAILING ALREADY ACTIVATED!');
      }
    }

  } catch (error) {
    console.error('❌ Error:', error.message);
    if (error.result) {
      console.error('API Error:', JSON.stringify(error.result, null, 2));
    }
  }
}

testLongTrailing();
