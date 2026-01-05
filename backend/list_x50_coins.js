require('dotenv').config({ silent: true });
const { RestClientV5 } = require('bybit-api');

(async () => {
  const client = new RestClientV5({
    key: process.env.BYBIT_DEMO_API_KEY,
    secret: process.env.BYBIT_DEMO_API_SECRET,
    demoTrading: true,
  });

  const response = await client.getInstrumentsInfo({
    category: 'linear',
  });

  const symbols = response.result.list
    .filter(item => {
      const isUSDT = item.quoteCoin === 'USDT' && item.symbol.endsWith('USDT');
      const maxLeverage = parseFloat(item.leverageFilter?.maxLeverage || 0);
      return isUSDT && maxLeverage >= 50;
    })
    .map(item => ({
      symbol: item.symbol,
      leverage: parseFloat(item.leverageFilter.maxLeverage)
    }))
    .sort((a, b) => b.leverage - a.leverage);

  console.log(`📊 Список из ${symbols.length} монет с плечом >= X50:\n`);

  // Группируем по плечу
  const byLeverage = {};
  symbols.forEach(s => {
    if (!byLeverage[s.leverage]) byLeverage[s.leverage] = [];
    byLeverage[s.leverage].push(s.symbol);
  });

  Object.entries(byLeverage).sort((a, b) => parseFloat(b[0]) - parseFloat(a[0])).forEach(([lev, syms]) => {
    console.log(`\n🔥 Плечо X${lev} (${syms.length} монет):`);
    let line = '';
    syms.forEach((sym, i) => {
      line += sym.padEnd(18);
      if ((i + 1) % 4 === 0) {
        console.log(line);
        line = '';
      }
    });
    if (line) console.log(line);
  });
})();
