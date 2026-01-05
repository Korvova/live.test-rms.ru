import { useState, useEffect } from 'react';

const API_URL = '/api/trading';

function TradingMode() {
  const [mode, setMode] = useState('live'); // ТОЛЬКО LIVE РЕЖИМ!
  const [balance, setBalance] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [tradingDirection, setTradingDirection] = useState('BOTH');
  const [balanceStats, setBalanceStats] = useState(null);
  const [adjustPercentage, setAdjustPercentage] = useState(0);
  const [adjustSuccess, setAdjustSuccess] = useState(null);

  // Загрузка данных при монтировании компонента
  useEffect(() => {
    fetchBalance();
    fetchTradingDirection();
    fetchBalanceStats();
  }, []);

  // Получить баланс
  const fetchBalance = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_URL}/balance`);
      const data = await response.json();

      if (response.ok) {
        setBalance(data);
      } else {
        setError(data.error || 'Не удалось загрузить баланс');
      }
    } catch (err) {
      console.error('Error fetching balance:', err);
      setError('Ошибка при загрузке баланса');
    } finally {
      setLoading(false);
    }
  };

  // Получить текущее направление торговли
  const fetchTradingDirection = async () => {
    try {
      const response = await fetch('/api/scanner/settings');
      const data = await response.json();
      if (response.ok && data.tradingDirection) {
        setTradingDirection(data.tradingDirection);
      }
    } catch (err) {
      console.error('Error fetching trading direction:', err);
    }
  };

  // Обновить направление торговли
  const updateTradingDirection = async (direction) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/scanner/settings/direction', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ direction }),
      });

      const data = await response.json();

      if (response.ok) {
        setTradingDirection(direction);
        console.log('Trading direction updated:', direction);
      } else {
        setError(data.error || 'Не удалось обновить направление');
      }
    } catch (err) {
      console.error('Error updating trading direction:', err);
      setError('Ошибка при обновлении направления');
    } finally {
      setLoading(false);
    }
  };

  // Получить статистику балансов
  const fetchBalanceStats = async () => {
    try {
      const response = await fetch(`${API_URL}/balance/stats`);
      const data = await response.json();
      if (response.ok) {
        setBalanceStats(data);
      }
    } catch (err) {
      console.error('Error fetching balance stats:', err);
    }
  };

  // Изменить балансы на процент
  const adjustBalances = async () => {
    if (adjustPercentage === 0) {
      setError('Введите процент изменения');
      return;
    }

    setLoading(true);
    setError(null);
    setAdjustSuccess(null);

    try {
      const response = await fetch(`${API_URL}/balance/adjust`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ percentage: adjustPercentage }),
      });

      const data = await response.json();

      if (response.ok) {
        setAdjustSuccess(`✅ Обновлено ${data.coinsUpdated} монет на ${data.percentage}%. Средний баланс: ${data.avgBalance} USDT`);
        setAdjustPercentage(0);
        await fetchBalanceStats(); // Обновляем статистику
      } else {
        setError(data.error || 'Не удалось изменить балансы');
      }
    } catch (err) {
      console.error('Error adjusting balances:', err);
      setError('Ошибка при изменении балансов');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div style={{
        padding: '15px',
        border: '2px solid #f44336',
        borderRadius: '8px',
        backgroundColor: '#ffebee',
        marginBottom: '20px'
      }}>
        <h2 style={{ margin: 0, color: '#d32f2f' }}>🔴 LIVE РЕЖИМ - БОЕВОЙ BYBIT</h2>
        <p style={{ margin: '5px 0 0 0', fontSize: '14px', color: '#666' }}>
          Все сделки реальные! Будьте осторожны!
        </p>
      </div>

      <div style={{ marginTop: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '8px' }}>
        <h3>Направление торговли</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <label style={{ cursor: 'pointer' }}>
            <input
              type="radio"
              name="tradingDirection"
              value="BOTH"
              checked={tradingDirection === 'BOTH'}
              onChange={(e) => updateTradingDirection(e.target.value)}
              disabled={loading}
            />
            <span style={{ marginLeft: '8px' }}>LONG и SHORT</span>
          </label>
          <label style={{ cursor: 'pointer' }}>
            <input
              type="radio"
              name="tradingDirection"
              value="LONG_ONLY"
              checked={tradingDirection === 'LONG_ONLY'}
              onChange={(e) => updateTradingDirection(e.target.value)}
              disabled={loading}
            />
            <span style={{ marginLeft: '8px' }}>Только LONG</span>
          </label>
          <label style={{ cursor: 'pointer' }}>
            <input
              type="radio"
              name="tradingDirection"
              value="SHORT_ONLY"
              checked={tradingDirection === 'SHORT_ONLY'}
              onChange={(e) => updateTradingDirection(e.target.value)}
              disabled={loading}
            />
            <span style={{ marginLeft: '8px' }}>Только SHORT</span>
          </label>
        </div>
      </div>

      <div style={{ marginTop: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '8px', backgroundColor: '#f9f9f9' }}>
        <h3>💰 Управление виртуальными балансами</h3>

        {balanceStats && (
          <div style={{ marginBottom: '15px', fontSize: '14px' }}>
            <p><strong>Всего монет:</strong> {balanceStats.totalCoins}</p>
            <p><strong>Средний баланс:</strong> {balanceStats.avgBalance} USDT</p>
            <p><strong>Мин / Макс:</strong> {balanceStats.minBalance} / {balanceStats.maxBalance} USDT</p>
          </div>
        )}

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <input
            type="number"
            value={adjustPercentage}
            onChange={(e) => setAdjustPercentage(parseFloat(e.target.value) || 0)}
            placeholder="Процент изменения"
            style={{
              padding: '8px',
              fontSize: '16px',
              width: '150px',
              borderRadius: '4px',
              border: '1px solid #ccc'
            }}
            disabled={loading}
          />
          <span style={{ fontSize: '14px', color: '#666' }}>%</span>
          <button
            onClick={adjustBalances}
            disabled={loading || adjustPercentage === 0}
            style={{
              padding: '8px 16px',
              fontSize: '14px',
              backgroundColor: adjustPercentage > 0 ? '#4CAF50' : adjustPercentage < 0 ? '#f44336' : '#ccc',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: loading || adjustPercentage === 0 ? 'not-allowed' : 'pointer',
              opacity: loading || adjustPercentage === 0 ? 0.6 : 1
            }}
          >
            {adjustPercentage > 0 ? `Увеличить на ${adjustPercentage}%` : adjustPercentage < 0 ? `Уменьшить на ${Math.abs(adjustPercentage)}%` : 'Применить'}
          </button>
          <button
            onClick={fetchBalanceStats}
            disabled={loading}
            style={{
              padding: '8px 16px',
              fontSize: '14px',
              backgroundColor: '#2196F3',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: loading ? 'not-allowed' : 'pointer'
            }}
          >
            🔄 Обновить
          </button>
        </div>

        <div style={{ marginTop: '10px', fontSize: '12px', color: '#666' }}>
          <p>Примеры: -20% уменьшит балансы на 20%, +100% увеличит вдвое</p>
        </div>

        {adjustSuccess && (
          <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#d4edda', color: '#155724', borderRadius: '4px' }}>
            {adjustSuccess}
          </div>
        )}
      </div>

      <div>
        {loading && <p>Загрузка...</p>}
        {error && <p style={{ color: '#f44336' }}>{error}</p>}
        {balance && !loading && (
          <>
            <h1>{balance.balance.toFixed(2)} {balance.currency}</h1>
            <p style={{ color: '#d32f2f', fontWeight: 'bold' }}>🔴 LIVE Режим</p>
          </>
        )}
        <button onClick={fetchBalance} disabled={loading}>
          Обновить
        </button>
      </div>
    </div>
  );
}

export default TradingMode;
