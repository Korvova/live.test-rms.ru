require('dotenv').config();
const express = require('express');
const cors = require('cors');
const tradingRoutes = require('./routes/trading');
const scannerRoutes = require('./routes/scanner');
const prisma = require('./lib/prisma');
const marketScanner = require('./services/marketScanner');
const tradingEngine = require('./services/tradingEngine');

const app = express();
const PORT = process.env.PORT || 3078;

app.use(cors());
app.use(express.json());

app.use('/api/trading', tradingRoutes);
app.use('/api/scanner', scannerRoutes);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date() });
});

// Автозапуск сканера при старте приложения
async function autoStartScanner() {
  try {
    const settings = await prisma.tradingSettings.findFirst();

    if (settings && settings.autoStart) {
      console.log('🔄 Auto-starting scanner...');

      // Инициализируем trading engine
      await tradingEngine.initialize();

      // Подписываемся на сигналы от сканера
      marketScanner.subscribe((data) => {
        if (data.signal) {
          console.log(`📨 Received signal from scanner: ${data.signal.type} for ${data.signal.symbol}, forwarding to trading engine...`);
          tradingEngine.handleSignal(data.signal);
        }
      });
      console.log('✅ Subscribed to market scanner signals');

      // Инициализируем и запускаем сканер
      await marketScanner.initialize();

      // Синхронизируем мониторинг с началом каждой минуты (в :00 секунд)
      // Это гарантирует что оба бота (DEMO и LIVE) будут проверять reversal ОДНОВРЕМЕННО
      const now = new Date();
      const secondsUntilNextMinute = 60 - now.getSeconds();
      const msUntilNextMinute = secondsUntilNextMinute * 1000 - now.getMilliseconds();

      console.log(`⏰ Syncing monitoring to start at next minute (:00 seconds), waiting ${(msUntilNextMinute/1000).toFixed(1)}s...`);

      // Ждем до начала следующей минуты
      setTimeout(() => {
        // Первый запуск - сразу при достижении :00 секунд
        if (marketScanner.isRunning) {
          tradingEngine.monitorPositions();
          tradingEngine.checkClosedPositions();
        }

        // Затем повторяем каждую минуту (всегда в :00 секунд)
        setInterval(async () => {
          if (!marketScanner.isRunning) return;
          await tradingEngine.monitorPositions();
        }, 60000);

        setInterval(async () => {
          if (!marketScanner.isRunning) return;
          await tradingEngine.checkClosedPositions();
        }, 60000);

        console.log('✅ Monitoring synchronized to :00 seconds of each minute');
      }, msUntilNextMinute);

      console.log('✅ Scanner auto-started successfully');
    } else {
      console.log('ℹ️  Auto-start disabled in settings');
    }
  } catch (error) {
    console.error('❌ Failed to auto-start scanner:', error.message);
  }
}

app.listen(PORT, async () => {
  console.log(`🚀 Server running on port ${PORT}`);

  // Запускаем автостарт через 3 секунды после старта сервера
  setTimeout(() => {
    autoStartScanner();
  }, 3000);
});
