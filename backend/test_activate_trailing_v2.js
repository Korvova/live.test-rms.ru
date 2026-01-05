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

    // Сначала ищем LONG позицию в профите
    let targetPos = positions.result.list.find(p =>
      parseFloat(p.size) !== 0 &&
      p.side === 'Buy' &&
      parseFloat(p.unrealisedPnl || 0) > 0
    );

    let isLong = true;

    // Если нет LONG, берем SHORT
    if (!targetPos) {
      targetPos = positions.result.list.find(p =>
        parseFloat(p.size) !== 0 &&
        p.side === 'Sell' &&
        parseFloat(p.unrealisedPnl || 0) > 0
      );
      isLong = false;
    }

    if (!targetPos) {
      console.log('No positions in profit found');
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

    const symbol = targetPos.symbol;
    const entryPrice = parseFloat(targetPos.avgPrice);
    const markPrice = parseFloat(targetPos.markPrice);
    const currentPnL = parseFloat(targetPos.unrealisedPnl);
    const side = isLong ? 'LONG' : 'SHORT';

    console.log(`\n📊 Found ${side} position: ${symbol}`);
    console.log(`├ Entry: ${entryPrice}`);
    console.log(`├ Current Mark: ${markPrice}`);
    console.log(`├ PnL: ${currentPnL.toFixed(4)} USDT`);
    console.log(`└ Profit %: ${(isLong ? ((markPrice - entryPrice) / entryPrice * 100) : ((entryPrice - markPrice) / entryPrice * 100)).toFixed(2)}%\n`);

    // Для LONG: activePrice должен быть выше entry
    // Для SHORT: activePrice должен быть ниже entry, но выше текущей цены
    let activePrice;

    if (isLong) {
      // LONG: activePrice чуть выше текущей цены для немедленной активации
      activePrice = markPrice * 1.0001; // +0.01% от текущей
    } else {
      // SHORT: activePrice чуть ниже entry, но выше текущей цены
      // Устанавливаем на -0.5% от entry (то есть при profit 0.5% активируется)
      activePrice = entryPrice * 0.995;
    }

    // Trailing distance 0.3%
    const trailingDistance = markPrice * 0.003;
    const decimals = markPrice < 1 ? 6 : markPrice < 100 ? 4 : 2;
    const trailingStopDistance = trailingDistance.toFixed(decimals);

    console.log(`🎯 Activating trailing stop:`);
    console.log(`├ Side: ${side}`);
    console.log(`├ Entry Price: ${entryPrice.toFixed(6)}`);
    console.log(`├ Current Mark: ${markPrice.toFixed(6)}`);
    console.log(`├ activePrice: ${activePrice.toFixed(6)}`);
    console.log(`├ trailingStop: ${trailingStopDistance} (0.3%)`);
    console.log(`└ Removing Take Profit\n`);

    const result = await client.setTradingStop({
      category: 'linear',
      symbol: symbol,
      trailingStop: trailingStopDistance,
      activePrice: activePrice.toFixed(6),
      takeProfit: '0',
      positionIdx: 0,
    });

    console.log('✅ Result:', JSON.stringify(result, null, 2));

    if (result.retCode === 0) {
      console.log('\n✅ Trailing stop set successfully!');

      // Проверяем обновленную позицию
      console.log('\n⏳ Waiting 3 seconds for position update...');
      await new Promise(resolve => setTimeout(resolve, 3000));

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
        console.log(`└ Trailing activated: ${pos.takeProfit === "0" && parseFloat(pos.trailingStop || 0) > 0 ? 'YES 🎯' : 'NO'}`);
      }

      console.log('\n🔍 Now monitoring WebSocket for position updates...');
      console.log('Check the backend logs for: "📡 Position WS update"');
    }

  } catch (error) {
    console.error('❌ Error:', error.message);
    if (error.result) {
      console.error('API Error Details:', JSON.stringify(error.result, null, 2));
    }
  }
}

activateTrailing();
