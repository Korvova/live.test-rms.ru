const TelegramBot = require('node-telegram-bot-api');

class TelegramNotifier {
  constructor() {
    this.bot = null;
    this.chatId = null;
    this.isEnabled = false;
  }

  initialize() {
    try {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      const chatId = process.env.TELEGRAM_CHAT_ID;

      if (!token || !chatId) {
        console.log('Telegram credentials not found, notifications disabled');
        return;
      }

      this.bot = new TelegramBot(token, { polling: false });
      this.chatId = chatId;
      this.isEnabled = true;

      console.log('Telegram notifier initialized');
    } catch (error) {
      console.error('Error initializing Telegram notifier:', error.message);
      this.isEnabled = false;
    }
  }

  async sendMessage(text) {
    if (!this.isEnabled) return;

    try {
      // Добавляем префикс для LIVE режима
      const tradeMode = process.env.TRADE_MODE || 'demo';
      const prefix = tradeMode === 'live' ? '👉 🌐 ' : '';
      const messageWithPrefix = prefix + text;

      await this.bot.sendMessage(this.chatId, messageWithPrefix, {
        parse_mode: 'HTML',
        disable_web_page_preview: true
      });
    } catch (error) {
      console.error('Error sending Telegram message:', error.message);
    }
  }

  // Уведомление о новом сигнале
  async notifySignal(signal) {
    const emoji = signal.type === 'LONG' ? '📈' : '📉';
    const typeIcon = signal.type === 'LONG' ? '⬆️🟢' : '⬇️🔴';

    const message = `
${emoji} <b>НОВЫЙ СИГНАЛ</b> ${emoji}

${typeIcon} <b>Тип:</b> ${signal.type}
💰 <b>Монета:</b> ${signal.symbol}

📊 <b>Параметры:</b>
├ Цена: ${signal.price.toFixed(4)}
├ MA(10): ${signal.ma10.toFixed(4)}
├ RSI(14): ${signal.rsi14.toFixed(2)}
└ Отклонение: ${signal.deviation.toFixed(2)}%

⏰ ${new Date().toLocaleString('ru-RU')}
    `.trim();

    await this.sendMessage(message);
  }

  // Уведомление об открытии позиции
  async notifyPositionOpened(symbol, type, price, qty, stake, fibStep, leverage) {
    const emoji = type === 'LONG' ? '📈' : '📉';
    const typeIcon = type === 'LONG' ? '⬆️🟢' : '⬇️🔴';
    const stopLossPrice = type === 'LONG' ? price * 0.99 : price * 1.01;
    const trailingActivatePrice = type === 'LONG' ? price * 1.01 : price * 0.99;

    const message = `
❯❯❯❯✅ <b>ПОЗИЦИЯ ОТКРЫТА</b>

${emoji} ${symbol} - ${typeIcon} <b>${type}</b>

💵 <b>Параметры:</b>
├ Цена входа: ${price.toFixed(4)}
├ Количество: ${qty.toFixed(2)} USDT
├ Ставка: ${stake.toFixed(2)} USDT
├ Плечо: ${leverage}x
├ Fibonacci шаг: ${fibStep}
├ 🛑 Stop Loss: ${stopLossPrice.toFixed(4)} (-1%)
└ 📊 Trailing 0.3% (активация @ ${trailingActivatePrice.toFixed(4)} = +1%) ⚡

⏰ ${new Date().toLocaleString('ru-RU')}
    `.trim();

    await this.sendMessage(message);
  }

  // Уведомление о REVERSAL входе (после отскока от SL)
  async notifyReversalEntry(symbol, type, price, qty, stake, fibStep, leverage, bouncePercent, consecutiveLosses) {
    const emoji = type === 'LONG' ? '📈' : '📉';
    const typeIcon = type === 'LONG' ? '⬆️🟢' : '⬇️🔴';
    const stopLossPrice = type === 'LONG' ? price * 0.99 : price * 1.01;
    const trailingActivatePrice = type === 'LONG' ? price * 1.01 : price * 0.99;

    const message = `
🔄 <b>REVERSAL ВХОД</b>

${emoji} ${symbol} - ${typeIcon} <b>${type}</b>

💵 <b>Параметры:</b>
├ Цена входа: ${price.toFixed(4)}
├ Отскок от SL: ${bouncePercent.toFixed(2)}%
├ Количество: ${qty.toFixed(2)} USDT
├ Ставка: ${stake.toFixed(2)} USDT
├ Плечо: ${leverage}x
├ Fibonacci шаг: ${fibStep}
├ Лоссов подряд: ${consecutiveLosses}
├ 🛑 Stop Loss: ${stopLossPrice.toFixed(4)} (-1%)
└ 📊 Trailing 0.3% (активация @ ${trailingActivatePrice.toFixed(4)} = +1%) ⚡

⏰ ${new Date().toLocaleString('ru-RU')}
    `.trim();

    await this.sendMessage(message);
  }

  // Уведомление об ошибке
  async notifyError(errorType, symbol, details) {
    const message = `
❌ <b>ОШИБКА</b>

🪙 Монета: ${symbol || 'N/A'}
⚠️ Тип: ${errorType}

📝 <b>Детали:</b>
${details}

⏰ ${new Date().toLocaleString('ru-RU')}
    `.trim();

    await this.sendMessage(message);
  }

  // Уведомление о закрытии позиции
  async notifyPositionClosed(symbol, type, isWin, pnl, entryPrice, exitPrice, fibStep, virtualBalance) {
    const resultEmoji = isWin ? '🎉✅' : '😩❌';
    const resultText = isWin ? '<b>WIN</b>' : '<b>LOSS</b>';
    const pnlColor = isWin ? '🟢' : '🔴';
    const pnlSign = pnl >= 0 ? '+' : '';
    const typeIcon = type === 'LONG' ? '⬆️🟢' : '⬇️🔴';

    const message = `
${resultEmoji} <b>ПОЗИЦИЯ ЗАКРЫТА</b> - ${resultText}

💰 ${symbol} - ${typeIcon} ${type}

${pnlColor} <b>PnL: ${pnlSign}${pnl.toFixed(2)} USDT</b>

📊 <b>Информация:</b>
├ Вход: ${entryPrice.toFixed(4)}
├ Выход: ${exitPrice ? exitPrice.toFixed(4) : 'N/A'}
├ Fibonacci: ${fibStep} ${isWin ? '→ 0 (сброс)' : '→ ' + Math.min(fibStep + 1, 5)}
└ Виртуальный баланс: ${virtualBalance.toFixed(2)} USDT

⏰ ${new Date().toLocaleString('ru-RU')}
    `.trim();

    await this.sendMessage(message);
  }

  // Уведомление об активации трейлинг стопа
  async notifyTrailingActivated(symbol, type, entryPrice, currentPrice, profitPercent) {
    const typeIcon = type === 'LONG' ? '⬆️🟢' : '⬇️🔴';

    const message = `
🎯 <b>TRAILING STOP АКТИВИРОВАН</b>

💰 ${symbol} - ${typeIcon} ${type}

📊 <b>Параметры:</b>
├ Цена входа: ${entryPrice.toFixed(6)}
├ Текущая цена: ${currentPrice.toFixed(6)}
├ Профит: +${profitPercent.toFixed(2)}% 💚
└ Trailing Stop: 0.3% ⚡ (активирован автоматически Bybit)

⏰ ${new Date().toLocaleString('ru-RU')}
    `.trim();

    await this.sendMessage(message);
  }
}

// Создаем синглтон
const telegramNotifier = new TelegramNotifier();
telegramNotifier.initialize();

module.exports = telegramNotifier;
