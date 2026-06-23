import PropTypes from 'prop-types';
import { Activity, Wifi, WifiOff } from 'lucide-react';

function StatBox({ label, value, color = 'text-gray-900' }) {
  return (
    <div className="flex-1 bg-gray-50 rounded-lg p-3 text-center border border-gray-100">
      <p className={`text-2xl font-bold ${color}`}>{(value || 0).toLocaleString()}</p>
      <p className="text-xs text-gray-400 mt-1 uppercase tracking-wide">{label}</p>
    </div>
  );
}
StatBox.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.number,
  color: PropTypes.string,
};

export default function ScraperStatus({ stats = {}, isConnected = false }) {
  const rawScraped  = stats.rawScraped  || 0;
  const newToday    = stats.newToday    || 0;
  const dupes       = stats.duplicatesFiltered || 0;
  const pct         = stats.progress    || 0;
  const activeSource = stats.activeSource || '';

  return (
    <div className="card p-5 flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-blue-500" />
          <h3 className="font-semibold text-gray-900 text-sm">Live Stats</h3>
        </div>
        <span className={`badge gap-1.5 ${isConnected ? 'badge-success' : 'badge-danger'}`}>
          {isConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
          {isConnected ? 'Connected' : 'Offline'}
        </span>
      </div>

      {/* Stat boxes */}
      <div className="flex gap-2">
        <StatBox label="Scraped"    value={rawScraped} color="text-blue-600" />
        <StatBox label="New leads"  value={newToday}   color="text-green-600" />
        <StatBox label="Dupes"      value={dupes}      color="text-amber-500" />
      </div>

      {/* Progress */}
      <div className="space-y-1.5">
        <div className="flex justify-between text-xs text-gray-500">
          <span>Daily progress</span>
          <span className="font-semibold text-blue-600">{Math.round(pct)}%</span>
        </div>
        <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${Math.min(100, Math.max(0, pct))}%`,
              background: 'linear-gradient(90deg, #3b82f6, #6366f1)',
            }}
          />
        </div>
      </div>

      {/* Active source tag */}
      {activeSource && (
        <p className="text-xs text-blue-600 bg-blue-50 border border-blue-100 rounded px-2 py-1">
          Currently scraping: <strong>{activeSource.replace('_', ' ')}</strong>
        </p>
      )}
    </div>
  );
}

ScraperStatus.propTypes = {
  stats:       PropTypes.shape({
    rawScraped:         PropTypes.number,
    newToday:           PropTypes.number,
    duplicatesFiltered: PropTypes.number,
    progress:           PropTypes.number,
    activeSource:       PropTypes.string,
  }),
  isConnected: PropTypes.bool,
};
