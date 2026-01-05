require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');

async function activateTrailing() {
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

    console.log('Fetching current positions...');
    const positions = await client.getPositionInfo({
      category: 'linear',
      settleCoin: 'USDT',
    });

    if (!positions.result?.list?.length) {
      console.log('No open positions found');
      return;
    }

    // Ищем SHORT позицию в профите
    const shortPos = positions.result.list.find(p =>
      parseFloat(p.size) !== 0 &&
      p.side === 'Sell' &&
      parseFloat(p.unrealisedPnl || 0) > 0 // В профите
    );

    if (!shortPos) {
      console.log('No SHORT position in profit found');
      console.log('All positions:', positions.result.list.map(p => ({
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        pnl: p.unrealisedPnl,
        entry: p.avgPrice,
        mark: p.markPrice
      })));
      return;
    }

    const symbol = shortPos.symbol;
    const entryPrice = parseFloat(shortPos.avgPrice);
    const markPrice = parseFloat(shortPos.markPrice);
    const currentPnL = parseFloat(shortPos.unrealisedPnl);

    console.log(`\n📊 Found SHORT position: ${symbol}`);
    console.log(`├ Entry: ${entryPrice}`);
    console.log(`├ Current Mark: ${markPrice}`);
    console.log(`├ PnL: ${currentPnL.toFixed(4)} USDT`);
    console.log(`└ Profit %: ${((entryPrice - markPrice) / entryPrice * 100).toFixed(2)}%\n`);

    // Для SHORT: activePrice должен быть ниже entry, но выше текущей цены для активации
    // Устанавливаем activePrice на текущую цену (чтобы сразу активировался)
    const activePrice = markPrice;

    // Trailing distance 0.3%
    const trailingDistance = markPrice * 0.003;
    const decimals = markPrice < 1 ? 6 : markPrice < 100 ? 4 : 2;
    const trailingStopDistance = trailingDistance.toFixed(decimals);

    console.log(`🎯 Activating trailing stop:`);
    console.log(`├ activePrice: ${activePrice.toFixed(6)} (current mark price)`);
    console.log(`├ trailingStop: ${trailingStopDistance} (0.3%)`);
    console.log(`└ Removing Take Profit\n`);

    const result = await client.setTradingStop({
      category: 'linear',
      symbol: symbol,
      trailingStop: trailingStopDistance,
      activePrice: activePrice.toFixed(6),
      takeProfit: '0', // Убираем TP
      positionIdx: 0,
    });

    console.log('✅ Result:', JSON.stringify(result, null, 2));

    // Проверяем обновленную позицию
    console.log('\n⏳ Waiting 2 seconds for position update...');
    await new Promise(resolve => setTimeout(resolve, 2000));

    const updatedPos = await client.getPositionInfo({
      category: 'linear',
      symbol: symbol,
    });

    const pos = updatedPos.result?.list?.[0];
    if (pos) {
      console.log('\n📊 Updated position:');
      console.log(`├ takeProfit: "${pos.takeProfit}"`);
      console.log(`├ stopLoss: "${pos.stopLoss}"`);
      console.log(`├ trailingStop: "${pos.trailingStop}"`);
      console.log(`└ activePrice: "${pos.activePrice || 'N/A'}"`);
    }

    console.log('\n🔍 Now monitoring WebSocket for trailing activation message...');
    console.log('Check the backend logs for position updates!');

  } catch (error) {
    console.error('❌ Error:', error.message);
    if (error.result) {
      console.error('API Error Details:', JSON.stringify(error.result, null, 2));
    }
  }
}

activateTrailing();
