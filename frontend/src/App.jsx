import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import Home from './components/Home'
import CoinsTable from './components/CoinsTable'

function App() {
  return (
    <Router>
      <div className="App">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/table" element={<CoinsTable />} />
        </Routes>
      </div>
    </Router>
  )
}

export default App
