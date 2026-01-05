import { Link } from 'react-router-dom';
import TradingMode from './TradingMode';
import PositionsTable from './PositionsTable';
import './TradingMode.css';

function Home() {
  return (
    <div>
      <div style={{ padding: '20px 0', textAlign: 'center', backgroundColor: '#f5f5f5', marginBottom: '20px' }}>
        <Link
          to="/table"
          style={{
            color: '#2196F3',
            textDecoration: 'none',
            fontSize: '18px',
            fontWeight: 'bold',
            padding: '10px 20px',
            border: '2px solid #2196F3',
            borderRadius: '5px',
            display: 'inline-block'
          }}
        >
          📊 View All Coins Statistics
        </Link>
      </div>

      <TradingMode />
      <hr style={{ margin: '40px 0' }} />
      <PositionsTable />
    </div>
  );
}

export default Home;
