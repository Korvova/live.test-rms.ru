const { WebsocketClient, RestClientV5 } = require('bybit-api');
const prisma = require('../lib/prisma');
const telegramNotifier = require('./telegramNotifier');

class MarketScanner {
  constructor() {
    this.symbols = []; // Все linear монеты с Bybit
    this.candles = {}; // Хранилище свечей: { symbol: [candles] }
    this.wsClient = null;
    this.restClient = null;
    this.isDemo = true; // По умолчанию демо режим
    this.callbacks = []; // Колбэки для отправки данных клиентам
    this.isRunning = false;
  }

  // Получить список всех linear монет с Bybit
  async fetchAllLinearSymbols() {
    try {
      console.log('Fetching all linear symbols from Bybit...');

      const response = await this.restClient.getInstrumentsInfo({
        category: 'linear',
      });

      if (response.result && response.result.list) {
        // Фильтруем только USDT perpetual контракты с плечом >= X50
        this.symbols = response.result.list
          .filter(item => {
            const isUSDT = item.quoteCoin === 'USDT' && item.symbol.endsWith('USDT');
            const maxLeverage = parseFloat(item.leverageFilter?.maxLeverage || 0);
            return isUSDT && maxLeverage >= 50;
          })
          .map(item => item.symbol);

        console.log(`Found ${this.symbols.length} USDT linear symbols with leverage >= X50`);
      } else {
        console.error('Failed to fetch symbols from Bybit');
        this.symbols = [];
      }
    } catch (error) {
      console.error('Error fetching symbols:', error);
      this.symbols = [];
    }
  }

  // Инициализация WebSocket подключения
  async initialize() {
    if (this.isRunning) {
      console.log('Market scanner is already running');
      return;
    }

    // Используем переменные окружения напрямую
    const tradeMode = process.env.TRADE_MODE || 'demo';
    this.isDemo = tradeMode === 'demo';

    const apiKey = process.env.BYBIT_API_KEY;
    const apiSecret = process.env.BYBIT_API_SECRET;
    const testnet = process.env.BYBIT_TESTNET === 'true';

    console.log(`🔍 Market Scanner initializing in ${this.isDemo ? '🟡 DEMO' : '🔴 LIVE'} mode...`);

    // Создаем REST клиент для получения списка монет
    this.restClient = new RestClientV5({
      key: apiKey,
      secret: apiSecret,
      testnet: testnet,
    });

    // Получаем список всех монет
    await this.fetchAllLinearSymbols();

    if (this.symbols.length === 0) {
      console.error('No symbols found, cannot start scanner');
      return;
    }

    // Инициализируем хранилище для каждого символа
    this.symbols.forEach(symbol => {
      this.candles[symbol] = [];
    });

    // Создаем WebSocket клиент (public stream для klines)
    this.wsClient = new WebsocketClient({
      market: 'v5',
      testnet: testnet,
    });

    // Обработчик обновлений
    this.wsClient.on('update', async (message) => {
      await this.handleKlineUpdate(message);
    });

    // Обработчик ошибок
    this.wsClient.on('error', (error) => {
      console.error('WebSocket error:', error);
    });

    // Обработчик подключения
    this.wsClient.on('open', (data) => {
      console.log('WebSocket opened:', data);
    });

    // Обработчик отключения
    this.wsClient.on('close', (data) => {
      console.log('WebSocket closed:', data);
    });

    // Обработчик ответов
    this.wsClient.on('response', (data) => {
      console.log('WebSocket response:', JSON.stringify(data).substring(0, 200));
    });

    // Подписываемся на 1-минутные свечи для каждого символа
    console.log(`Subscribing to ${this.symbols.length} symbols...`);
    this.symbols.forEach(symbol => {
      this.wsClient.subscribeV5(`kline.1.${symbol}`, 'linear');
    });

    this.isRunning = true;
    console.log('Market scanner initialized successfully');
  }

  // Обработка обновления свечи
  async handleKlineUpdate(message) {
    try {
      if (message.topic && message.topic.startsWith('kline.1.')) {
        const symbol = message.topic.split('.')[2];
        const klineData = message.data[0];

        if (!klineData) return;

        const candle = {
          timestamp: parseInt(klineData.start),
          open: parseFloat(klineData.open),
          high: parseFloat(klineData.high),
          low: parseFloat(klineData.low),
          close: parseFloat(klineData.close),
          volume: parseFloat(klineData.volume),
          confirm: klineData.confirm, // true если свеча закрыта
        };

        // Обновляем хранилище свечей
        this.updateCandles(symbol, candle);

        // Если свеча закрыта, рассчитываем индикаторы
        if (candle.confirm) {
          console.log(`🕯️ Закрытая свеча: ${symbol} @ ${candle.close.toFixed(4)}`);
          const indicators = this.calculateIndicators(symbol);

          if (indicators) {
            console.log(`📊 ${symbol}: Индикаторы рассчитаны, сохраняем в БД...`);
            const data = {
              symbol,
              price: candle.close,
              timestamp: candle.timestamp,
              ...indicators
            };

            // Сохраняем индикаторы в БД
            this.saveIndicators(symbol, indicators.ma10, indicators.rsi14);

            // Проверяем сигналы для входа
            const signal = await this.checkSignals(symbol, candle.close, indicators.ma10, indicators.rsi14);
            if (signal) {
              console.log(`🚨 SIGNAL DETECTED: ${signal.type} for ${signal.symbol} at ${signal.price.toFixed(4)} (MA: ${signal.ma10.toFixed(4)}, RSI: ${signal.rsi14.toFixed(2)}, Deviation: ${signal.deviation.toFixed(2)}%)`);

              // Отправляем уведомление в Telegram
              telegramNotifier.notifySignal(signal);

              // Отправляем сигнал всем подписчикам (включая trading логику)
              this.notifyClients({ ...data, signal });
            }

            // Логируем только периодически (каждые 10 монет), чтобы не спамить
            if (this.symbols.indexOf(symbol) % 10 === 0) {
              console.log(`${symbol}: Price=${candle.close.toFixed(4)}, MA(10)=${indicators.ma10?.toFixed(4) || 'N/A'}, RSI(14)=${indicators.rsi14?.toFixed(2) || 'N/A'}`);
            }
          }
        }
      }
    } catch (error) {
      console.error('Error handling kline update:', error);
    }
  }

  // Сохранение индикаторов в БД
  async saveIndicators(symbol, ma10, rsi14) {
    try {
      await prisma.tradedCoin.upsert({
        where: { symbol },
        update: {
          lastMA: ma10,
          lastRSI: rsi14,
          updatedAt: new Date(),
        },
        create: {
          symbol,
          lastMA: ma10,
          lastRSI: rsi14,
          virtualBalance: 20.0,
        },
      });
    } catch (error) {
      console.error(`Error saving indicators for ${symbol}:`, error.message);
    }
  }

  // Проверка сигналов для входа в позицию
  async checkSignals(symbol, price, ma10, rsi14) {
    if (!ma10 || !rsi14) return null;

    // Проверяем, нет ли уже активной позиции для этой монеты
    const coin = await prisma.tradedCoin.findUnique({
      where: { symbol },
      select: { isActive: true, isBlacklisted: true }
    });

    // Если монета уже в активной позиции или в черном списке - не генерируем сигнал
    if (coin?.isActive || coin?.isBlacklisted) {
      return null;
    }

    // Рассчитываем отклонение цены от MA в процентах
    const deviation = ((price - ma10) / ma10) * 100;

    // Проверяем условия для LONG
    // Цена < MA на ≥1.618% AND RSI < 30
    if (deviation <= -1.618 && rsi14 < 30) {
      return {
        type: 'LONG',
        symbol,
        price,
        ma10,
        rsi14,
        deviation,
      };
    }

    // Проверяем условия для SHORT
    // Цена > MA на ≥1.618% AND RSI > 70
    if (deviation >= 1.618 && rsi14 > 70) {
      return {
        type: 'SHORT',
        symbol,
        price,
        ma10,
        rsi14,
        deviation,
      };
    }

    return null;
  }

  // Обновление массива свечей для символа
  updateCandles(symbol, newCandle) {
    if (!this.candles[symbol]) {
      this.candles[symbol] = [];
    }

    const candles = this.candles[symbol];

    // Если это обновление последней свечи (не confirm), заменяем её
    if (candles.length > 0 && candles[candles.length - 1].timestamp === newCandle.timestamp) {
      candles[candles.length - 1] = newCandle;
    } else {
      // Новая свеча, добавляем в конец
      candles.push(newCandle);

      // Храним максимум 20 свечей (для RSI(14) нужно минимум 15)
      if (candles.length > 20) {
        candles.shift();
      }
    }
  }

  // Расчет MA(10)
  calculateMA10(candles) {
    if (candles.length < 10) return null;

    const closePrices = candles.slice(-10).map(c => c.close);
    const sum = closePrices.reduce((acc, price) => acc + price, 0);
    return sum / 10;
  }

  // Расчет RSI(14)
  calculateRSI14(candles) {
    if (candles.length < 15) return null; // Нужно минимум 15 свечей (14 для RSI + 1 для diff)

    const closePrices = candles.slice(-15).map(c => c.close);

    // Вычисляем разницу между свечами
    const deltas = [];
    for (let i = 1; i < closePrices.length; i++) {
      deltas.push(closePrices[i] - closePrices[i - 1]);
    }

    // Разделяем на прибыль и убытки
    const gains = deltas.map(d => d > 0 ? d : 0);
    const losses = deltas.map(d => d < 0 ? -d : 0);

    // Среднее значение прибыли и убытков за последние 14 периодов
    const avgGain = gains.reduce((acc, g) => acc + g, 0) / 14;
    const avgLoss = losses.reduce((acc, l) => acc + l, 0) / 14;

    // Защита от деления на ноль
    if (avgLoss === 0) {
      return avgGain === 0 ? 50 : 100;
    }

    // RSI = 100 - (100 / (1 + (avgGain / avgLoss)))
    const rs = avgGain / avgLoss;
    const rsi = 100 - (100 / (1 + rs));

    return rsi;
  }

  // Расчет всех индикаторов
  calculateIndicators(symbol) {
    const candles = this.candles[symbol];

    if (!candles || candles.length < 15) {
      return null; // Недостаточно данных
    }

    // Фильтруем только закрытые свечи
    const confirmedCandles = candles.filter(c => c.confirm);

    if (confirmedCandles.length < 15) {
      // Логируем прогресс для каждой 10-й монеты
      if (Math.random() < 0.01) {
        console.log(`⏳ ${symbol}: ${confirmedCandles.length}/15 закрытых свечей`);
      }
      return null; // Недостаточно закрытых свечей
    }

    return {
      ma10: this.calculateMA10(confirmedCandles),
      rsi14: this.calculateRSI14(confirmedCandles),
      candlesCount: confirmedCandles.length
    };
  }

  // Регистрация колбэка для получения данных
  subscribe(callback) {
    this.callbacks.push(callback);
  }

  // Отправка данных всем подписчикам
  notifyClients(data) {
    this.callbacks.forEach(callback => {
      try {
        callback(data);
      } catch (error) {
        console.error('Error notifying client:', error);
      }
    });
  }

  // Остановка сканера
  async stop() {
    if (this.wsClient) {
      this.wsClient.closeAll();
      this.isRunning = false;
      console.log('Market scanner stopped');
    }
  }

  // Получить текущее состояние
  getState() {
    const state = {};

    this.symbols.forEach(symbol => {
      const indicators = this.calculateIndicators(symbol);
      const candles = this.candles[symbol] || [];
      const lastCandle = candles[candles.length - 1];

      state[symbol] = {
        price: lastCandle?.close || null,
        timestamp: lastCandle?.timestamp || null,
        indicators: indicators || {},
        candlesCount: candles.filter(c => c.confirm).length
      };
    });

    return state;
  }
}

// Создаем синглтон
const marketScanner = new MarketScanner();

module.exports = marketScanner;
