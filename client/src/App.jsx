import { NavLink, Route, Routes } from 'react-router-dom';
import { useReadOnly } from './hooks/useReadOnly.js';
import Dashboard from './pages/Dashboard.jsx';
import DataImport from './pages/DataImport.jsx';
import FeederDetail from './pages/FeederDetail.jsx';
import Feeders from './pages/Feeders.jsx';
import MeterData from './pages/MeterData.jsx';
import Methods from './pages/Methods.jsx';
import Outages from './pages/Outages.jsx';
import Risk from './pages/Risk.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/feeders', label: 'Feeders' },
  { to: '/risk', label: 'Risk' },
  { to: '/outages', label: 'Outages' },
  { to: '/meter-data', label: 'Meter data' },
  { to: '/import', label: 'Data import' },
  { to: '/methods', label: 'Methods' },
];

export default function App() {
  const readOnly = useReadOnly();
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">Grid Reliability Analytics</div>
        <nav className="nav" aria-label="Main">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <p className="sidebar-note muted small">Demo with synthetic data. No real utility is shown.</p>
      </aside>
      <main className="main">
        {readOnly && (
          <div className="notice" role="status">
            Read-only demo: you can explore everything, but changes are turned off.
          </div>
        )}
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/feeders" element={<Feeders />} />
          <Route path="/feeders/:id" element={<FeederDetail />} />
          <Route path="/risk" element={<Risk />} />
          <Route path="/outages" element={<Outages />} />
          <Route path="/meter-data" element={<MeterData />} />
          <Route path="/import" element={<DataImport />} />
          <Route path="/methods" element={<Methods />} />
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
    </div>
  );
}
