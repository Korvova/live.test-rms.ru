import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

const API_URL = '/api/scanner';

function CoinsTable() {
  const [coins, setCoins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sortConfig, setSortConfig] = useState({ key: 'totalTrades', direction: 'desc' });

  useEffect(() => {
    fetchCoins();

    // Обновляем данные каждые 10 секунд
    const interval = setInterval(fetchCoins, 10000);
    return () => clearInterval(interval);
  }, []);

  const fetchCoins = async () => {
    try {
      const response = await fetch(`${API_URL}/coins`);
      const data = await response.json();
      if (response.ok) {
        setCoins(data.coins || []);
      }
    } catch (err) {
      console.error('Error fetching coins:', err);
    } finally {
      setLoading(false);
    }
  };

  const toggleBlacklist = async (symbol, isActive) => {
    if (isActive) {
      alert('Cannot blacklist coin with active position. Close position first.');
      return;
    }

    try {
      const response = await fetch(`${API_URL}/blacklist/${symbol}`, {
        method: 'POST',
      });

      if (response.ok) {
        // Обновляем список монет
        fetchCoins();
      } else {
        const data = await response.json();
        alert(`Error: ${data.error || 'Failed to toggle blacklist'}`);
      }
    } catch (err) {
      console.error('Error toggling blacklist:', err);
      alert('Error toggling blacklist');
    }
  };

  const sortData = (key) => {
    let direction = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const getSortedCoins = () => {
    const sorted = [...coins].sort((a, b) => {
      let aVal = a[sortConfig.key];
      let bVal = b[sortConfig.key];

      // Для win rate нужен специальный расчет
      if (sortConfig.key === 'winRate') {
        aVal = a.totalTrades > 0 ? (a.winCount / a.totalTrades) * 100 : 0;
        bVal = b.totalTrades > 0 ? (b.winCount / b.totalTrades) * 100 : 0;
      }

      if (aVal < bVal) {
        return sortConfig.direction === 'asc' ? -1 : 1;
      }
      if (aVal > bVal) {
        return sortConfig.direction === 'asc' ? 1 : -1;
      }
      return 0;
    });
    return sorted;
  };

  const getSortArrow = (key) => {
    if (sortConfig.key !== key) return ' ↕';
    return sortConfig.direction === 'asc' ? ' ↑' : ' ↓';
  };

  if (loading) {
    return <div style={{ padding: '20px' }}>Loading...</div>;
  }

  const sortedCoins = getSortedCoins();
  const coinsWithTrades = sortedCoins.filter(c => c.totalTrades > 0);

  return (
    <div style={{ padding: '20px' }}>
      <h2>All Coins Statistics ({coins.length} total, {coinsWithTrades.length} with trades)</h2>

      <div style={{ marginBottom: '20px' }}>
        <Link to="/" style={{ color: '#2196F3', textDecoration: 'none', fontSize: '16px' }}>← Back to Dashboard</Link>
      </div>

      {coins.length === 0 ? (
        <p>No coins found</p>
      ) : (
        <table border="1" cellPadding="8" cellSpacing="0" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
          <thead style={{ backgroundColor: '#f0f0f0' }}>
            <tr>
              <th onClick={() => sortData('symbol')} style={{ cursor: 'pointer' }}>
                Symbol{getSortArrow('symbol')}
              </th>
              <th onClick={() => sortData('fibStep')} style={{ cursor: 'pointer' }}>
                Fib Step{getSortArrow('fibStep')}
              </th>
              <th onClick={() => sortData('virtualBalance')} style={{ cursor: 'pointer' }}>
                Virtual Balance{getSortArrow('virtualBalance')}
              </th>
              <th onClick={() => sortData('totalTrades')} style={{ cursor: 'pointer' }}>
                Total Trades{getSortArrow('totalTrades')}
              </th>
              <th onClick={() => sortData('winRate')} style={{ cursor: 'pointer' }}>
                Win Rate{getSortArrow('winRate')}
              </th>
              <th onClick={() => sortData('winCount')} style={{ cursor: 'pointer' }}>
                Wins{getSortArrow('winCount')}
              </th>
              <th onClick={() => sortData('lossCount')} style={{ cursor: 'pointer' }}>
                Losses{getSortArrow('lossCount')}
              </th>
              <th onClick={() => sortData('longCount')} style={{ cursor: 'pointer' }}>
                Longs{getSortArrow('longCount')}
              </th>
              <th onClick={() => sortData('shortCount')} style={{ cursor: 'pointer' }}>
                Shorts{getSortArrow('shortCount')}
              </th>
              <th>Active</th>
              <th>Blacklist</th>
            </tr>
          </thead>
          <tbody>
            {sortedCoins.map((coin) => {
              const winRate = coin.totalTrades > 0
                ? ((coin.winCount / coin.totalTrades) * 100).toFixed(1)
                : 0;

              const winRateColor = winRate >= 50 ? '#4CAF50' : winRate > 0 ? '#FF9800' : '#666';

              return (
                <tr key={coin.id} style={{ backgroundColor: coin.isActive ? '#e3f2fd' : 'white' }}>
                  <td style={{
                    fontWeight: 'bold',
                    textDecoration: coin.isBlacklisted ? 'line-through' : 'none',
                    color: coin.isBlacklisted ? '#999' : 'inherit'
                  }}>
                    {coin.symbol}
                  </td>
                  <td style={{ textAlign: 'center', color: coin.fibStep > 0 ? '#f44336' : '#666' }}>
                    {coin.fibStep}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    ${coin.virtualBalance.toFixed(2)}
                  </td>
                  <td style={{ textAlign: 'center' }}>{coin.totalTrades}</td>
                  <td style={{ textAlign: 'center', fontWeight: 'bold', color: winRateColor }}>
                    {winRate}%
                  </td>
                  <td style={{ textAlign: 'center', color: '#4CAF50' }}>{coin.winCount}</td>
                  <td style={{ textAlign: 'center', color: '#f44336' }}>{coin.lossCount}</td>
                  <td style={{ textAlign: 'center' }}>{coin.longCount}</td>
                  <td style={{ textAlign: 'center' }}>{coin.shortCount}</td>
                  <td style={{ textAlign: 'center' }}>
                    {coin.isActive ? (
                      <span style={{ color: '#4CAF50', fontWeight: 'bold' }}>✓</span>
                    ) : (
                      <span style={{ color: '#ccc' }}>—</span>
                    )}
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={coin.isBlacklisted || false}
                      onChange={() => toggleBlacklist(coin.symbol, coin.isActive)}
                      disabled={coin.isActive}
                      style={{ cursor: coin.isActive ? 'not-allowed' : 'pointer' }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default CoinsTable;
