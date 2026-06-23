import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, Download, AlertCircle, CheckCircle } from 'lucide-react';
import LeadFilters from '../components/leads/LeadFilters';
import LeadTable from '../components/leads/LeadTable';
import LeadDetailModal from '../components/leads/LeadDetailModal';

const token = () => localStorage.getItem('token');

async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      Authorization: 'Bearer ' + token(),
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    throw new Error(d.message || 'Request failed');
  }
  return res.json();
}

function buildQuery(filters) {
  const p = new URLSearchParams();
  if (filters.status)   p.set('status',   filters.status);
  if (filters.category) p.set('category', filters.category);
  if (filters.source)   p.set('source',   filters.source);
  if (filters.city)     p.set('city',     filters.city);
  if (filters.dateFrom) p.set('dateFrom', filters.dateFrom);
  if (filters.dateTo)   p.set('dateTo',   filters.dateTo);
  return p.toString() ? '?' + p.toString() : '';
}

function LeadsPage() {
  const [leads,        setLeads]        = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [filters,      setFilters]      = useState({});
  const [selectedLead, setSelectedLead] = useState(null);
  const [modalOpen,    setModalOpen]    = useState(false);
  const [error,        setError]        = useState('');
  const [toast,        setToast]        = useState(null);

  const loadLeads = useCallback(async (f = filters) => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch('/api/v1/leads' + buildQuery(f));
      setLeads(data.data?.leads || data.leads || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadLeads({}); }, []);

  function handleFilter(f) { setFilters(f); loadLeads(f); }

  function notify(msg, type = 'success') {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  }

  async function handleStatusChange(id, newStatus) {
    try {
      await apiFetch(`/api/v1/leads/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status: newStatus }) });
      setLeads((p) => p.map((l) => (l._id || l.id) === id ? { ...l, status: newStatus } : l));
      notify('Status updated');
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleDelete(id) {
    if (!window.confirm('Delete this lead? This cannot be undone.')) return;
    try {
      await apiFetch(`/api/v1/leads/${id}`, { method: 'DELETE' });
      setLeads((p) => p.filter((l) => (l._id || l.id) !== id));
      notify('Lead deleted');
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleBulkDelete(ids) {
    try {
      await apiFetch('/api/v1/leads/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
      setLeads((p) => p.filter((l) => !ids.includes(l._id || l.id)));
      notify(`${ids.length} leads deleted`);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleExportCSV(dateOverride) {
    // Plain <a href> navigation won't carry the Authorization: Bearer header
    // this app relies on (no auth cookie) — the request would 401 and the
    // browser would just render the JSON error instead of downloading a CSV.
    // Fetch the file as a blob (with the header attached) and trigger the
    // download from that instead.
    const f = dateOverride ? { ...filters, ...dateOverride } : filters;
    const url = `/api/v1/leads/export/csv${buildQuery(f)}`;
    try {
      const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token() } });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.message || 'Export failed');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = dateOverride
        ? `leads-${dateOverride.dateFrom}.csv`
        : `leads-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      notify(err.message || 'Export failed', 'error');
    }
  }

  function handleExportToday() {
    const today = new Date().toISOString().slice(0, 10);
    handleExportCSV({ dateFrom: today, dateTo: today });
  }

  return (
    <div className="page-wrap">
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="page-title">All Leads</h1>
          <p className="page-subtitle">
            {leads.length.toLocaleString('en-IN')} lead{leads.length !== 1 ? 's' : ''} total
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={handleExportToday} className="btn-outline btn-sm">
            <Download size={13} /> Download Today
          </button>
          <button onClick={() => handleExportCSV()} className="btn-outline btn-sm">
            <Download size={13} /> Export CSV{Object.keys(filters).length > 0 ? ' (filtered)' : ' (all)'}
          </button>
          <button onClick={() => loadLeads(filters)} disabled={loading} className="btn-outline btn-sm">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div className={[
          'flex items-center gap-2.5 rounded-lg px-4 py-3 mb-4 text-[0.8125rem]',
          toast.type === 'error'
            ? 'bg-red-50 border border-red-200 text-red-700'
            : 'bg-emerald-50 border border-emerald-200 text-emerald-700',
        ].join(' ')}>
          {toast.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle size={15} />}
          {toast.msg}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2.5 bg-red-50 border border-red-200 rounded-lg px-4 py-3 mb-4 text-[0.8125rem] text-red-700">
          <AlertCircle size={15} /> {error}
        </div>
      )}

      {/* Filters */}
      <div className="mb-4">
        <LeadFilters onFilter={handleFilter} />
      </div>

      {/* Table */}
      <LeadTable
        leads={leads}
        loading={loading}
        filters={filters}
        onStatusChange={handleStatusChange}
        onDelete={handleDelete}
        onBulkDelete={handleBulkDelete}
        onViewDetail={(lead) => { setSelectedLead(lead); setModalOpen(true); }}
      />

      <LeadDetailModal
        lead={selectedLead}
        open={modalOpen}
        onClose={() => { setModalOpen(false); setSelectedLead(null); }}
        onStatusChange={async (id, status) => {
          await handleStatusChange(id, status);
          setSelectedLead((p) => p ? { ...p, status } : p);
        }}
      />
    </div>
  );
}

export default LeadsPage;
