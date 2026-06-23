import PropTypes from 'prop-types';
import { Play, Square, RotateCcw, Loader2, Zap } from 'lucide-react';

export default function ScraperControl({
  scraperRunning = false,
  loading        = false,
  stats          = {},
  enabledSources = [],
  ecomConfig     = {},
  onStart        = () => {},
  onStop         = () => {},
  onForceRestart = () => {},
}) {
  const newToday    = stats.newToday    || 0;
  const rawScraped  = stats.rawScraped  || 0;
  const pct         = stats.progress    || 0;
  const activeSource = stats.activeSource || '';

  const hasDirectorySources = enabledSources.length > 0;
  const hasEcomSource = Object.values(ecomConfig).some(
    (c) => c.enabled && Array.isArray(c.categories) && c.categories.length > 0
  );
  const canStart = hasDirectorySources || hasEcomSource;

  return (
    <div className="card p-5 flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-gray-900 text-sm">Scraper Control</h3>
          <p className="text-xs text-gray-400 mt-0.5">
            {scraperRunning
              ? activeSource
                ? `Running — ${activeSource}`
                : 'Running…'
              : 'Idle — configure sources below then start'}
          </p>
        </div>
        {/* Live pulse indicator */}
        <span className="relative flex h-3 w-3">
          {scraperRunning && (
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
          )}
          <span className={`relative inline-flex rounded-full h-3 w-3 ${scraperRunning ? 'bg-green-500' : 'bg-gray-300'}`} />
        </span>
      </div>

      {/* Progress bar — only visible when running or has made progress */}
      {(scraperRunning || rawScraped > 0) && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-gray-500">
            <span>{newToday.toLocaleString()} new · {rawScraped.toLocaleString()} scraped</span>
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
      )}

      {/* No-source warning */}
      {!scraperRunning && !canStart && (
        <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Select at least one directory source above or enable an e-commerce platform with a category.
        </p>
      )}

      {/* Buttons */}
      <div className="flex flex-col gap-2">
        {scraperRunning ? (
          <button
            onClick={onStop}
            disabled={loading}
            className="btn btn-danger w-full gap-2"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Square className="w-4 h-4" />}
            Stop Scraper
          </button>
        ) : (
          <button
            onClick={onStart}
            disabled={loading || !canStart}
            className="btn btn-primary w-full gap-2"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            Start Scraper
          </button>
        )}

        <button
          onClick={onForceRestart}
          disabled={loading}
          className="btn btn-outline btn-sm w-full gap-1.5 text-gray-500"
          title="Clear today's progress and re-run all sources from scratch"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Force Restart (clear today)
        </button>
      </div>

      {/* Source summary pills */}
      <div className="flex flex-wrap gap-1.5">
        {enabledSources.map((s) => (
          <span key={s} className="badge badge-primary text-xs">{s.replace('_', ' ')}</span>
        ))}
        {Object.entries(ecomConfig)
          .filter(([, c]) => c.enabled && c.categories?.length > 0)
          .map(([id]) => (
            <span key={id} className="badge badge-muted text-xs flex items-center gap-1">
              <Zap className="w-2.5 h-2.5" />{id}
            </span>
          ))}
        {!canStart && (
          <span className="text-xs text-gray-400 italic">no sources selected</span>
        )}
      </div>
    </div>
  );
}

ScraperControl.propTypes = {
  scraperRunning: PropTypes.bool,
  loading:        PropTypes.bool,
  stats:          PropTypes.object,
  enabledSources: PropTypes.arrayOf(PropTypes.string),
  ecomConfig:     PropTypes.object,
  onStart:        PropTypes.func,
  onStop:         PropTypes.func,
  onForceRestart: PropTypes.func,
};
