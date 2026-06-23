import { useState, useEffect, useCallback } from 'react';
import {
  Smartphone, Wifi, WifiOff, RefreshCw, LogOut,
  MessageSquare, CheckCircle, XCircle, Clock, Send,
  User, Phone, ThumbsUp, ThumbsDown, Plus, Trash2,
  Settings, Inbox, Shield, Loader2, Save,
} from 'lucide-react';
import { getSocket } from '../lib/socket.js';
import api from '../services/api.js';

// ─── Status helpers ───────────────────────────────────────────────────────────
const QR_STATUS_META = {
  disconnected:  { label: 'Disconnected',    color: 'text-gray-500',    bg: 'bg-gray-100',   dot: 'bg-gray-400' },
  initializing:  { label: 'Starting…',       color: 'text-blue-600',    bg: 'bg-blue-50',    dot: 'bg-blue-400' },
  qr_ready:      { label: 'Scan QR',         color: 'text-amber-700',   bg: 'bg-amber-50',   dot: 'bg-amber-400' },
  authenticated: { label: 'Authenticating…', color: 'text-blue-600',    bg: 'bg-blue-50',    dot: 'bg-blue-400' },
  ready:         { label: 'Connected',       color: 'text-emerald-700', bg: 'bg-emerald-50', dot: 'bg-emerald-500' },
  failed:        { label: 'Failed',          color: 'text-red-600',     bg: 'bg-red-50',     dot: 'bg-red-400' },
};

const REPLY_META = {
  good_lead:      { label: 'Good Lead',      color: 'text-emerald-700', bg: 'bg-emerald-50', Icon: ThumbsUp },
  not_interested: { label: 'Not Interested', color: 'text-red-700',     bg: 'bg-red-50',     Icon: ThumbsDown },
  processing:     { label: 'Replied',        color: 'text-blue-700',    bg: 'bg-blue-50',    Icon: MessageSquare },
  contacted:      { label: 'Replied',        color: 'text-blue-700',    bg: 'bg-blue-50',    Icon: MessageSquare },
};

const MODE_META = {
  qr:      { label: 'Manual QR',  desc: 'Your own WhatsApp via QR scan', Icon: Smartphone, color: 'text-blue-600',    activeBg: 'bg-blue-600',    border: 'border-blue-500' },
  wati:    { label: 'WATI',       desc: 'Official WhatsApp Business API', Icon: Shield,     color: 'text-purple-600',  activeBg: 'bg-purple-600',  border: 'border-purple-500' },
  aisensy: { label: 'AiSensy',    desc: 'AiSensy Campaign API',           Icon: Send,       color: 'text-green-600',   activeBg: 'bg-green-600',   border: 'border-green-500' },
  off:     { label: 'Disabled',   desc: 'No WhatsApp outreach',           Icon: XCircle,    color: 'text-gray-500',    activeBg: 'bg-gray-500',    border: 'border-gray-400' },
};

// ─── Sub-components ───────────────────────────────────────────────────────────

function StatusPill({ status }) {
  const m = QR_STATUS_META[status] || QR_STATUS_META.disconnected;
  const pulse = ['initializing', 'authenticated'].includes(status);
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${m.bg} ${m.color}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${m.dot} ${pulse ? 'animate-pulse' : ''}`} />
      {m.label}
    </span>
  );
}

function AddInstanceModal({ onClose, onCreated }) {
  const [name, setName]     = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr]       = useState('');

  const handleAdd = async () => {
    if (!name.trim()) { setErr('Name is required'); return; }
    setSaving(true);
    try {
      const res = await api.post('/whatsapp/instances', { name: name.trim() });
      if (res.data.success) { onCreated(res.data.data); onClose(); }
      else setErr(res.data.message || 'Failed');
    } catch (e) {
      setErr(e.response?.data?.message || 'Network error');
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-900">Add WhatsApp Account</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-lg leading-none">✕</button>
        </div>
        <div>
          <label className="label">Display Name</label>
          <input
            className="input"
            placeholder="e.g. Sales 1, Marketing Team…"
            value={name}
            onChange={(e) => { setName(e.target.value); setErr(''); }}
            onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
            autoFocus
          />
          {err && <p className="text-xs text-red-500 mt-1">{err}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleAdd} disabled={saving}>
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            {saving ? 'Adding…' : 'Add Account'}
          </button>
        </div>
      </div>
    </div>
  );
}

function InstanceCard({ instance, liveState, onConnect, onDisconnect, onDelete }) {
  const status   = liveState?.status || instance.status || 'disconnected';
  const qr       = liveState?.qr    || instance.qr    || null;
  const phone    = liveState?.phone || instance.phone || null;
  const isActive = ['initializing', 'qr_ready', 'authenticated', 'ready'].includes(status);
  const [loading, setLoading] = useState(false);

  return (
    <div className={`card border-2 transition-colors ${
      status === 'ready' ? 'border-emerald-200' : status === 'qr_ready' ? 'border-amber-200' : 'border-transparent'
    }`}>
      <div className="card-body space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${status === 'ready' ? 'bg-emerald-100' : 'bg-gray-100'}`}>
              <Smartphone size={16} className={status === 'ready' ? 'text-emerald-600' : 'text-gray-500'} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900 truncate">{instance.name}</p>
              {phone && <p className="text-xs text-gray-500 flex items-center gap-1"><Phone size={10} /> +{phone}</p>}
            </div>
          </div>
          <StatusPill status={status} />
        </div>

        {status === 'qr_ready' && qr && (
          <div className="flex flex-col items-center gap-2 py-2">
            <p className="text-xs text-amber-700 font-medium text-center">WhatsApp → Linked Devices → Link a Device</p>
            <div className="border-2 border-amber-300 rounded-xl p-1.5 shadow-md">
              <img src={qr} alt="QR" className="w-40 h-40 rounded-lg" />
            </div>
            <p className="text-xs text-gray-400 flex items-center gap-1"><RefreshCw size={10} className="animate-spin" /> Waiting for scan…</p>
          </div>
        )}

        {(status === 'initializing' || status === 'authenticated') && (
          <div className="flex items-center justify-center gap-2 py-3 text-blue-600 text-sm">
            <Loader2 size={16} className="animate-spin" />
            {status === 'initializing' ? 'Starting browser…' : 'Loading WhatsApp…'}
          </div>
        )}

        {status === 'ready' && (
          <div className="flex items-center gap-2 p-2 bg-emerald-50 rounded-lg">
            <CheckCircle size={14} className="text-emerald-600 shrink-0" />
            <span className="text-xs text-emerald-800 font-medium">Active · {instance.leadsCount || 0} sent</span>
            <span className="ml-auto flex items-center gap-1 text-emerald-600">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span className="text-xs">Live</span>
            </span>
          </div>
        )}

        <div className="flex gap-2 pt-1">
          {!isActive ? (
            <button className="btn btn-primary flex-1 text-xs py-1.5" onClick={async () => { setLoading(true); await onConnect(instance.instanceId); setLoading(false); }} disabled={loading}>
              {loading ? <Loader2 size={12} className="animate-spin" /> : <Wifi size={12} />}
              {loading ? 'Starting…' : 'Connect'}
            </button>
          ) : (
            <button className="btn btn-outline flex-1 text-xs py-1.5 text-red-600 border-red-200 hover:bg-red-50" onClick={async () => { setLoading(true); await onDisconnect(instance.instanceId); setLoading(false); }} disabled={loading}>
              {loading ? <Loader2 size={12} className="animate-spin" /> : <LogOut size={12} />}
              {loading ? 'Stopping…' : 'Disconnect'}
            </button>
          )}
          <button className="btn btn-ghost p-1.5 text-red-400 hover:bg-red-50" onClick={() => onDelete(instance.instanceId)} title="Remove">
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

function ReplyRow({ reply }) {
  const m = REPLY_META[reply.leadStatus] || REPLY_META.processing;
  const { Icon } = m;
  const time = reply.timestamp ? new Date(reply.timestamp * 1000).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <div className="flex items-start gap-3 px-4 py-3 hover:bg-gray-50 transition-colors">
      <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center shrink-0 mt-0.5">
        <User size={13} className="text-gray-500" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5 flex-wrap">
          <span className="text-sm font-medium text-gray-800 truncate">{reply.businessName || reply.from}</span>
          <span className="text-xs text-gray-400 flex items-center gap-0.5"><Phone size={9} /> {reply.from}</span>
          {time && <span className="text-xs text-gray-400 ml-auto">{time}</span>}
        </div>
        <p className="text-sm text-gray-600 leading-snug">{reply.body}</p>
        <span className={`inline-flex items-center gap-1 mt-1 text-xs font-medium px-2 py-0.5 rounded-full ${m.bg} ${m.color}`}>
          <Icon size={10} /> {m.label}
        </span>
      </div>
    </div>
  );
}

// ── Mode selector panel ───────────────────────────────────────────────────────
function ModeSelectorPanel({ modeData, onModeChange }) {
  const [activeMode, setActiveMode] = useState(modeData?.activeMode || 'qr');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg]       = useState('');

  // WATI form state
  const [watiEndpoint, setWatiEndpoint]     = useState(modeData?.wati?.dbEndpoint || '');
  const [watiToken, setWatiToken]           = useState('');
  const [watiTemplate, setWatiTemplate]     = useState(modeData?.wati?.dbTemplate || '');
  const [watiTesting, setWatiTesting]       = useState(false);
  const [watiTestResult, setWatiTestResult] = useState(null);
  const [watiSaving, setWatiSaving]         = useState(false);
  const [watiTemplates, setWatiTemplates]   = useState(null);   // null = not loaded
  const [watiTplLoading, setWatiTplLoading] = useState(false);
  const [watiTplError, setWatiTplError]     = useState('');

  // AiSensy form state
  const [aisensyKey, setAisensyKey]           = useState('');
  const [aisensyCampaign, setAisensyCampaign] = useState(modeData?.aisensy?.dbCampaign || '');
  const [aisensyUser, setAisensyUser]         = useState(modeData?.aisensy?.dbUserName || '');
  const [aisensyTesting, setAisensyTesting]   = useState(false);
  const [aisensyTestResult, setAisensyTestResult] = useState(null);
  const [aisensySaving, setAisensySaving]     = useState(false);
  const [aisensyCampaigns, setAisensyCampaigns]   = useState(null);  // null = not loaded
  const [aisensyCmpLoading, setAisensyCmpLoading] = useState(false);
  const [aisensyCmpError, setAisensyCmpError]     = useState('');

  const handleSaveMode = async () => {
    setSaving(true); setMsg('');
    try {
      await api.put('/whatsapp/mode', { mode: activeMode });
      setMsg(`Mode set to "${MODE_META[activeMode]?.label}". All new queue messages now go to this provider.`);
      onModeChange(activeMode);
    } catch (e) {
      setMsg(e.response?.data?.message || 'Failed to save mode');
    } finally { setSaving(false); }
  };

  const handleLoadTemplates = async () => {
    setWatiTplLoading(true); setWatiTplError(''); setWatiTemplates(null);
    try {
      const res = await api.get('/whatsapp/wati/templates');
      if (res.data.success) setWatiTemplates(res.data.data || []);
      else setWatiTplError(res.data.message || 'Failed to load templates');
    } catch (e) {
      setWatiTplError(e.response?.data?.message || 'Could not connect — save your endpoint + token first, then retry');
    } finally { setWatiTplLoading(false); }
  };

  const handleSaveWati = async () => {
    setWatiSaving(true);
    try {
      await api.put('/whatsapp/wati/config', {
        apiEndpoint: watiEndpoint,
        accessToken: watiToken || undefined,
        templateName: watiTemplate,
      });
      setMsg('WATI credentials saved.');
    } catch { setMsg('Failed to save WATI config.'); }
    finally { setWatiSaving(false); }
  };

  const handleTestWati = async () => {
    setWatiTesting(true); setWatiTestResult(null);
    try {
      const res = await api.post('/whatsapp/wati/test');
      setWatiTestResult(res.data.data);
    } catch (e) {
      setWatiTestResult({ ok: false, error: e.response?.data?.message || 'Request failed' });
    } finally { setWatiTesting(false); }
  };

  const handleLoadCampaigns = async () => {
    setAisensyCmpLoading(true); setAisensyCmpError(''); setAisensyCampaigns(null);
    try {
      const res = await api.get('/whatsapp/aisensy/campaigns');
      if (res.data.success) setAisensyCampaigns(res.data.data || []);
      else setAisensyCmpError(res.data.message || 'Failed to load campaigns');
    } catch (e) {
      setAisensyCmpError(e.response?.data?.message || 'Could not connect — save your API key first, then retry');
    } finally { setAisensyCmpLoading(false); }
  };

  const handleSaveAiSensy = async () => {
    setAisensySaving(true);
    try {
      await api.put('/whatsapp/aisensy/config', {
        apiKey: aisensyKey || undefined,
        campaignName: aisensyCampaign,
        userName: aisensyUser,
      });
      setMsg('AiSensy credentials saved.');
    } catch { setMsg('Failed to save AiSensy config.'); }
    finally { setAisensySaving(false); }
  };

  const handleTestAiSensy = async () => {
    setAisensyTesting(true); setAisensyTestResult(null);
    try {
      const res = await api.post('/whatsapp/aisensy/test');
      setAisensyTestResult(res.data.data);
    } catch (e) {
      setAisensyTestResult({ ok: false, error: e.response?.data?.message || 'Request failed' });
    } finally { setAisensyTesting(false); }
  };

  return (
    <div className="space-y-6">
      {/* Mode picker */}
      <div className="card">
        <div className="card-header">
          <h2 className="section-title">Select Outreach Mode</h2>
          <p className="text-xs text-gray-500 mt-0.5">Only ONE mode can be active at a time. Queue messages always go to the active provider.</p>
        </div>
        <div className="card-body">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Object.entries(MODE_META).map(([key, m]) => {
              const isSelected = activeMode === key;
              const isActive   = modeData?.activeMode === key;
              return (
                <button
                  key={key}
                  onClick={() => setActiveMode(key)}
                  className={`relative rounded-xl border-2 p-4 text-left transition-all ${
                    isSelected
                      ? `${m.border} bg-gray-50 shadow-sm`
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  {isActive && (
                    <span className="absolute top-2 right-2 text-xs font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700">Active</span>
                  )}
                  <m.Icon size={20} className={`mb-2 ${isSelected ? m.color : 'text-gray-400'}`} />
                  <p className={`text-sm font-semibold ${isSelected ? 'text-gray-900' : 'text-gray-600'}`}>{m.label}</p>
                  <p className="text-xs text-gray-400 mt-0.5 leading-tight">{m.desc}</p>
                </button>
              );
            })}
          </div>

          {msg && (
            <div className={`mt-4 p-3 rounded-lg text-sm ${msg.includes('Failed') ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
              {msg}
            </div>
          )}

          <div className="mt-4 flex justify-end">
            <button className="btn btn-primary" onClick={handleSaveMode} disabled={saving || activeMode === modeData?.activeMode}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              {saving ? 'Saving…' : activeMode === modeData?.activeMode ? 'Already Active' : `Activate ${MODE_META[activeMode]?.label}`}
            </button>
          </div>
        </div>
      </div>

      {/* WATI config */}
      <div className={`card transition-opacity ${activeMode !== 'wati' ? 'opacity-50 pointer-events-none' : ''}`}>
        <div className="card-header flex items-center gap-2">
          <Shield size={16} className="text-purple-600" />
          <h2 className="section-title">WATI Configuration</h2>
          {modeData?.wati?.configured
            ? <span className="ml-auto text-xs font-semibold text-emerald-600 flex items-center gap-1"><CheckCircle size={12} /> Configured</span>
            : <span className="ml-auto text-xs font-semibold text-amber-600 flex items-center gap-1"><XCircle size={12} /> Not configured</span>}
        </div>
        <div className="card-body space-y-3">
          <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl text-xs text-purple-800 space-y-1">
            <p className="font-semibold">How to get WATI credentials:</p>
            <p>1. Go to <strong>app.wati.io</strong> → API Docs → copy your endpoint + access token</p>
            <p>2. Create a WhatsApp template (Broadcast → Templates) — must be Meta-approved</p>
            <p>3. Paste below and click Save, then Test Connection</p>
          </div>
          <div>
            <label className="label">API Endpoint</label>
            <input className="input text-sm" placeholder="https://live-mt-server.wati.io/YOUR_TENANT_ID" value={watiEndpoint} onChange={(e) => setWatiEndpoint(e.target.value)} />
          </div>
          <div>
            <label className="label">Access Token {modeData?.wati?.hasToken && <span className="text-emerald-600 ml-1">(already saved — leave blank to keep)</span>}</label>
            <input className="input text-sm font-mono" type="password" placeholder={modeData?.wati?.hasToken ? '••••••••••••••• (saved)' : 'Paste token here'} value={watiToken} onChange={(e) => setWatiToken(e.target.value)} />
          </div>
          {/* Live template picker */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="label mb-0">WhatsApp Template</label>
              <button
                className="btn btn-ghost text-xs text-purple-700 py-0.5 px-2 border border-purple-200 hover:bg-purple-50"
                onClick={handleLoadTemplates}
                disabled={watiTplLoading}
              >
                {watiTplLoading ? <Loader2 size={11} className="animate-spin mr-1" /> : <RefreshCw size={11} className="mr-1" />}
                {watiTplLoading ? 'Loading…' : watiTemplates ? 'Refresh' : 'Load from WATI'}
              </button>
            </div>

            {/* Selected template display */}
            {watiTemplate && (
              <div className="flex items-center gap-2 p-2.5 bg-purple-50 border border-purple-200 rounded-lg mb-2">
                <CheckCircle size={13} className="text-purple-600 shrink-0" />
                <span className="text-sm font-mono font-semibold text-purple-900">{watiTemplate}</span>
                <button className="ml-auto text-xs text-gray-400 hover:text-red-500" onClick={() => setWatiTemplate('')}>clear</button>
              </div>
            )}

            {/* Template error */}
            {watiTplError && (
              <p className="text-xs text-red-600 mb-2">{watiTplError}</p>
            )}

            {/* Template list */}
            {watiTemplates !== null && (
              watiTemplates.length === 0 ? (
                <p className="text-xs text-gray-500 text-center py-3">No templates found in your WATI account</p>
              ) : (
                <div className="border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-100 max-h-64 overflow-y-auto">
                  {watiTemplates.map((tpl) => {
                    const statusMeta =
                      tpl.status === 'APPROVED' ? { label: 'Approved', cls: 'bg-emerald-100 text-emerald-700' } :
                      tpl.status === 'PENDING'  ? { label: 'Pending',  cls: 'bg-amber-100 text-amber-700' } :
                      tpl.status === 'REJECTED' ? { label: 'Rejected', cls: 'bg-red-100 text-red-700' } :
                                                  { label: tpl.status || '?', cls: 'bg-gray-100 text-gray-600' };
                    const isSelected = watiTemplate === tpl.name;
                    return (
                      <button
                        key={tpl.name}
                        onClick={() => tpl.status !== 'REJECTED' && setWatiTemplate(tpl.name)}
                        disabled={tpl.status === 'REJECTED'}
                        className={`w-full text-left px-4 py-3 transition-colors flex items-start gap-3 ${
                          isSelected ? 'bg-purple-50' : tpl.status === 'REJECTED' ? 'opacity-50 cursor-not-allowed bg-gray-50' : 'hover:bg-gray-50'
                        }`}
                      >
                        <div className={`w-4 h-4 rounded-full border-2 mt-0.5 shrink-0 flex items-center justify-center ${
                          isSelected ? 'border-purple-600 bg-purple-600' : 'border-gray-300'
                        }`}>
                          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white block" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-mono font-semibold text-gray-900">{tpl.name}</span>
                            <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${statusMeta.cls}`}>{statusMeta.label}</span>
                            {tpl.category && <span className="text-xs text-gray-400">{tpl.category}</span>}
                          </div>
                          {tpl.body && (
                            <p className="text-xs text-gray-500 mt-0.5 truncate">{tpl.body}</p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            )}

            {/* Fallback manual input if templates not loaded */}
            {watiTemplates === null && (
              <input
                className="input text-sm font-mono"
                placeholder="Type template name, or click 'Load from WATI' to browse"
                value={watiTemplate}
                onChange={(e) => setWatiTemplate(e.target.value)}
              />
            )}
          </div>
          {watiTestResult && (
            <div className={`p-3 rounded-lg text-xs ${watiTestResult.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
              {watiTestResult.ok ? '✓ Connection successful!' : `✗ ${watiTestResult.error}${watiTestResult.hint ? ' — ' + watiTestResult.hint : ''}`}
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <button className="btn btn-outline text-sm" onClick={handleTestWati} disabled={watiTesting}>
              {watiTesting ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
              {watiTesting ? 'Testing…' : 'Test Connection'}
            </button>
            <button className="btn btn-primary text-sm" onClick={handleSaveWati} disabled={watiSaving}>
              {watiSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              {watiSaving ? 'Saving…' : 'Save Config'}
            </button>
          </div>
        </div>
      </div>

      {/* AiSensy config */}
      <div className={`card transition-opacity ${activeMode !== 'aisensy' ? 'opacity-50 pointer-events-none' : ''}`}>
        <div className="card-header flex items-center gap-2">
          <Send size={16} className="text-green-600" />
          <h2 className="section-title">AiSensy Configuration</h2>
          {modeData?.aisensy?.configured
            ? <span className="ml-auto text-xs font-semibold text-emerald-600 flex items-center gap-1"><CheckCircle size={12} /> Configured</span>
            : <span className="ml-auto text-xs font-semibold text-amber-600 flex items-center gap-1"><XCircle size={12} /> Not configured</span>}
        </div>
        <div className="card-body space-y-3">
          <div className="p-3 bg-green-50 border border-green-200 rounded-xl text-xs text-green-800 space-y-1">
            <p className="font-semibold">How to get AiSensy credentials:</p>
            <p>1. Go to <strong>app.aisensy.com</strong> → Settings → Developer API → copy your API Key</p>
            <p>2. Create a campaign (Campaign type: API) with a Meta-approved template containing {'{{1}}'}</p>
            <p>3. Paste the API Key and campaign name below, then Save and Test</p>
          </div>
          <div>
            <label className="label">API Key {modeData?.aisensy?.hasApiKey && <span className="text-emerald-600 ml-1">(already saved — leave blank to keep)</span>}</label>
            <input className="input text-sm font-mono" type="password" placeholder={modeData?.aisensy?.hasApiKey ? '••••••••••••••• (saved)' : 'Paste API key here'} value={aisensyKey} onChange={(e) => setAisensyKey(e.target.value)} />
          </div>
          {/* Live campaign picker */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="label mb-0">Campaign Name</label>
              <button
                className="btn btn-ghost text-xs text-green-700 py-0.5 px-2 border border-green-200 hover:bg-green-50"
                onClick={handleLoadCampaigns}
                disabled={aisensyCmpLoading}
              >
                {aisensyCmpLoading ? <Loader2 size={11} className="animate-spin mr-1" /> : <RefreshCw size={11} className="mr-1" />}
                {aisensyCmpLoading ? 'Loading…' : aisensyCampaigns ? 'Refresh' : 'Load from AiSensy'}
              </button>
            </div>

            {/* Selected campaign display */}
            {aisensyCampaign && (
              <div className="flex items-center gap-2 p-2.5 bg-green-50 border border-green-200 rounded-lg mb-2">
                <CheckCircle size={13} className="text-green-600 shrink-0" />
                <span className="text-sm font-semibold text-green-900">{aisensyCampaign}</span>
                <button className="ml-auto text-xs text-gray-400 hover:text-red-500" onClick={() => setAisensyCampaign('')}>clear</button>
              </div>
            )}

            {/* Campaign error */}
            {aisensyCmpError && (
              <p className="text-xs text-red-600 mb-2">{aisensyCmpError}</p>
            )}

            {/* Campaign list */}
            {aisensyCampaigns !== null && (
              aisensyCampaigns.length === 0 ? (
                <p className="text-xs text-gray-500 text-center py-3">No campaigns found — create an API-type campaign at app.aisensy.com</p>
              ) : (
                <div className="border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-100 max-h-64 overflow-y-auto">
                  {aisensyCampaigns.map((c) => {
                    const isSelected = aisensyCampaign === c.name;
                    const statusMeta =
                      c.status === 'ACTIVE'   ? { label: 'Active',   cls: 'bg-emerald-100 text-emerald-700' } :
                      c.status === 'PAUSED'   ? { label: 'Paused',   cls: 'bg-amber-100 text-amber-700' } :
                      c.status === 'DRAFT'    ? { label: 'Draft',    cls: 'bg-gray-100 text-gray-600' } :
                                                { label: c.status || '?', cls: 'bg-gray-100 text-gray-600' };
                    return (
                      <button
                        key={c.name}
                        onClick={() => setAisensyCampaign(c.name)}
                        className={`w-full text-left px-4 py-3 transition-colors flex items-start gap-3 ${
                          isSelected ? 'bg-green-50' : 'hover:bg-gray-50'
                        }`}
                      >
                        <div className={`w-4 h-4 rounded-full border-2 mt-0.5 shrink-0 flex items-center justify-center ${
                          isSelected ? 'border-green-600 bg-green-600' : 'border-gray-300'
                        }`}>
                          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white block" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-gray-900">{c.name}</span>
                            <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${statusMeta.cls}`}>{statusMeta.label}</span>
                            {c.type && <span className="text-xs text-gray-400">{c.type}</span>}
                          </div>
                          {c.templateName && (
                            <p className="text-xs text-gray-500 mt-0.5">Template: {c.templateName}</p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            )}

            {/* Fallback manual input if campaigns not loaded */}
            {aisensyCampaigns === null && (
              <input
                className="input text-sm"
                placeholder="Type campaign name, or click 'Load from AiSensy' to browse"
                value={aisensyCampaign}
                onChange={(e) => setAisensyCampaign(e.target.value)}
              />
            )}
          </div>
          <div>
            <label className="label">Sender Name (shown to recipients)</label>
            <input className="input text-sm" placeholder="e.g. Sales Team" value={aisensyUser} onChange={(e) => setAisensyUser(e.target.value)} />
          </div>
          {aisensyTestResult && (
            <div className={`p-3 rounded-lg text-xs ${aisensyTestResult.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
              {aisensyTestResult.ok ? '✓ AiSensy connected!' : `✗ ${aisensyTestResult.error}${aisensyTestResult.hint ? ' — ' + aisensyTestResult.hint : ''}`}
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <button className="btn btn-outline text-sm" onClick={handleTestAiSensy} disabled={aisensyTesting}>
              {aisensyTesting ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
              {aisensyTesting ? 'Testing…' : 'Test Connection'}
            </button>
            <button className="btn btn-primary text-sm" onClick={handleSaveAiSensy} disabled={aisensySaving}>
              {aisensySaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              {aisensySaving ? 'Saving…' : 'Save Config'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────────
export default function WhatsAppPage() {
  const [instances, setInstances]   = useState([]);
  const [liveStates, setLiveStates] = useState({});
  const [replies, setReplies]       = useState([]);
  const [queueStats, setQueueStats] = useState({ pending: 0, sent: 0, failed: 0 });
  const [modeData, setModeData]     = useState(null);
  const [template, setTemplate]     = useState('');
  const [loading, setLoading]       = useState(true);
  const [showAdd, setShowAdd]       = useState(false);
  const [savingTpl, setSavingTpl]   = useState(false);
  const [activeTab, setActiveTab]   = useState('mode');

  const load = useCallback(async () => {
    try {
      const [modeRes, instRes, qRes, tplRes] = await Promise.all([
        api.get('/whatsapp/mode'),
        api.get('/whatsapp/instances'),
        api.get('/whatsapp/queue'),
        api.get('/whatsapp/template'),
      ]);
      if (modeRes.data.success)  setModeData(modeRes.data.data);
      if (instRes.data.success)  setInstances(instRes.data.data || []);
      if (qRes.data.success)     setQueueStats(qRes.data.data || {});
      if (tplRes.data.success)   setTemplate(tplRes.data.data.template || '');
    } catch { /* silent */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const t = setInterval(() => {
      api.get('/whatsapp/queue').then((r) => { if (r.data.success) setQueueStats(r.data.data || {}); }).catch(() => {});
      api.get('/whatsapp/mode').then((r) => { if (r.data.success) setModeData(r.data.data); }).catch(() => {});
      api.get('/whatsapp/instances').then((r) => { if (r.data.success) setInstances(r.data.data || []); }).catch(() => {});
    }, 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onQR    = (d) => setLiveStates((p) => ({ ...p, [d.instanceId]: { ...(p[d.instanceId] || {}), status: d.status, qr: d.qr } }));
    const onReady = (d) => setLiveStates((p) => ({ ...p, [d.instanceId]: { ...(p[d.instanceId] || {}), status: d.status, qr: null, phone: d.phone } }));
    const onStatus = (d) => setLiveStates((p) => ({ ...p, [d.instanceId]: { ...(p[d.instanceId] || {}), status: d.status } }));
    const onDisc  = (d) => setLiveStates((p) => ({ ...p, [d.instanceId]: { status: 'disconnected', qr: null, phone: null } }));
    const onMsg   = (d) => setReplies((p) => [d, ...p].slice(0, 100));

    socket.on('whatsapp:qr',           onQR);
    socket.on('whatsapp:ready',        onReady);
    socket.on('whatsapp:status',       onStatus);
    socket.on('whatsapp:disconnected', onDisc);
    socket.on('whatsapp:message',      onMsg);
    return () => {
      socket.off('whatsapp:qr',           onQR);
      socket.off('whatsapp:ready',        onReady);
      socket.off('whatsapp:status',       onStatus);
      socket.off('whatsapp:disconnected', onDisc);
      socket.off('whatsapp:message',      onMsg);
    };
  }, []);

  const handleConnect    = async (id) => { setLiveStates((p) => ({ ...p, [id]: { ...(p[id] || {}), status: 'initializing' } })); await api.post(`/whatsapp/instances/${id}/connect`).catch(() => {}); };
  const handleDisconnect = async (id) => { await api.post(`/whatsapp/instances/${id}/disconnect`).catch(() => {}); setLiveStates((p) => ({ ...p, [id]: { status: 'disconnected', qr: null, phone: null } })); };
  const handleDelete     = async (id) => { if (!window.confirm('Remove this WhatsApp account?')) return; await api.delete(`/whatsapp/instances/${id}`).catch(() => {}); setInstances((p) => p.filter((i) => i.instanceId !== id)); };
  const handleSaveTemplate = async () => { setSavingTpl(true); await api.put('/whatsapp/template', { template }).catch(() => {}); setSavingTpl(false); };

  const connectedCount = instances.filter((i) => (liveStates[i.instanceId]?.status || i.status) === 'ready').length;
  const activeMode = modeData?.activeMode || 'qr';
  const activeModeMeta = MODE_META[activeMode] || MODE_META.qr;

  const TABS = [
    { id: 'mode',      label: 'Outreach Mode',                                                              Icon: Settings },
    { id: 'instances', label: 'QR Accounts',                                                                Icon: Smartphone },
    { id: 'replies',   label: `Replies${replies.length ? ` (${replies.length})` : ''}`,                    Icon: MessageSquare },
    { id: 'queue',     label: `Queue (${(modeData?.queue?.pending ?? queueStats.pending) || 0})`,           Icon: Inbox },
    { id: 'template',  label: 'Message Template',                                                           Icon: Save },
  ];

  return (
    <div className="page-wrap space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="page-title flex items-center gap-2">
            <MessageSquare size={20} className="text-green-600" />
            WhatsApp Outreach
          </h1>
          <p className="page-subtitle">
            Active mode: <span className="font-semibold">{activeModeMeta.label}</span>
            {activeMode === 'off' && <span className="ml-1 text-red-500 font-medium">· Sending disabled</span>}
          </p>
        </div>
        {activeTab === 'instances' && (
          <button className="btn btn-primary" onClick={() => setShowAdd(true)}>
            <Plus size={14} /> Add WhatsApp
          </button>
        )}
      </div>

      {/* Stats bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Active Mode',    value: activeModeMeta.label,                          color: activeModeMeta.color, Icon: activeModeMeta.Icon },
          { label: 'QR Connected',   value: connectedCount,                                color: 'text-emerald-600',  Icon: Wifi },
          { label: 'Queue Pending',  value: (modeData?.queue?.pending ?? queueStats.pending) || 0, color: 'text-amber-600',   Icon: Clock },
          { label: 'Total Sent',     value: (modeData?.queue?.sent    ?? queueStats.sent)    || 0, color: 'text-gray-700',    Icon: Send },
        ].map((s) => (
          <div key={s.label} className="card">
            <div className="card-body flex items-center gap-3 py-3">
              <s.Icon size={18} className={s.color} />
              <div>
                <p className={`text-base font-bold ${s.color}`}>{s.value}</p>
                <p className="text-xs text-gray-500">{s.label}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200 overflow-x-auto">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
              activeTab === tab.id ? 'border-green-600 text-green-700' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <tab.Icon size={14} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── Mode tab ───────────────────────────────────────────────────────── */}
      {activeTab === 'mode' && (
        loading ? (
          <div className="card p-10 flex items-center justify-center text-gray-400">
            <Loader2 size={24} className="animate-spin mr-2" /> Loading…
          </div>
        ) : (
          <ModeSelectorPanel modeData={modeData} onModeChange={() => load()} />
        )
      )}

      {/* ── Instances tab ──────────────────────────────────────────────────── */}
      {activeTab === 'instances' && (
        <>
          {activeMode !== 'qr' && (
            <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
              <Shield size={14} className="mt-0.5 shrink-0" />
              <span>Active mode is <strong>{activeModeMeta.label}</strong>. QR accounts exist but queue goes to {activeModeMeta.label} while this mode is active. Switch to <strong>Manual QR</strong> mode to use these accounts.</span>
            </div>
          )}
          {loading ? (
            <div className="card p-10 flex items-center justify-center text-gray-400">
              <Loader2 size={24} className="animate-spin mr-2" /> Loading…
            </div>
          ) : instances.length === 0 ? (
            <div className="card p-12 flex flex-col items-center text-gray-400 gap-3">
              <Smartphone size={36} className="opacity-25" />
              <p className="text-sm font-medium">No QR accounts yet</p>
              <button className="btn btn-primary mt-2" onClick={() => setShowAdd(true)}>
                <Plus size={14} /> Add First Account
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {instances.map((inst) => (
                <InstanceCard key={inst.instanceId} instance={inst} liveState={liveStates[inst.instanceId]} onConnect={handleConnect} onDisconnect={handleDisconnect} onDelete={handleDelete} />
              ))}
            </div>
          )}
        </>
      )}

      {/* ── Replies tab ────────────────────────────────────────────────────── */}
      {activeTab === 'replies' && (
        <div className="card">
          <div className="card-header flex items-center justify-between">
            <h2 className="section-title">Incoming Replies</h2>
            {connectedCount > 0 && (
              <span className="flex items-center gap-1.5 text-xs text-emerald-600 font-medium">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                Live
              </span>
            )}
          </div>
          <div className="px-4 py-2 bg-gray-50 border-b border-gray-100 flex flex-wrap gap-4 text-xs">
            <span className="flex items-center gap-1 text-emerald-700 font-medium"><ThumbsUp size={10} /> Good Lead</span>
            <span className="flex items-center gap-1 text-red-700 font-medium"><ThumbsDown size={10} /> Not Interested</span>
            <span className="flex items-center gap-1 text-blue-700 font-medium"><MessageSquare size={10} /> Replied (unclear)</span>
          </div>
          {replies.length === 0 ? (
            <div className="flex flex-col items-center py-16 text-gray-400">
              <Clock size={32} className="opacity-25 mb-3" />
              <p className="text-sm font-medium">No replies yet</p>
              <p className="text-xs mt-1">Replies appear here in real-time when QR mode is connected</p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100 max-h-[600px] overflow-y-auto">
              {replies.map((r, i) => <ReplyRow key={i} reply={r} />)}
            </div>
          )}
        </div>
      )}

      {/* ── Queue tab ──────────────────────────────────────────────────────── */}
      {activeTab === 'queue' && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-4">
            {[
              { label: 'Pending', value: (modeData?.queue?.pending ?? queueStats.pending) || 0, color: 'text-amber-600',   bg: 'bg-amber-50' },
              { label: 'Sent',    value: (modeData?.queue?.sent    ?? queueStats.sent)    || 0, color: 'text-emerald-600', bg: 'bg-emerald-50' },
              { label: 'Failed',  value: (modeData?.queue?.failed  ?? queueStats.failed)  || 0, color: 'text-red-600',     bg: 'bg-red-50' },
            ].map((s) => (
              <div key={s.label} className={`card ${s.bg}`}>
                <div className="card-body py-4 text-center">
                  <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                  <p className="text-xs text-gray-600 mt-1">{s.label}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="card">
            <div className="card-header"><h3 className="section-title">Queue Info</h3></div>
            <div className="card-body py-3 text-xs text-gray-500 space-y-1">
              <p>Active provider: <strong className={activeModeMeta.color}>{activeModeMeta.label}</strong></p>
              {activeMode === 'qr' && <p>QR mode sends at 45–120 second intervals per account (anti-ban). Max 80/day per number.</p>}
              {activeMode === 'wati' && <p>WATI sends via official API — no ban risk. Queue drains every 2 minutes.</p>}
              {activeMode === 'aisensy' && <p>AiSensy sends via official API — no ban risk. Queue drains every 2 minutes.</p>}
              {activeMode === 'off' && <p className="text-red-600">Outreach is disabled. Enable a mode to start sending.</p>}
            </div>
          </div>
        </div>
      )}

      {/* ── Template tab ───────────────────────────────────────────────────── */}
      {activeTab === 'template' && (
        <div className="card">
          <div className="card-header">
            <h2 className="section-title">Auto-Outreach Message Template</h2>
            <p className="text-xs text-gray-500 mt-0.5">Used by QR mode. WATI/AiSensy use their own platform templates.</p>
          </div>
          <div className="card-body space-y-4">
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800 space-y-1">
              <p className="font-medium">Variables:</p>
              <p><code className="bg-blue-100 px-1 rounded">{'{businessName}'}</code> <code className="bg-blue-100 px-1 rounded">{'{city}'}</code> <code className="bg-blue-100 px-1 rounded">{'{category}'}</code></p>
            </div>
            <textarea
              className="input font-mono text-sm min-h-[220px] resize-y"
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              placeholder="Type your outreach message…"
            />
            <div className="flex justify-end">
              <button className="btn btn-primary" onClick={handleSaveTemplate} disabled={savingTpl}>
                {savingTpl ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {savingTpl ? 'Saving…' : 'Save Template'}
              </button>
            </div>
          </div>
          <div className="card-body border-t border-gray-100 space-y-3">
            <h3 className="text-sm font-semibold text-gray-800">Reply Classification (QR mode)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-gray-600">
              <div className="flex gap-2"><ThumbsUp size={13} className="text-emerald-500 shrink-0 mt-0.5" /><div><p className="font-medium text-emerald-700 mb-1">Good Lead</p><p>yes, ok, sure, interested, price, call me, haan, ji…</p></div></div>
              <div className="flex gap-2"><ThumbsDown size={13} className="text-red-500 shrink-0 mt-0.5" /><div><p className="font-medium text-red-700 mb-1">Not Interested</p><p>no, stop, nahi, mat bhejo, remove, wrong number…</p></div></div>
              <div className="flex gap-2"><MessageSquare size={13} className="text-blue-500 shrink-0 mt-0.5" /><div><p className="font-medium text-blue-700 mb-1">Replied (unclear)</p><p>Any other reply — stays processing.</p></div></div>
            </div>
          </div>
        </div>
      )}

      {showAdd && (
        <AddInstanceModal onClose={() => setShowAdd(false)} onCreated={(inst) => setInstances((p) => [...p, inst])} />
      )}
    </div>
  );
}
