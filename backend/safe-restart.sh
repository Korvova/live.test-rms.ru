#!/bin/bash

echo "🔍 Проверяю systemd сервисы..."

# Останавливаем systemd сервис если запущен
if systemctl is-active --quiet mix-backend.service; then
  echo "⚠️  Останавливаю mix-backend.service (конфликт с PM2)..."
  systemctl stop mix-backend.service
  systemctl disable mix-backend.service 2>/dev/null
  echo "✅ Systemd сервис остановлен"
fi

echo "🔍 Проверяю старые процессы node index.js..."

# Находим все процессы node index.js (кроме grep)
OLD_PIDS=$(ps aux | grep "[n]ode.*index.js" | awk '{print $2}')

if [ -n "$OLD_PIDS" ]; then
  echo "🗑️  Найдены старые процессы: $OLD_PIDS"
  echo "⚠️  Убиваю старые процессы..."
  kill -9 $OLD_PIDS 2>/dev/null
  sleep 1
  echo "✅ Старые процессы убиты"
else
  echo "✅ Старых процессов не найдено"
fi

echo "🔄 Перезапускаю PM2..."
pm2 restart mix-trading-bot

sleep 2

echo ""
echo "📊 Текущие процессы:"
ps aux | grep "[n]ode.*index.js" | awk '{print "PID:", $2, "| Started:", $9, "| CPU:", $3"%", "| Mem:", $4"%"}'

echo ""
echo "✅ Перезапуск завершен!"
