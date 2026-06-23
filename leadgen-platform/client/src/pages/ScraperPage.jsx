import { useState, useCallback, useEffect } from 'react';
import PropTypes from 'prop-types';
import {
  Play, Square, Wifi, WifiOff, RefreshCw, Database,
  Filter, Clock, Activity, AlertCircle, RotateCcw,
  ShoppingBag, Plus, X, ChevronDown,
} from 'lucide-react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import useRealTimeLeads from '../hooks/useRealTimeLeads';
import useScraperStore from '../store/scraperStore';
import ScraperService from '../services/scraper.service';
import { useSocket } from '../hooks/useSocket';

dayjs.extend(relativeTime);

// ─── Constants ────────────────────────────────────────────────────────────────
const DIRECTORY_SOURCES = [
  { id: 'google_maps',  label: 'Google Maps',       icon: '🗺️' },
  { id: 'justdial',     label: 'JustDial',           icon: '📞' },
  { id: 'sulekha',      label: 'Sulekha',            icon: '🔍' },
  { id: 'indiamart',    label: 'IndiaMart',          icon: '🏭' },
  { id: 'tradeindia',   label: 'TradeIndia',         icon: '📦' },
  { id: 'linkedin',     label: 'LinkedIn',           icon: '💼' },
];

const ECOM_PLATFORMS = [
  { id: 'amazon',   label: 'Amazon India',  icon: '🛒', hint: 'Find low-ranking sellers → search their contact info' },
  { id: 'flipkart', label: 'Flipkart',      icon: '📱', hint: 'Mid/last page sellers = struggling with visibility' },
  { id: 'meesho',   label: 'Meesho',        icon: '👗', hint: 'Suppliers on later pages = need more exposure' },
  { id: 'shopsy',   label: 'Shopsy',        icon: '🏪', hint: 'Small shop sellers — excellent B2B leads' },
];

const PAGE_TARGETS = [
  { id: 'all',  label: 'All pages (wide sweep)', desc: 'Maximum coverage — takes longer' },
  { id: 'mid',  label: 'Mid pages (5–10)',        desc: 'Good visibility but not ranking top' },
  { id: 'last', label: 'Last pages (12–20)',       desc: 'Not ranking — most likely to need help' },
  { id: 'both', label: 'Both ranges',              desc: 'Mid + last — high coverage' },
];

const STATUS_COLORS = {
  completed: 'badge-success',
  running:   'badge-primary',
  failed:    'badge-danger',
  stopped:   'badge-warning',
  pending:   'badge-muted',
};

// ─── Sub-components ────────────────────────────────────────────────────────────

function ConnectionBadge({ isConnected }) {
  return (
    <span className={`badge ${isConnected ? 'badge-success' : 'badge-danger'} gap-1.5`}>
      {isConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
      {isConnected ? 'Live' : 'Disconnected'}
    </span>
  );
}
ConnectionBadge.propTypes = { isConnected: PropTypes.bool.isRequired };

function ProgressBar({ value, label = null }) {
  return (
    <div className="space-y-1">
      {label && (
        <div className="flex justify-between text-xs text-gray-500">
          <span>{label}</span>
          <span>{Math.round(value)}%</span>
        </div>
      )}
      <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
        <div className="h-full bg-blue-600 rounded-full transition-all duration-500"
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
      </div>
    </div>
  );
}
ProgressBar.propTypes = { value: PropTypes.number.isRequired, label: PropTypes.string };

function StatCard({ title, value, sub = null, color = 'blue' }) {
  const colorMap = {
    blue:   'bg-blue-50 text-blue-700',
    green:  'bg-green-50 text-green-700',
    orange: 'bg-orange-50 text-orange-700',
    purple: 'bg-purple-50 text-purple-700',
  };
  return (
    <div className="card p-4 flex flex-col gap-1">
      <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">{title}</p>
      <p className={`text-2xl font-bold ${colorMap[color] || 'text-gray-800'} rounded px-1 -mx-1`}>{value}</p>
      {sub && <p className="text-xs text-gray-400">{sub}</p>}
    </div>
  );
}
StatCard.propTypes = {
  title: PropTypes.string.isRequired,
  value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
  sub:   PropTypes.string,
  color: PropTypes.string,
};

function SourceToggle({ source, enabled, active, onToggle }) {
  return (
    <div className={`flex items-center justify-between p-3 rounded-lg border transition-colors
      ${active ? 'border-blue-300 bg-blue-50' : 'border-gray-200 bg-white'}
      ${!enabled ? 'opacity-50' : ''}`}>
      <div className="flex items-center gap-2">
        <span className="text-lg">{source.icon}</span>
        <div>
          <p className="text-sm font-medium text-gray-800">{source.label}</p>
          {active && (
            <p className="text-xs text-blue-600 flex items-center gap-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
              Scraping…
            </p>
          )}
        </div>
      </div>
      <button type="button" role="switch" aria-checked={enabled} onClick={() => onToggle(source.id)}
        className={`toggle ${enabled ? 'bg-blue-600' : 'bg-gray-300'}`}>
        <span className={`toggle-thumb ${enabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </button>
    </div>
  );
}
SourceToggle.propTypes = {
  source:   PropTypes.shape({ id: PropTypes.string, icon: PropTypes.string, label: PropTypes.string }).isRequired,
  enabled:  PropTypes.bool.isRequired,
  active:   PropTypes.bool.isRequired,
  onToggle: PropTypes.func.isRequired,
};

function JobHistoryTable({ jobs }) {
  if (!jobs || jobs.length === 0) {
    return (
      <div className="text-center py-10 text-gray-400">
        <Database className="w-8 h-8 mx-auto mb-2 opacity-40" />
        <p className="text-sm">No job history yet</p>
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr><th>Started</th><th>Duration</th><th>Sources</th><th>Raw</th><th>New</th><th>Dupes</th><th>Status</th></tr>
        </thead>
        <tbody>
          {jobs.map((job, i) => (
            <tr key={job._id || i}>
              <td className="whitespace-nowrap">{dayjs(job.startedAt).fromNow()}</td>
              <td>{job.endedAt ? `${Math.round((new Date(job.endedAt) - new Date(job.startedAt)) / 60000)}m` : '—'}</td>
              <td><div className="flex flex-wrap gap-1">{(job.sources || []).map((s) => <span key={s} className="badge badge-muted">{s}</span>)}</div></td>
              <td className="font-medium">{job.rawCount ?? '—'}</td>
              <td className="font-medium text-green-700">{job.newCount ?? '—'}</td>
              <td className="font-medium text-orange-600">{job.dupCount ?? '—'}</td>
              <td><span className={`badge ${STATUS_COLORS[job.status] || 'badge-muted'}`}>{job.status}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
JobHistoryTable.propTypes = { jobs: PropTypes.arrayOf(PropTypes.object).isRequired };

// ─── Integrated Category Editor ───────────────────────────────────────────────
function IntegratedCategoryEditor({ categories, pageTarget, onCategoriesChange, onPageTargetChange }) {
  const [newCat, setNewCat] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState('');

  const addCat = () => {
    const c = newCat.trim().toLowerCase();
    if (!c) return;
    if (categories.includes(c)) { setNewCat(''); return; }
    onCategoriesChange([...categories, c]);
    setNewCat('');
  };

  const removeCat = (origIdx) => onCategoriesChange(categories.filter((_, j) => j !== origIdx));

  const visible = filter.trim()
    ? categories.map((c, i) => ({ c, i })).filter(({ c }) => c.includes(filter.toLowerCase()))
    : categories.map((c, i) => ({ c, i }));

  return (
    <div className="space-y-4">
      <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800 flex items-center gap-2 flex-wrap">
        <span>
          <strong>Integrated mode:</strong> All 4 platforms (Amazon, Flipkart, Meesho, Shopsy) use your curated keyword list automatically.
        </span>
        <span className="bg-blue-100 text-blue-700 rounded px-2 py-0.5 text-xs font-semibold shrink-0">
          {categories.length} keywords
        </span>
      </div>

      <div className="flex items-center gap-3">
        <label className="text-xs font-medium text-gray-600 shrink-0">Target Pages</label>
        <div className="relative max-w-xs">
          <select className="input text-sm appearance-none pr-8" value={pageTarget}
            onChange={(e) => onPageTargetChange(e.target.value)}>
            {PAGE_TARGETS.map((pt) => (
              <option key={pt.id} value={pt.id}>{pt.label} — {pt.desc}</option>
            ))}
          </select>
          <ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-gray-400 pointer-events-none" />
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-gray-600 mb-1">Add Keyword</p>
        <div className="flex gap-2">
          <input className="input text-sm flex-1" value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addCat()}
            placeholder="e.g. electric vehicles, organic tea…" />
          <button type="button" className="btn btn-primary btn-sm shrink-0"
            onClick={addCat} disabled={!newCat.trim()}>
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div>
        <button type="button"
          className="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-blue-600 transition-colors"
          onClick={() => setExpanded((e) => !e)}>
          <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
          {expanded ? 'Hide' : 'View / Edit'} full keyword list ({categories.length})
        </button>

        {expanded && (
          <div className="mt-3 space-y-2">
            <input className="input text-sm" value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter keywords…" />
            {filter && <p className="text-xs text-gray-400">Showing {visible.length} of {categories.length}</p>}
            <div className="max-h-64 overflow-y-auto p-3 bg-gray-50 border border-gray-200 rounded-lg">
              {visible.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {visible.map(({ c, i }) => (
                    <span key={i} className="badge badge-muted gap-1 pr-1">
                      {c}
                      <button type="button" onClick={() => removeCat(i)}
                        className="text-gray-400 hover:text-red-500 ml-0.5">
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-gray-400 text-center py-4">
                  {filter ? `No keywords match "${filter}"` : 'No keywords added yet'}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
IntegratedCategoryEditor.propTypes = {
  categories:         PropTypes.arrayOf(PropTypes.string).isRequired,
  pageTarget:         PropTypes.string.isRequired,
  onCategoriesChange: PropTypes.func.isRequired,
  onPageTargetChange: PropTypes.func.isRequired,
};

// ─── E-commerce Platform Config Card (manual mode) ────────────────────────────
function EcomPlatformCard({ platform, config, onChange }) {
  const [newCat, setNewCat] = useState('');

  const addCategory = () => {
    const cat = newCat.trim();
    if (!cat) return;
    onChange({ ...config, categories: [...(config.categories || []), cat] });
    setNewCat('');
  };

  const removeCategory = (i) => {
    onChange({ ...config, categories: config.categories.filter((_, j) => j !== i) });
  };

  const enabled = config.enabled || false;

  return (
    <div className={`border rounded-xl transition-all ${enabled ? 'border-blue-200 bg-blue-50/30' : 'border-gray-200 bg-white opacity-70'}`}>
      {/* Header row */}
      <div className="flex items-center justify-between p-4">
        <div className="flex items-center gap-3">
          <span className="text-2xl">{platform.icon}</span>
          <div>
            <p className="text-sm font-semibold text-gray-900">{platform.label}</p>
            <p className="text-xs text-gray-500">{platform.hint}</p>
          </div>
        </div>
        <button type="button" role="switch" aria-checked={enabled}
          onClick={() => onChange({ ...config, enabled: !enabled })}
          className={`toggle ${enabled ? 'bg-blue-600' : 'bg-gray-300'}`}>
          <span className={`toggle-thumb ${enabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
        </button>
      </div>

      {/* Expanded config when enabled */}
      {enabled && (
        <div className="px-4 pb-4 border-t border-blue-100 space-y-3 pt-3">
          {/* Page target */}
          <div>
            <label className="label text-xs">Target Pages</label>
            <div className="relative">
              <select
                className="input text-sm appearance-none pr-8"
                value={config.pageTarget || 'last'}
                onChange={(e) => onChange({ ...config, pageTarget: e.target.value })}
              >
                {PAGE_TARGETS.map((pt) => (
                  <option key={pt.id} value={pt.id}>{pt.label} — {pt.desc}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-gray-400 pointer-events-none" />
            </div>
          </div>

          {/* Categories */}
          <div>
            <label className="label text-xs">
              Categories / Keywords
              <span className="text-gray-400 ml-1 font-normal">(optional — leave empty to use all 33 built-in keywords)</span>
            </label>
            <div className="flex gap-2 mb-2">
              <input
                className="input text-sm flex-1"
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addCategory()}
                placeholder="e.g. gym equipment, led bulbs, cotton saree…"
              />
              <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={addCategory} disabled={!newCat.trim()}>
                <Plus className="w-4 h-4" />
              </button>
            </div>
            {(config.categories || []).length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {(config.categories || []).map((cat, i) => (
                  <span key={i} className="badge badge-muted gap-1 pr-1">
                    {cat}
                    <button type="button" onClick={() => removeCategory(i)} className="text-gray-400 hover:text-red-500 ml-0.5">
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-400 italic">No custom keywords — will use all 33 built-in categories</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
EcomPlatformCard.propTypes = {
  platform: PropTypes.object.isRequired,
  config:   PropTypes.object.isRequired,
  onChange: PropTypes.func.isRequired,
};

// ─── ScraperControl ────────────────────────────────────────────────────────────
function ScraperControl({ scraperRunning, stats, enabledSources, ecomConfig, scraperMode, onStart, onStop, onForceRestart, loading }) {
  const hasAnySources = enabledSources.length > 0 ||
    scraperMode === 'integrated' ||
    Object.values(ecomConfig).some((c) => c.enabled);

  return (
    <div className="card">
      <div className="card-header flex items-center justify-between">
        <h2 className="section-title flex items-center gap-2">
          <Activity className="w-4 h-4 text-blue-600" />
          Scraper Control
        </h2>
        {scraperRunning && (
          <span className="badge badge-primary gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
            Running
          </span>
        )}
      </div>
      <div className="card-body space-y-4">
        {scraperRunning && (
          <div className="space-y-3 p-4 bg-blue-50 rounded-lg">
            <ProgressBar value={stats.progress} label="Overall Progress" />
            <div className="flex flex-wrap gap-4 text-sm text-blue-700">
              {stats.activeSource && (
                <span className="flex items-center gap-1">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  Source: <strong>{stats.activeSource}</strong>
                </span>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          {scraperRunning ? (
            <button className="btn btn-danger" onClick={onStop} disabled={loading}>
              <Square className="w-4 h-4" />
              {loading ? 'Stopping…' : 'Stop Scraper'}
            </button>
          ) : (
            <button className="btn btn-primary" onClick={onStart} disabled={loading || !hasAnySources}>
              <Play className="w-4 h-4" />
              {loading ? 'Starting…' : 'Start Scraper'}
            </button>
          )}

          {!scraperRunning && (
            <button
              className="btn btn-outline text-orange-600 border-orange-200 hover:bg-orange-50"
              onClick={onForceRestart}
              disabled={loading || !hasAnySources}
              title="Clears today's progress and re-runs all sources from scratch."
            >
              <RotateCcw className="w-4 h-4" />
              {loading ? 'Restarting…' : 'Force Restart'}
            </button>
          )}

          {!hasAnySources && !scraperRunning && (
            <p className="text-sm text-orange-600 flex items-center gap-1">
              <AlertCircle className="w-4 h-4" />
              Enable at least one source or e-commerce platform
            </p>
          )}
        </div>

        {!scraperRunning && (
          <p className="text-xs text-gray-400">
            The scraper resumes from where it left off. Use <strong>Force Restart</strong> to re-scrape everything from scratch today.
          </p>
        )}
      </div>
    </div>
  );
}
ScraperControl.propTypes = {
  scraperRunning:  PropTypes.bool.isRequired,
  stats:           PropTypes.object.isRequired,
  enabledSources:  PropTypes.arrayOf(PropTypes.string).isRequired,
  ecomConfig:      PropTypes.object.isRequired,
  scraperMode:     PropTypes.string.isRequired,
  onStart:         PropTypes.func.isRequired,
  onStop:          PropTypes.func.isRequired,
  onForceRestart:  PropTypes.func.isRequired,
  loading:         PropTypes.bool.isRequired,
};

// ─── ScraperStatus ────────────────────────────────────────────────────────────
function ScraperStatus({ stats, isConnected }) {
  const dupeRate = stats.rawScraped > 0
    ? Math.round((stats.duplicatesFiltered / stats.rawScraped) * 100)
    : 0;
  return (
    <div className="card">
      <div className="card-header flex items-center justify-between">
        <h2 className="section-title flex items-center gap-2">
          <Database className="w-4 h-4 text-green-600" />
          Live Stats
        </h2>
        <ConnectionBadge isConnected={isConnected} />
      </div>
      <div className="card-body">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard title="Raw Scraped"    value={stats.rawScraped}         color="blue"   />
          <StatCard title="New Leads"      value={stats.newToday}           color="green"  />
          <StatCard title="Dupes Filtered" value={stats.duplicatesFiltered} color="orange" />
          <StatCard title="Dupe Rate"      value={`${dupeRate}%`}           color="purple"
            sub={dupeRate < 30 ? '✓ Good' : dupeRate < 60 ? '⚠ High' : '✗ Very High'} />
        </div>
        <div className="mt-4 p-4 bg-gray-50 rounded-lg border border-gray-200">
          <p className="text-sm font-semibold text-gray-700 mb-1 flex items-center gap-2">
            <Filter className="w-4 h-4 text-gray-500" />
            Today's Dedup Report
          </p>
          <p className="text-sm text-gray-600">
            Scraped <span className="font-bold text-gray-900">{stats.rawScraped} raw</span>
            {' → '}
            <span className="font-bold text-green-700">{stats.newToday} new</span>
            {' → '}
            <span className="font-bold text-orange-600">{stats.duplicatesFiltered} duplicates filtered</span>
          </p>
        </div>
      </div>
    </div>
  );
}
ScraperStatus.propTypes = {
  stats:       PropTypes.object.isRequired,
  isConnected: PropTypes.bool.isRequired,
};

// ─── Main Page ─────────────────────────────────────────────────────────────────
export default function ScraperPage() {
  const { isConnected } = useRealTimeLeads();
  const { socket }      = useSocket();
  const {
    isRunning: scraperRunning,
    progress,
    enabledSources,
    ecomConfig,
    setEnabledSources,
    updateEcomPlatform,
    setRunning: storeSetRunning,
    setProgress: storeSetProgress,
  } = useScraperStore();

  const stats = {
    rawScraped:         progress.scraped    || 0,
    newToday:           progress.new        || 0,
    duplicatesFiltered: progress.duplicates || 0,
    progress:           progress.percent    || 0,
    activeSource:       progress.source     || '',
  };

  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState(null);
  const [jobHistory, setJobs]   = useState([]);
  const [noCampaignWarn, setNoCampaignWarn] = useState(null);

  // ── Scraper mode / config state ───────────────────────────────────────────────
  const [scraperMode, setScraperMode]               = useState('integrated');
  const [integratedCats, setIntegratedCats]         = useState([]);
  const [integratedPageTarget, setIntegratedPageTarget] = useState('all');
  const [configLoading, setConfigLoading]           = useState(true);
  const [configSaving, setConfigSaving]             = useState(false);

  // Listen for "no active campaign" event from the server after scraping
  useEffect(() => {
    if (!socket) return;
    const handler = (data) => setNoCampaignWarn(data.message || 'No active campaign found — create one on the Outreach page.');
    socket.on('scraper:no-campaign', handler);
    return () => socket.off('scraper:no-campaign', handler);
  }, [socket]);

  // On mount: fetch scraper status from server so the UI reflects reality even
  // when the page loads mid-scrape (socket:started events only go to clients
  // that were connected at job start — late joiners miss them).
  useEffect(() => {
    const t = localStorage.getItem('token');
    fetch('/api/v1/scraper/status', { headers: { Authorization: 'Bearer ' + t } })
      .then(r => r.json())
      .then(res => {
        if (!res.success) return;
        const { queue, todayJob } = res.data;
        if (queue.active > 0) storeSetRunning(true);
        if (todayJob) {
          storeSetProgress({
            scraped:    todayJob.scrapedCount    || 0,
            new:        todayJob.newCount        || 0,
            duplicates: todayJob.duplicateCount  || 0,
            percent: todayJob.targetCount > 0
              ? Math.min(100, Math.round((todayJob.newCount / todayJob.targetCount) * 100))
              : 0,
          });
        }
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Load scraper config on mount ─────────────────────────────────────────────
  useEffect(() => {
    setConfigLoading(true);
    ScraperService.getConfig()
      .then((res) => {
        const cfg = res.data;
        if (cfg.mode) setScraperMode(cfg.mode);
        if (Array.isArray(cfg.integratedCategories)) setIntegratedCats(cfg.integratedCategories);
        if (cfg.integratedPageTarget) setIntegratedPageTarget(cfg.integratedPageTarget);
        if (cfg.platforms) {
          Object.entries(cfg.platforms).forEach(([id, platCfg]) => {
            updateEcomPlatform(id, platCfg);
          });
        }
      })
      .catch(() => {})
      .finally(() => setConfigLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    ScraperService.getJobHistory({ limit: 10 })
      .then((res) => setJobs(res?.data?.jobs || []))
      .catch(() => {});
  }, [scraperRunning]);

  const handleToggleSource = useCallback((id) => {
    setEnabledSources(
      enabledSources.includes(id)
        ? enabledSources.filter((s) => s !== id)
        : [...enabledSources, id]
    );
  }, [enabledSources, setEnabledSources]);

  const handleEcomChange = useCallback((platformId, newConfig) => {
    updateEcomPlatform(platformId, newConfig);
  }, [updateEcomPlatform]);

  const handleSaveConfig = async () => {
    setConfigSaving(true);
    setError(null);
    try {
      await ScraperService.saveConfig({
        mode: scraperMode,
        integratedCategories: integratedCats,
        integratedPageTarget,
        platforms: {
          amazon:   ecomConfig.amazon   || { enabled: true,  categories: [], pageTarget: 'all' },
          flipkart: ecomConfig.flipkart || { enabled: true,  categories: [], pageTarget: 'all' },
          meesho:   ecomConfig.meesho   || { enabled: true,  categories: [], pageTarget: 'all' },
          shopsy:   ecomConfig.shopsy   || { enabled: true,  categories: [], pageTarget: 'all' },
        },
      });
    } catch (err) {
      setError('Failed to save config: ' + (err?.response?.data?.message || err.message));
    } finally {
      setConfigSaving(false);
    }
  };

  const handleResetIntegrated = async () => {
    if (!window.confirm('Reset to built-in default keyword list? This will replace your current list.')) return;
    setConfigSaving(true);
    setError(null);
    try {
      const res = await ScraperService.resetConfig();
      if (res.data?.integratedCategories) setIntegratedCats(res.data.integratedCategories);
    } catch (err) {
      setError('Failed to reset: ' + (err?.response?.data?.message || err.message));
    } finally {
      setConfigSaving(false);
    }
  };

  const buildPayload = (force = false) => {
    if (scraperMode === 'integrated') {
      const cats = integratedCats.length > 0 ? integratedCats : [];
      return {
        sources: enabledSources,
        force,
        ecommerce: {
          amazon:   { enabled: true, categories: cats, pageTarget: integratedPageTarget },
          flipkart: { enabled: true, categories: cats, pageTarget: integratedPageTarget },
          meesho:   { enabled: true, categories: cats, pageTarget: integratedPageTarget },
          shopsy:   { enabled: true, categories: cats, pageTarget: integratedPageTarget },
        },
      };
    }
    const ecomPayload = {};
    for (const [id, cfg] of Object.entries(ecomConfig)) {
      if (cfg.enabled) ecomPayload[id] = cfg;
    }
    return {
      sources:   enabledSources,
      force,
      ecommerce: Object.keys(ecomPayload).length > 0 ? ecomPayload : null,
    };
  };

  const handleStart = async () => {
    const hasDirectory = enabledSources.length > 0;
    const hasEcom = scraperMode === 'integrated' || Object.values(ecomConfig).some((c) => c.enabled);
    if (!hasDirectory && !hasEcom) {
      setError('Select at least one directory source or enable at least one e-commerce platform.');
      return;
    }
    setError(null);
    setLoading(true);
    try { await ScraperService.startScrape(buildPayload(false)); }
    catch (err) { setError(err?.response?.data?.message || 'Failed to start scraper'); }
    finally { setLoading(false); }
  };

  const handleStop = async () => {
    setError(null);
    setLoading(true);
    try { await ScraperService.stopScrape(); }
    catch (err) { setError(err?.response?.data?.message || 'Failed to stop scraper'); }
    finally { setLoading(false); }
  };

  const handleForceRestart = async () => {
    if (!window.confirm("Clear today's progress and re-run all sources from scratch?")) return;
    setError(null);
    setLoading(true);
    try { await ScraperService.startScrape(buildPayload(true)); }
    catch (err) { setError(err?.response?.data?.message || 'Failed to force restart scraper'); }
    finally { setLoading(false); }
  };

  return (
    <div className="page-container space-y-6">
      <div>
        <h1 className="page-title">Scraper Control</h1>
        <p className="page-subtitle">Collect leads from directories and e-commerce platforms</p>
      </div>

      {error && (
        <div className="flex items-center gap-3 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
          <button onClick={() => setError(null)} className="ml-auto text-red-500 hover:text-red-700">✕</button>
        </div>
      )}

      {noCampaignWarn && (
        <div className="flex items-start gap-3 p-4 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
          <div>
            <p className="font-medium">Leads saved — but outreach was skipped</p>
            <p className="mt-0.5 text-amber-700">{noCampaignWarn}</p>
          </div>
          <button onClick={() => setNoCampaignWarn(null)} className="ml-auto text-amber-500 hover:text-amber-700 shrink-0">✕</button>
        </div>
      )}

      {/* Control + Live stats */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <ScraperControl
          scraperRunning={scraperRunning}
          stats={stats}
          enabledSources={enabledSources}
          ecomConfig={ecomConfig}
          scraperMode={scraperMode}
          onStart={handleStart}
          onStop={handleStop}
          onForceRestart={handleForceRestart}
          loading={loading}
        />
        <ScraperStatus stats={stats} isConnected={isConnected} />
      </div>

      {/* Directory Sources */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="section-title">Directory Sources</h2>
            <p className="text-xs text-gray-500 mt-0.5">Business directories — scrapes by city × category. Disable all to run e-commerce only.</p>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-outline btn-sm" onClick={() => setEnabledSources(DIRECTORY_SOURCES.map((s) => s.id))}>
              All On
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => setEnabledSources([])}>
              All Off
            </button>
          </div>
        </div>
        <div className="card-body grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {DIRECTORY_SOURCES.map((source) => (
            <SourceToggle
              key={source.id}
              source={source}
              enabled={enabledSources.includes(source.id)}
              active={scraperRunning && stats.activeSource === source.id}
              onToggle={handleToggleSource}
            />
          ))}
        </div>
      </div>

      {/* E-commerce Sources */}
      <div className="card">
        <div className="card-header flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-orange-500" />
            <div>
              <h2 className="section-title">E-commerce Sources</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Finds sellers on mid &amp; last pages — low-ranking sellers need visibility help (high-quality B2B leads).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {/* Mode toggle */}
            <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm">
              <button type="button"
                className={`px-3 py-1.5 font-medium transition-colors ${scraperMode === 'integrated' ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                onClick={() => setScraperMode('integrated')}>
                Integrated
              </button>
              <button type="button"
                className={`px-3 py-1.5 font-medium transition-colors border-l border-gray-200 ${scraperMode === 'manual' ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                onClick={() => setScraperMode('manual')}>
                Manual
              </button>
            </div>

            <button type="button" className="btn btn-primary btn-sm"
              onClick={handleSaveConfig} disabled={configSaving || configLoading}>
              {configSaving ? 'Saving…' : 'Save Config'}
            </button>

            {scraperMode === 'integrated' && (
              <button type="button"
                className="btn btn-outline btn-sm text-gray-600 flex items-center gap-1.5"
                onClick={handleResetIntegrated} disabled={configSaving}
                title="Reset to built-in default keywords">
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Defaults
              </button>
            )}
          </div>
        </div>

        <div className="card-body">
          {configLoading ? (
            <div className="flex items-center justify-center py-10 text-gray-400">
              <RefreshCw className="w-5 h-5 animate-spin mr-2" />
              Loading config…
            </div>
          ) : scraperMode === 'integrated' ? (
            <IntegratedCategoryEditor
              categories={integratedCats}
              pageTarget={integratedPageTarget}
              onCategoriesChange={(cats) => setIntegratedCats(cats)}
              onPageTargetChange={(pt) => setIntegratedPageTarget(pt)}
            />
          ) : (
            <div className="space-y-3">
              <div className="p-3 bg-orange-50 border border-orange-200 rounded-lg text-xs text-orange-800">
                <strong>Manual mode:</strong> Enable each platform and add your own keywords.
                Leave keywords empty to use all built-in categories.
                Contact info is auto-enriched via Google search.
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {ECOM_PLATFORMS.map((p) => (
                  <EcomPlatformCard
                    key={p.id}
                    platform={p}
                    config={ecomConfig[p.id] || { enabled: false, categories: [], pageTarget: 'last' }}
                    onChange={(newCfg) => handleEcomChange(p.id, newCfg)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Job History */}
      <div className="card">
        <div className="card-header flex items-center gap-2">
          <Clock className="w-4 h-4 text-gray-500" />
          <h2 className="section-title">Job History (last 10 runs)</h2>
        </div>
        <div className="card-body p-0">
          <JobHistoryTable jobs={jobHistory} />
        </div>
      </div>
    </div>
  );
}
