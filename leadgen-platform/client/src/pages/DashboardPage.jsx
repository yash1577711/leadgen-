import React, { useEffect, useState, useCallback } from 'react';
import { getSocket } from '../lib/socket.js';
import {
  Users, Star, Send, MessageSquare, Database,
  RefreshCw, Activity,
} from 'lucide-react';
import StatsCard from '../components/dashboard/StatsCard';
import LeadChart from '../components/dashboard/LeadChart';
import OutreachProgress from '../components/dashboard/OutreachProgress';
import RecentLeads from '../components/dashboard/RecentLeads';

const token = () => localStorage.getItem('token');

async function apiFetch(path) {
  const res = await fetch(path, {
    headers: { Authorization: 'Bearer ' + token() },
  });
  if (!res.ok) throw new Error('API error ' + res.status);
  return res.json();
}

function ScraperBar({ scraped, target, message, duplicates }) {
  const pct = target > 0 ? Math.min(100, Math.round((scraped / target) * 100)) : 0;
  return (
    <div className="card border-blue-200/60 mb-5">
      <div className="px-5 py-4">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
            </span>
            <span className="text-[0.8125rem] font-semibold text-gray-800">
              Scraper running — {message || 'collecting leads…'}
            </span>
          </div>
          <div className="flex items-center gap-4 text-[0.8rem]">
            {duplicates > 0 && (
              <span className="text-gray-400">{duplicates.toLocaleString('en-IN')} dupes filtered</span>
            )}
            <span className="font-semibold text-blue-600 tabular-nums">
              {scraped.toLocaleString('en-IN')} / {target.toLocaleString('en-IN')}
              <span className="text-gray-400 font-normal ml-1">({pct}%)</span>
            </span>
          </div>
        </div>
        <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-blue-500 to-indigo-500 rounded-full transition-all duration-500"
            style={{ width: pct + '%' }}
          />
        </div>
      </div>
    </div>
  );
}

function DashboardPage() {
  const [stats, setStats] = useState({ totalLeads: 0, newToday: 0, goodLeads: 0, outreached: 0, responded: 0, trends: {} });
  const [chartData, setChartData] = useState([]);
  const [recentLeads, setRecentLeads] = useState([]);
  const [funnelData, setFunnelData] = useState({});
  const [scraper, setScraper] = useState({ running: false, scraped: 0, target: 0, message: '', duplicates: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const [statsData, chartRes, recentRes, funnelRes] = await Promise.all([
        apiFetch('/api/v1/dashboard/stats'),
        apiFetch('/api/v1/dashboard/chart?days=30'),
        apiFetch('/api/v1/leads?limit=8&sort=-createdAt'),
        apiFetch('/api/v1/dashboard/funnel'),
      ]);
      setStats(statsData);
      setChartData(chartRes.data || []);
      setRecentLeads(recentRes.data?.leads || recentRes.leads || []);
      setFunnelData(funnelRes);
      setError('');
    } catch {
      setError('Could not load dashboard data. Check server connection.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { loadDashboard(); }, [loadDashboard]);

  // Poll just the stats endpoint every 30 s so newToday / totalLeads stay live
  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const data = await apiFetch('/api/v1/dashboard/stats');
        setStats((prev) => ({ ...prev, ...data }));
      } catch { /* silent — full page shows error state already */ }
    }, 30_000);
    return () => clearInterval(interval);
  }, []);

  // Sync scraper running state on mount (socket events only go to live clients)
  useEffect(() => {
    const t = localStorage.getItem('token');
    fetch('/api/v1/scraper/status', { headers: { Authorization: 'Bearer ' + t } })
      .then(r => r.json())
      .then(res => {
        if (!res.success) return;
        const { queue, todayJob } = res.data;
        if (queue.active > 0) {
          setScraper(p => ({ ...p, running: true }));
        }
        if (todayJob) {
          setScraper(p => ({
            ...p,
            scraped: todayJob.newCount || 0,
            target:  todayJob.targetCount || 500,
            message: `${todayJob.scrapedCount || 0} raw scraped`,
          }));
        }
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Use the shared singleton initialized in ProtectedRoute
    const socket = getSocket();
    if (!socket) return;

    const onProgress = (d) => setScraper((p) => ({ ...p, ...d, running: true }));
    const onStarted  = () => setScraper((p) => ({ ...p, running: true }));
    const onStopped  = () => { setScraper((p) => ({ ...p, running: false })); loadDashboard(); };
    const onNewLead  = () => setStats((p) => ({ ...p, totalLeads: p.totalLeads + 1, newToday: p.newToday + 1 }));

    socket.on('scraper:progress', onProgress);
    socket.on('scraper:started',  onStarted);
    socket.on('scraper:stopped',  onStopped);
    socket.on('lead:new',         onNewLead);

    return () => {
      socket.off('scraper:progress', onProgress);
      socket.off('scraper:started',  onStarted);
      socket.off('scraper:stopped',  onStopped);
      socket.off('lead:new',         onNewLead);
    };
  }, [loadDashboard]);

  function handleRefresh() {
    setRefreshing(true);
    loadDashboard();
  }

  const STAT_CARDS = [
    { title: 'Total Leads',   value: stats.totalLeads,  Icon: Database,      color: 'blue',   trend: stats.trends?.totalLeads },
    { title: 'New Today',     value: stats.newToday,    Icon: Activity,      color: 'green',  trend: stats.trends?.newToday },
    { title: 'Good Leads',    value: stats.goodLeads,   Icon: Star,          color: 'purple', trend: stats.trends?.goodLeads },
    { title: 'Outreached',    value: stats.outreached,  Icon: Send,          color: 'orange', trend: stats.trends?.outreached },
    { title: 'Responded',     value: stats.responded,   Icon: MessageSquare, color: 'indigo', trend: stats.trends?.responded },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="flex flex-col items-center gap-3">
          <svg className="animate-spin h-6 w-6 text-blue-600" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
            <path d="M4 12a8 8 0 018-8" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="opacity-75" />
          </svg>
          <p className="text-[0.8125rem] text-gray-400">Loading dashboard…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-wrap">
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">Real-time lead generation overview</p>
        </div>
        <button
          onClick={handleRefresh}
          disabled={refreshing}
          className="btn-outline btn-sm"
        >
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2.5 bg-red-50 border border-red-200 rounded-lg px-4 py-3 mb-5 text-[0.8125rem] text-red-700">
          <span className="font-medium">Error:</span> {error}
          <button onClick={loadDashboard} className="ml-auto text-red-600 font-medium hover:underline">Retry</button>
        </div>
      )}

      {scraper.running && (
        <ScraperBar
          scraped={scraper.scraped}
          target={scraper.target}
          message={scraper.message}
          duplicates={scraper.totalDuplicates || 0}
        />
      )}

      {/* Stats row */}
      <div className="flex gap-3 flex-wrap mb-5">
        {STAT_CARDS.map((c) => <StatsCard key={c.title} {...c} />)}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 mb-4">
        <div className="xl:col-span-2">
          <LeadChart data={chartData} />
        </div>
        <OutreachProgress
          scraped={funnelData.scraped ?? stats.totalLeads}
          outreached={funnelData.outreached ?? stats.outreached}
          responded={funnelData.responded ?? stats.responded}
          goodLeads={funnelData.goodLeads ?? stats.goodLeads}
        />
      </div>

      {/* Recent leads */}
      <RecentLeads leads={recentLeads} />
    </div>
  );
}

export default DashboardPage;
