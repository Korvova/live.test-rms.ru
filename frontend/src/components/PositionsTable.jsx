import { useState, useEffect } from 'react';

const API_URL = '/api/scanner';

function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [isRunning, setIsRunning] = useState(false);

  useEffect(() => {
    fetchStatus();
    fetchPositions();
    fetchStats();

    // Обновляем позиции каждые 5 секунд
    const interval = setInterval(() => {
      fetchStatus();
      fetchPositions();
      fetchStats();
    }, 5000);

    return () => clearInterval(interval);
  }, []);

  const fetchStatus = async () => {
    try {
      const response = await fetch(`${API_URL}/status`);
      const data = await response.json();
      if (response.ok) {
        setIsRunning(data.isRunning);
      }
    } catch (err) {
      console.error('Error fetching status:', err);
    }
  };

  const fetchPositions = async () => {
    try {
      const response = await fetch(`${API_URL}/positions`);
      const data = await response.json();
      if (response.ok) {
        setPositions(data.positions || []);
      }
    } catch (err) {
      console.error('Error fetching positions:', err);
    }
  };

  const fetchStats = async () => {
    try {
      const response = await fetch(`${API_URL}/stats`);
      const data = await response.json();
      if (response.ok) {
        setStats(data);
      }
    } catch (err) {
      console.error('Error fetching stats:', err);
    }
  };

  const startScanner = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_URL}/start`, {
        method: 'POST',
      });
      const data = await response.json();

      if (response.ok) {
        setIsRunning(true);
        alert(`Scanner started! Monitoring ${data.symbolsCount} symbols`);
      } else {
        setError(data.error || 'Failed to start scanner');
      }
    } catch (err) {
      console.error('Error starting scanner:', err);
      setError('Error starting scanner');
    } finally {
      setLoading(false);
    }
  };

  const stopScanner = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_URL}/stop`, {
        method: 'POST',
      });

      if (response.ok) {
        setIsRunning(false);
        alert('Scanner stopped');
      } else {
        const data = await response.json();
        setError(data.error || 'Failed to stop scanner');
      }
    } catch (err) {
      console.error('Error stopping scanner:', err);
      setError('Error stopping scanner');
    } finally {
      setLoading(false);
    }
  };

  const closePosition = async (symbol) => {
    if (!confirm(`Are you sure you want to close position for ${symbol}?`)) {
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/close/${symbol}`, {
        method: 'POST',
      });
      const data = await response.json();

      if (response.ok) {
        alert(`Position for ${symbol} closed successfully`);
        fetchPositions();
        fetchStats();
      } else {
        alert(`Error: ${data.error || 'Failed to close position'}`);
      }
    } catch (err) {
      console.error('Error closing position:', err);
      alert('Error closing position');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: '20px' }}>
        <h2>Trading Bot Scanner</h2>

        <div style={{ marginBottom: '10px' }}>
          {!isRunning ? (
            <button onClick={startScanner} disabled={loading}>
              Start Scanner
            </button>
          ) : (
            <button onClick={stopScanner} disabled={loading}>
              Stop Scanner
            </button>
          )}
        </div>

        {error && <p style={{ color: 'red' }}>{error}</p>}
        {loading && <p>Loading...</p>}
      </div>

      {stats && (
        <div style={{ marginBottom: '20px', padding: '15px', border: '1px solid #ddd', borderRadius: '5px', backgroundColor: '#f9f9f9' }}>
          <h3>📊 Trading Statistics</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '15px' }}>
            <div style={{ padding: '10px', backgroundColor: '#fff', borderRadius: '3px' }}>
              <div style={{ fontSize: '12px', color: '#666' }}>Total Coins Tracked</div>
              <div style={{ fontSize: '24px', fontWeight: 'bold' }}>{stats.totalCoins}</div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#fff', borderRadius: '3px' }}>
              <div style={{ fontSize: '12px', color: '#666' }}>Active Positions</div>
              <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#2196F3' }}>{stats.activePositions}</div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#fff', borderRadius: '3px' }}>
              <div style={{ fontSize: '12px', color: '#666' }}>Total Trades</div>
              <div style={{ fontSize: '24px', fontWeight: 'bold' }}>{stats.totalTrades}</div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#fff', borderRadius: '3px' }}>
              <div style={{ fontSize: '12px', color: '#666' }}>Win Rate</div>
              <div style={{ fontSize: '24px', fontWeight: 'bold', color: stats.winRate >= 50 ? '#4CAF50' : '#f44336' }}>
                {stats.winRate}%
              </div>
              <div style={{ fontSize: '12px', color: '#666' }}>
                {stats.totalWins}W / {stats.totalLosses}L
              </div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#fff', borderRadius: '3px' }}>
              <div style={{ fontSize: '12px', color: '#666' }}>Longs / Shorts</div>
              <div style={{ fontSize: '20px', fontWeight: 'bold' }}>
                <span style={{ color: '#4CAF50' }}>{stats.totalLongs}</span> / <span style={{ color: '#f44336' }}>{stats.totalShorts}</span>
              </div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#fff', borderRadius: '3px' }}>
              <div style={{ fontSize: '12px', color: '#666' }}>Total Virtual Balance</div>
              <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#FF9800' }}>
                ${stats.totalVirtualBalance.toFixed(2)}
              </div>
            </div>
          </div>
        </div>
      )}

      <h3>Open Positions ({positions.length})</h3>

      {positions.length === 0 ? (
        <p>No open positions</p>
      ) : (
        <table border="1" cellPadding="10" cellSpacing="0" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Type</th>
              <th>Entry Price</th>
              <th>Stop Loss</th>
              <th>Trailing SL</th>
              <th>Fib Step</th>
              <th>Virtual Balance</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((pos) => (
              <tr key={pos.symbol}>
                <td>{pos.symbol}</td>
                <td>{pos.positionType}</td>
                <td>{pos.entryPrice?.toFixed(4) || 'N/A'}</td>
                <td>{pos.stopLoss?.toFixed(4) || 'N/A'}</td>
                <td>{pos.trailingActive ? 'Active (0.3%)' : 'Not Active'}</td>
                <td>{pos.fibStep}</td>
                <td>${pos.virtualBalance.toFixed(2)}</td>
                <td>
                  <button onClick={() => closePosition(pos.symbol)} disabled={loading}>
                    Close
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default PositionsTable;
