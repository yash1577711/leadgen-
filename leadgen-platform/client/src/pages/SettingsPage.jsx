import { useState, useEffect, useCallback } from 'react';
import PropTypes from 'prop-types';
import {
  User, Lock, Key, MessageSquare, Mail, Phone,
  Shield, CheckCircle, XCircle, Eye, EyeOff,
  Save, Plus, Trash2, AlertCircle, Loader2, Globe,
  ShoppingBag, Cookie, RefreshCw, Clock, Users,
  Edit, RotateCcw,
} from 'lucide-react';
import SettingsService from '../services/settings.service';
import ScraperService from '../services/scraper.service';
import { adminService } from '../services/admin.service';
import useAuthStore from '../store/authStore';

// ─── Tab navigation ────────────────────────────────────────────────────────────
const ALL_TABS = [
  { id: 'profile',      label: 'Profile',          icon: <User className="w-4 h-4" />,    adminOnly: false },
  { id: 'apikeys',      label: 'API Keys',          icon: <Key className="w-4 h-4" />,     adminOnly: false },
  { id: 'platforms',    label: 'Platform Logins',   icon: <Globe className="w-4 h-4" />,   adminOnly: false },
  { id: 'ecomsessions', label: 'E-com Sessions',    icon: <ShoppingBag className="w-4 h-4" />, adminOnly: false },
  { id: 'limits',       label: 'Rate Limits',       icon: <Shield className="w-4 h-4" />,  adminOnly: false },
  { id: 'blocklist',    label: 'Blocklist',         icon: <Shield className="w-4 h-4" />,  adminOnly: false },
  { id: 'team',         label: 'Team / Sub-Admins', icon: <Users className="w-4 h-4" />, adminOnly: true },
];

// ─── Utility ───────────────────────────────────────────────────────────────────
function Toast({ message, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 3000);
    return () => clearTimeout(t);
  }, [onClose]);
  const styles = type === 'success'
    ? 'bg-green-50 border-green-300 text-green-700'
    : 'bg-red-50 border-red-300 text-red-700';
  return (
    <div className={`fixed top-4 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-xl border shadow-lg text-sm max-w-sm ${styles}`}>
      {type === 'success' ? <CheckCircle className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
      {message}
      <button className="ml-2 opacity-60 hover:opacity-100" onClick={onClose}>✕</button>
    </div>
  );
}
Toast.propTypes = {
  message: PropTypes.string.isRequired,
  type:    PropTypes.oneOf(['success', 'error']).isRequired,
  onClose: PropTypes.func.isRequired,
};

// ─── Profile Tab ───────────────────────────────────────────────────────────────
function ProfileTab({ onToast }) {
  const { user, setUser } = useAuthStore();
  const [form, setForm]   = useState({ name: user?.name || '', email: user?.email || '' });
  const [pwForm, setPwForm] = useState({ current: '', newPw: '', confirm: '' });
  const [showPw, setShowPw]   = useState(false);
  const [saving, setSaving]   = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [errors, setErrors]   = useState({});

  const setField = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const setPwField = (k, v) => setPwForm((p) => ({ ...p, [k]: v }));

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.name.trim()) errs.name = 'Name is required';
    if (!form.email.trim() || !/\S+@\S+\.\S+/.test(form.email)) errs.email = 'Valid email required';
    if (Object.keys(errs).length) { setErrors(errs); return; }
    setSaving(true);
    try {
      const res = await SettingsService.updateProfile(form);
      setUser(res.user || res);
      onToast('Profile updated successfully', 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to update profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (pwForm.newPw !== pwForm.confirm) {
      onToast('Passwords do not match', 'error');
      return;
    }
    if (pwForm.newPw.length < 8) {
      onToast('Password must be at least 8 characters', 'error');
      return;
    }
    setPwSaving(true);
    try {
      await SettingsService.changePassword({ current: pwForm.current, newPassword: pwForm.newPw });
      setPwForm({ current: '', newPw: '', confirm: '' });
      onToast('Password changed successfully', 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to change password', 'error');
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Profile form */}
      <div className="card">
        <div className="card-header flex items-center gap-2">
          <User className="w-4 h-4 text-blue-600" />
          <h3 className="section-title">Profile Information</h3>
        </div>
        <form onSubmit={handleSaveProfile} className="card-body space-y-4">
          {/* Avatar */}
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-xl font-bold shadow">
              {(form.name || 'U').charAt(0).toUpperCase()}
            </div>
            <div>
              <p className="font-medium text-gray-900">{form.name || 'User'}</p>
              <p className="text-sm text-gray-500">{form.email}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Full Name</label>
              <input
                className={`input ${errors.name ? 'border-red-400' : ''}`}
                value={form.name}
                onChange={(e) => setField('name', e.target.value)}
              />
              {errors.name && <p className="text-xs text-red-500 mt-1">{errors.name}</p>}
            </div>
            <div>
              <label className="label">Email</label>
              <input
                type="email"
                className={`input ${errors.email ? 'border-red-400' : ''}`}
                value={form.email}
                onChange={(e) => setField('email', e.target.value)}
              />
              {errors.email && <p className="text-xs text-red-500 mt-1">{errors.email}</p>}
            </div>
          </div>

          <div className="flex justify-end">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {saving ? 'Saving…' : 'Save Profile'}
            </button>
          </div>
        </form>
      </div>

      {/* Change password */}
      <div className="card">
        <div className="card-header flex items-center gap-2">
          <Lock className="w-4 h-4 text-gray-500" />
          <h3 className="section-title">Change Password</h3>
        </div>
        <form onSubmit={handleChangePassword} className="card-body space-y-4">
          <div>
            <label className="label">Current Password</label>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                className="input pr-10"
                value={pwForm.current}
                onChange={(e) => setPwField('current', e.target.value)}
                autoComplete="current-password"
              />
              <button
                type="button"
                className="absolute right-3 top-2 text-gray-400 hover:text-gray-600"
                onClick={() => setShowPw((v) => !v)}
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">New Password</label>
              <input
                type="password"
                className="input"
                value={pwForm.newPw}
                onChange={(e) => setPwField('newPw', e.target.value)}
                autoComplete="new-password"
              />
            </div>
            <div>
              <label className="label">Confirm New Password</label>
              <input
                type="password"
                className="input"
                value={pwForm.confirm}
                onChange={(e) => setPwField('confirm', e.target.value)}
                autoComplete="new-password"
              />
            </div>
          </div>
          <p className="text-xs text-gray-400">Minimum 8 characters</p>
          <div className="flex justify-end">
            <button type="submit" className="btn btn-primary" disabled={pwSaving}>
              {pwSaving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : <><Lock className="w-4 h-4" /> Update Password</>}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
ProfileTab.propTypes = { onToast: PropTypes.func.isRequired };

// ─── API Keys Tab ──────────────────────────────────────────────────────────────
const API_KEY_DEFS = [
  { id: 'anthropic', label: 'Anthropic (Claude AI)',    icon: <Key className="w-5 h-5 text-purple-600" />,  desc: 'Used for AI message generation and lead scoring' },
  { id: 'wati',      label: 'Wati (WhatsApp API)',      icon: <MessageSquare className="w-5 h-5 text-green-600" />, desc: 'WhatsApp outreach via Wati HTTP API — set WATI_API_ENDPOINT + WATI_ACCESS_TOKEN + WATI_TEMPLATE_NAME in .env' },
  { id: 'twilio',    label: 'Twilio (SMS)',             icon: <Phone className="w-5 h-5 text-red-500" />,   desc: 'Used to send SMS messages — set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER' },
  { id: 'gmail',     label: 'Gmail (Email)',            icon: <Mail className="w-5 h-5 text-yellow-500" />, desc: 'Email outreach — set GMAIL_APP_PASSWORD (recommended) or OAuth credentials in .env' },
];

function APIKeysTab({ onToast }) {
  const [statuses, setStatuses] = useState({
    anthropic: null,
    wati:      null,
    twilio:    null,
    gmail:     null,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    SettingsService.getApiKeyStatus()
      .then((data) => setStatuses(data?.keys || data || {}))
      .catch(() => setStatuses({ anthropic: false, twilio: false, gmail: false }))
      .finally(() => setLoading(false));
  }, []);

  const StatusBadge = ({ connected = null }) => {
    if (connected === null || connected === undefined) {
      return <span className="badge badge-muted"><Loader2 className="w-3 h-3 animate-spin" /> Checking…</span>;
    }
    return connected
      ? <span className="badge badge-success gap-1"><CheckCircle className="w-3 h-3" /> Connected</span>
      : <span className="badge badge-danger gap-1"><XCircle className="w-3 h-3" /> Not Configured</span>;
  };
  StatusBadge.propTypes = { connected: PropTypes.bool };

  return (
    <div className="card">
      <div className="card-header flex items-center gap-2">
        <Key className="w-4 h-4 text-gray-500" />
        <h3 className="section-title">API Key Status</h3>
      </div>
      <div className="card-body divide-y divide-gray-100">
        {API_KEY_DEFS.map((def) => (
          <div key={def.id} className="py-4 flex items-center gap-4 first:pt-0 last:pb-0">
            <div className="w-10 h-10 rounded-xl bg-gray-50 border border-gray-200 flex items-center justify-center shrink-0">
              {def.icon}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-gray-800">{def.label}</p>
              <p className="text-xs text-gray-400 mt-0.5">{def.desc}</p>
            </div>
            {loading
              ? <span className="badge badge-muted"><Loader2 className="w-3 h-3 animate-spin" /></span>
              : <StatusBadge connected={statuses[def.id]} />
            }
          </div>
        ))}
        <div className="pt-4">
          <p className="text-xs text-gray-400">
            API keys are configured via environment variables on the server. Contact your administrator to update them.
          </p>
        </div>
      </div>
    </div>
  );
}
APIKeysTab.propTypes = { onToast: PropTypes.func.isRequired };

// ─── Rate Limits Tab ───────────────────────────────────────────────────────────
const DEFAULT_LIMITS = { sms: 100, email: 200, whatsapp: 150 };

function RateLimitsTab({ onToast }) {
  const [limits, setLimits]   = useState(DEFAULT_LIMITS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState(false);

  useEffect(() => {
    SettingsService.getRateLimits()
      .then((d) => setLimits(d?.limits || d || DEFAULT_LIMITS))
      .catch(() => setLimits(DEFAULT_LIMITS))
      .finally(() => setLoading(false));
  }, []);

  const channelConfig = [
    { key: 'sms',      label: 'SMS',      icon: <Phone className="w-4 h-4 text-blue-600" />,       max: 1000 },
    { key: 'email',    label: 'Email',    icon: <Mail className="w-4 h-4 text-purple-600" />,      max: 2000 },
    { key: 'whatsapp', label: 'WhatsApp', icon: <MessageSquare className="w-4 h-4 text-green-600" />, max: 500 },
  ];

  const handleSave = async () => {
    setSaving(true);
    try {
      await SettingsService.updateRateLimits(limits);
      onToast('Rate limits updated', 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to save limits', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="card p-8 flex items-center justify-center text-gray-400">
        <Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading limits…
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-header flex items-center gap-2">
        <Shield className="w-4 h-4 text-orange-500" />
        <h3 className="section-title">Outreach Rate Limits</h3>
        <span className="text-xs text-gray-400 ml-1">(messages per hour)</span>
      </div>
      <div className="card-body space-y-6">
        {channelConfig.map((ch) => (
          <div key={ch.key}>
            <div className="flex items-center gap-2 mb-2">
              {ch.icon}
              <label className="label mb-0">{ch.label}</label>
              <span className="ml-auto text-sm font-semibold text-gray-800">
                {limits[ch.key] ?? 0} / hr
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={ch.max}
              step={10}
              value={limits[ch.key] ?? 0}
              onChange={(e) => setLimits((p) => ({ ...p, [ch.key]: Number(e.target.value) }))}
              className="w-full accent-blue-600"
            />
            <div className="flex justify-between text-xs text-gray-400 mt-0.5">
              <span>0</span>
              <span>{ch.max / 2}</span>
              <span>{ch.max}</span>
            </div>
          </div>
        ))}

        <div className="pt-2 border-t border-gray-100">
          <p className="text-xs text-gray-400 mb-3">
            Rate limits help you avoid being flagged as spam. Recommended: WhatsApp ≤150/hr, SMS ≤100/hr, Email ≤200/hr.
          </p>
          <div className="flex justify-end">
            <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : <><Save className="w-4 h-4" /> Save Limits</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
RateLimitsTab.propTypes = { onToast: PropTypes.func.isRequired };

// ─── Blocklist Tab ─────────────────────────────────────────────────────────────
function BlocklistTab({ onToast }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newEntry, setNewEntry] = useState('');
  const [adding, setAdding]   = useState(false);

  const loadBlocklist = useCallback(async () => {
    setLoading(true);
    try {
      const data = await SettingsService.getBlocklist();
      setEntries(data?.entries || data || []);
    } catch {
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadBlocklist(); }, [loadBlocklist]);

  const handleAdd = async () => {
    if (!newEntry.trim()) return;
    setAdding(true);
    try {
      await SettingsService.addToBlocklist(newEntry.trim());
      setNewEntry('');
      await loadBlocklist();
      onToast('Entry added to blocklist', 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to add entry', 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async (id) => {
    try {
      await SettingsService.removeFromBlocklist(id);
      setEntries((p) => p.filter((e) => e._id !== id && e.id !== id));
      onToast('Entry removed', 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to remove entry', 'error');
    }
  };

  return (
    <div className="card">
      <div className="card-header flex items-center gap-2">
        <Shield className="w-4 h-4 text-red-500" />
        <h3 className="section-title">Opt-out / Blocklist</h3>
        <span className="ml-auto badge badge-muted">{entries.length} entries</span>
      </div>
      <div className="card-body space-y-4">
        {/* Add entry */}
        <div className="flex gap-3">
          <input
            className="input flex-1"
            placeholder="Phone number, email, or domain to block…"
            value={newEntry}
            onChange={(e) => setNewEntry(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
          />
          <button className="btn btn-primary shrink-0" onClick={handleAdd} disabled={adding || !newEntry.trim()}>
            {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Add
          </button>
        </div>

        {/* Entries list */}
        {loading ? (
          <div className="flex items-center justify-center py-8 text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading blocklist…
          </div>
        ) : entries.length === 0 ? (
          <div className="text-center py-10 text-gray-400">
            <Shield className="w-8 h-8 mx-auto mb-2 opacity-30" />
            <p className="text-sm">Blocklist is empty</p>
            <p className="text-xs mt-1">Add phone numbers, emails, or domains to suppress outreach</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
            {entries.map((entry, i) => (
              <div key={entry._id || entry.id || i} className="flex items-center justify-between py-2.5">
                <div>
                  <p className="text-sm text-gray-800 font-mono">{entry.value || entry.entry || entry}</p>
                  {entry.addedAt && (
                    <p className="text-xs text-gray-400">
                      Added {new Date(entry.addedAt).toLocaleDateString()}
                    </p>
                  )}
                </div>
                <button
                  className="btn btn-ghost text-red-500 hover:bg-red-50 p-1.5"
                  onClick={() => handleRemove(entry._id || entry.id || i)}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
BlocklistTab.propTypes = { onToast: PropTypes.func.isRequired };

// ─── Platform Logins Tab ───────────────────────────────────────────────────────
const PLATFORM_DEFS = [
  {
    id: 'google_maps',
    label: 'Google Maps',
    icon: '🗺️',
    desc: 'Public data — no login required. Always enabled.',
    alwaysOn: true,
    requiresLogin: false,
  },
  {
    id: 'justdial',
    label: 'JustDial',
    icon: '📞',
    desc: 'Indian business directory. Enable to scrape listings.',
    requiresLogin: false,
  },
  {
    id: 'sulekha',
    label: 'Sulekha',
    icon: '🔍',
    desc: 'Indian service marketplace. Enable to scrape leads.',
    requiresLogin: false,
  },
  {
    id: 'indiamart',
    label: 'IndiaMart',
    icon: '🏭',
    desc: 'B2B marketplace. Enable to scrape supplier listings.',
    requiresLogin: false,
  },
  {
    id: 'tradeindia',
    label: 'TradeIndia',
    icon: '📦',
    desc: 'B2B trade portal. Enable to scrape business leads.',
    requiresLogin: false,
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    icon: '💼',
    desc: 'Professional network. Requires your li_at session cookie to scrape.',
    requiresLogin: true,
    loginField: {
      key: 'liAtCookie',
      label: 'LinkedIn Session Cookie (li_at)',
      placeholder: 'Paste your li_at cookie value here…',
      hint: 'Open linkedin.com → F12 → Application → Cookies → copy the li_at value.',
    },
  },
];

function PlatformLoginsTab({ onToast }) {
  const [settings, setSettings] = useState({});
  const [loading, setLoading]   = useState(true);
  const [saving, setSaving]     = useState({});
  const [showCookie, setShowCookie] = useState({});

  useEffect(() => {
    SettingsService.getPlatformSettings()
      .then((d) => setSettings(d?.platformSettings || {}))
      .catch(() => setSettings({}))
      .finally(() => setLoading(false));
  }, []);

  const handleToggle = async (platformId) => {
    const current = settings[platformId]?.enabled ?? true;
    const next = !current;
    setSettings((p) => ({ ...p, [platformId]: { ...(p[platformId] || {}), enabled: next } }));
    try {
      await SettingsService.updatePlatformSettings(platformId, { enabled: next });
      onToast(`${platformId} ${next ? 'enabled' : 'disabled'}`, 'success');
    } catch (err) {
      // Revert on failure
      setSettings((p) => ({ ...p, [platformId]: { ...(p[platformId] || {}), enabled: current } }));
      onToast(err?.response?.data?.message || 'Failed to update', 'error');
    }
  };

  const handleSaveField = async (platformId, fieldKey, value) => {
    setSaving((p) => ({ ...p, [platformId]: true }));
    try {
      await SettingsService.updatePlatformSettings(platformId, { [fieldKey]: value });
      onToast('Credentials saved', 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to save credentials', 'error');
    } finally {
      setSaving((p) => ({ ...p, [platformId]: false }));
    }
  };

  if (loading) {
    return (
      <div className="card p-8 flex items-center justify-center text-gray-400">
        <Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading platform settings…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl text-sm text-blue-800">
        <strong>How it works:</strong> Enable platforms to include them in scraping. For platforms
        that require login (like LinkedIn), provide your session cookie so the scraper can access
        authenticated content. Credentials are stored securely on your account.
      </div>

      {PLATFORM_DEFS.map((p) => {
        const ps = settings[p.id] || {};
        const enabled = p.alwaysOn ? true : (ps.enabled ?? true);
        const isSaving = saving[p.id];

        return (
          <div key={p.id} className={`card ${enabled || p.alwaysOn ? '' : 'opacity-60'}`}>
            <div className="card-body">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">{p.icon}</span>
                  <div>
                    <p className="font-semibold text-gray-900 text-sm">{p.label}</p>
                    <p className="text-xs text-gray-500 mt-0.5">{p.desc}</p>
                  </div>
                </div>
                {p.alwaysOn ? (
                  <span className="badge badge-success gap-1">
                    <CheckCircle className="w-3 h-3" /> Always On
                  </span>
                ) : (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() => handleToggle(p.id)}
                    className={`toggle ${enabled ? 'bg-blue-600' : 'bg-gray-300'}`}
                  >
                    <span className={`toggle-thumb ${enabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
                  </button>
                )}
              </div>

              {p.requiresLogin && p.loginField && enabled && (
                <div className="mt-4 pt-4 border-t border-gray-100 space-y-2">
                  <label className="label">{p.loginField.label}</label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showCookie[p.id] ? 'text' : 'password'}
                        className="input pr-10 font-mono text-xs"
                        placeholder={p.loginField.placeholder}
                        defaultValue={ps[p.loginField.key] || ''}
                        id={`field-${p.id}-${p.loginField.key}`}
                      />
                      <button
                        type="button"
                        className="absolute right-3 top-2.5 text-gray-400 hover:text-gray-600"
                        onClick={() => setShowCookie((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}
                      >
                        {showCookie[p.id] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      className="btn btn-primary shrink-0"
                      disabled={isSaving}
                      onClick={() => {
                        const el = document.getElementById(`field-${p.id}-${p.loginField.key}`);
                        handleSaveField(p.id, p.loginField.key, el?.value || '');
                      }}
                    >
                      {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      Save
                    </button>
                  </div>
                  {p.loginField.hint && (
                    <p className="text-xs text-gray-400 flex items-start gap-1">
                      <AlertCircle className="w-3 h-3 mt-0.5 shrink-0" />
                      {p.loginField.hint}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
PlatformLoginsTab.propTypes = { onToast: PropTypes.func.isRequired };

// ─── E-commerce Sessions Tab ───────────────────────────────────────────────────
const ECOM_PLATFORM_INFO = [
  {
    id:   'amazon',
    label: 'Amazon India',
    icon:  '🛒',
    note:  'Supports auto-login via AMAZON_EMAIL + AMAZON_PASSWORD in .env (account must not have OTP/MFA). Or paste cookies manually.',
  },
  {
    id:   'flipkart',
    label: 'Flipkart',
    icon:  '📱',
    note:  'Paste cookies exported from a logged-in Chrome session. Login uses phone OTP so auto-login is not supported.',
  },
  {
    id:   'meesho',
    label: 'Meesho',
    icon:  '👗',
    note:  'Paste cookies from a logged-in session. Auto-dismiss of the app-install banner works even without login.',
  },
  {
    id:   'shopsy',
    label: 'Shopsy',
    icon:  '🏪',
    note:  'Same Flipkart infrastructure — paste Flipkart cookies here (shopsy.in shares login with flipkart.com).',
  },
];

function EcomSessionsTab({ onToast }) {
  const [sessions, setSessions]     = useState([]);
  const [loading, setLoading]       = useState(true);
  const [modal, setModal]           = useState(null); // { platform }
  const [cookieText, setCookieText] = useState('');
  const [saving, setSaving]         = useState(false);
  const [clearing, setClearing]     = useState({});

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ScraperService.getEcomSessions();
      setSessions(res?.data || []);
    } catch (_) {
      setSessions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadSessions(); }, [loadSessions]);

  const handleClear = async (platform) => {
    setClearing((p) => ({ ...p, [platform]: true }));
    try {
      await ScraperService.clearEcomSession(platform);
      onToast(`${platform} session cleared`, 'success');
      loadSessions();
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to clear session', 'error');
    } finally {
      setClearing((p) => ({ ...p, [platform]: false }));
    }
  };

  const handleSaveCookies = async () => {
    if (!modal) return;
    let parsed;
    try {
      parsed = JSON.parse(cookieText.trim());
      if (!Array.isArray(parsed)) throw new Error('Must be a JSON array');
    } catch {
      onToast('Invalid JSON — paste a JSON array of cookie objects', 'error');
      return;
    }
    setSaving(true);
    try {
      await ScraperService.setEcomSession(modal.platform, parsed);
      onToast(`${modal.platform} session saved (${parsed.length} cookies, 12 h TTL)`, 'success');
      setModal(null);
      setCookieText('');
      loadSessions();
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to save session', 'error');
    } finally {
      setSaving(false);
    }
  };

  const sessionFor = (id) => sessions.find((s) => s.platform === id) || {};

  if (loading) {
    return (
      <div className="card p-8 flex items-center justify-center text-gray-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading session status…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* How it works */}
      <div className="p-4 bg-orange-50 border border-orange-200 rounded-xl text-sm text-orange-800 space-y-2">
        <p><strong>Why sessions?</strong> Amazon, Flipkart, Meesho and Shopsy block automated requests with CAPTCHAs and login walls.
        Injecting cookies from a real logged-in browser bypasses these checks.</p>
        <p><strong>How to export cookies:</strong> Open the site in Chrome → log in → open DevTools (F12) → Application tab →
        Cookies → select the domain → right-click → &ldquo;Copy all as JSON&rdquo; (or use the <em>EditThisCookie</em> extension → Export).</p>
        <button type="button" className="btn btn-outline btn-sm text-orange-700 border-orange-300 mt-1" onClick={loadSessions}>
          <RefreshCw className="w-3.5 h-3.5" /> Refresh Status
        </button>
      </div>

      {/* Platform cards */}
      {ECOM_PLATFORM_INFO.map((p) => {
        const sess    = sessionFor(p.id);
        const active  = sess.active || false;
        const ttlMins = sess.expiresInSeconds ? Math.round(sess.expiresInSeconds / 60) : null;
        const isClr   = clearing[p.id];

        return (
          <div key={p.id} className="card">
            <div className="card-body">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">{p.icon}</span>
                  <div>
                    <p className="font-semibold text-gray-900 text-sm">{p.label}</p>
                    <p className="text-xs text-gray-500 mt-0.5 max-w-sm">{p.note}</p>
                    {sess.autoLoginAvailable && (
                      <span className="mt-1 inline-flex items-center gap-1 badge badge-success">
                        <CheckCircle className="w-3 h-3" /> Auto-login configured in .env
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {active ? (
                    <>
                      <span className="badge badge-success gap-1">
                        <CheckCircle className="w-3 h-3" /> Active
                      </span>
                      {ttlMins && (
                        <span className="badge badge-muted gap-1">
                          <Clock className="w-3 h-3" /> {ttlMins}m left
                        </span>
                      )}
                      <button
                        className="btn btn-outline btn-sm text-red-600 border-red-200 hover:bg-red-50"
                        onClick={() => handleClear(p.id)}
                        disabled={isClr}
                      >
                        {isClr ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        Clear
                      </button>
                    </>
                  ) : (
                    <span className="badge badge-muted gap-1">
                      <XCircle className="w-3 h-3" /> No session
                    </span>
                  )}

                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => { setModal({ platform: p.id, label: p.label }); setCookieText(''); }}
                  >
                    <Cookie className="w-3.5 h-3.5" />
                    {active ? 'Update Cookies' : 'Set Cookies'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {/* Cookie paste modal */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg mx-4 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-gray-900">Set {modal.label} Session Cookies</h3>
              <button className="text-gray-400 hover:text-gray-600 text-xl leading-none" onClick={() => setModal(null)}>✕</button>
            </div>

            <div className="text-sm text-gray-600 space-y-1">
              <p>1. Open <strong>{modal.label}</strong> in Chrome and log in to your account.</p>
              <p>2. Press <kbd className="bg-gray-100 px-1.5 py-0.5 rounded text-xs">F12</kbd> → Application → Cookies → select the domain.</p>
              <p>3. Right-click → <strong>Copy all as JSON</strong>. Or use the <em>EditThisCookie</em> extension → Export.</p>
              <p>4. Paste the JSON array below.</p>
            </div>

            <textarea
              className="input text-xs font-mono h-48 resize-none"
              placeholder={'[\n  { "name": "session-id", "value": "...", "domain": ".amazon.in", ... },\n  ...\n]'}
              value={cookieText}
              onChange={(e) => setCookieText(e.target.value)}
            />

            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setModal(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleSaveCookies} disabled={saving || !cookieText.trim()}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {saving ? 'Saving…' : 'Save Session'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
EcomSessionsTab.propTypes = { onToast: PropTypes.func.isRequired };

// ─── Permission feature definitions ───────────────────────────────────────────
const PERMISSION_FEATURES = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    actions: [{ id: 'view', label: 'View Dashboard' }],
  },
  {
    id: 'leads',
    label: 'Leads',
    actions: [
      { id: 'view', label: 'View Leads' },
      { id: 'edit', label: 'Edit / Delete Leads' },
    ],
  },
  {
    id: 'scraper',
    label: 'Scraper',
    actions: [
      { id: 'view',    label: 'View Scraper Status' },
      { id: 'control', label: 'Start / Stop Scraper' },
    ],
  },
  {
    id: 'outreach',
    label: 'Outreach',
    actions: [
      { id: 'view', label: 'View Outreach' },
      { id: 'send', label: 'Send Messages' },
    ],
  },
  {
    id: 'campaigns',
    label: 'Campaigns',
    actions: [
      { id: 'view', label: 'View Campaigns' },
      { id: 'edit', label: 'Create / Edit Campaigns' },
    ],
  },
  {
    id: 'analytics',
    label: 'Analytics',
    actions: [{ id: 'view', label: 'View Analytics' }],
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    actions: [
      { id: 'view', label: 'View WhatsApp Page' },
      { id: 'send', label: 'Send WhatsApp Messages' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    actions: [{ id: 'view', label: 'View Settings' }],
  },
];

const BLANK_PERMISSIONS = Object.fromEntries(
  PERMISSION_FEATURES.map((f) => [
    f.id,
    Object.fromEntries(f.actions.map((a) => [a.id, false])),
  ])
);

// ─── Permission Grid ───────────────────────────────────────────────────────────
function PermissionGrid({ perms, onChange }) {
  const toggle = (feature, action) => {
    onChange({
      ...perms,
      [feature]: { ...perms[feature], [action]: !perms[feature]?.[action] },
    });
  };

  const toggleFeature = (feature, actions, enable) => {
    onChange({
      ...perms,
      [feature]: Object.fromEntries(actions.map((a) => [a.id, enable])),
    });
  };

  return (
    <div className="space-y-3">
      {PERMISSION_FEATURES.map((feat) => {
        const allOn = feat.actions.every((a) => perms[feat.id]?.[a.id]);
        const anyOn = feat.actions.some((a) => perms[feat.id]?.[a.id]);
        return (
          <div key={feat.id} className="border border-gray-200 rounded-xl overflow-hidden">
            <div
              className={`flex items-center justify-between px-4 py-2.5 ${anyOn ? 'bg-blue-50' : 'bg-gray-50'} cursor-pointer select-none`}
              onClick={() => toggleFeature(feat.id, feat.actions, !allOn)}
            >
              <span className={`text-sm font-semibold ${anyOn ? 'text-blue-800' : 'text-gray-700'}`}>
                {feat.label}
              </span>
              <div className="flex items-center gap-2">
                {anyOn && !allOn && (
                  <span className="text-xs text-blue-600 font-medium">Partial</span>
                )}
                {/* inline toggle pill */}
                <span className={`inline-flex w-9 h-5 rounded-full transition-colors ${allOn ? 'bg-blue-600' : 'bg-gray-300'}`}>
                  <span className={`m-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${allOn ? 'translate-x-4' : 'translate-x-0'}`} />
                </span>
              </div>
            </div>
            <div className="px-4 py-2 flex flex-wrap gap-x-6 gap-y-1 bg-white">
              {feat.actions.map((action) => (
                <label key={action.id} className="flex items-center gap-2 cursor-pointer py-1">
                  <input
                    type="checkbox"
                    className="accent-blue-600"
                    checked={!!perms[feat.id]?.[action.id]}
                    onChange={() => toggle(feat.id, action.id)}
                  />
                  <span className="text-xs text-gray-700">{action.label}</span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
PermissionGrid.propTypes = {
  perms: PropTypes.object.isRequired,
  onChange: PropTypes.func.isRequired,
};

// ─── Create / Edit Sub-Admin Modal ─────────────────────────────────────────────
function SubAdminModal({ existing, onSave, onClose, onToast }) {
  const isEdit = !!existing;
  const [form, setForm]     = useState({
    name:     existing?.name  || '',
    email:    existing?.email || '',
    password: '',
  });
  const [perms, setPerms]   = useState(
    existing?.permissions
      ? { ...BLANK_PERMISSIONS, ...Object.fromEntries(
          Object.entries(existing.permissions).map(([k, v]) => [k, { ...BLANK_PERMISSIONS[k], ...v }])
        )}
      : { ...BLANK_PERMISSIONS }
  );
  const [saving, setSaving] = useState(false);
  const [tab, setTab]       = useState('info');

  const handleSubmit = async () => {
    if (!isEdit && (!form.name.trim() || !form.email.trim() || !form.password.trim())) {
      onToast('Name, email and password are required', 'error'); return;
    }
    if (!isEdit && form.password.length < 8) {
      onToast('Password must be at least 8 characters', 'error'); return;
    }
    setSaving(true);
    try {
      if (isEdit) {
        await adminService.updatePermissions(existing._id || existing.id, perms);
        onToast('Permissions updated', 'success');
      } else {
        await adminService.createSubAdmin({ ...form, permissions: perms });
        onToast('Sub-admin created', 'success');
      }
      onSave();
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to save', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h3 className="font-semibold text-gray-900">
            {isEdit ? `Edit Permissions — ${existing.name}` : 'Create Sub-Admin'}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl">✕</button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-100">
          {!isEdit && (
            <button
              className={`px-5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === 'info' ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
              onClick={() => setTab('info')}
            >
              Account Info
            </button>
          )}
          <button
            className={`px-5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === 'perms' ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
            onClick={() => setTab('perms')}
          >
            Permissions
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-6 py-5">
          {tab === 'info' && !isEdit && (
            <div className="space-y-4">
              <div>
                <label className="label">Full Name</label>
                <input className="input" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} placeholder="Sub-admin name" />
              </div>
              <div>
                <label className="label">Email</label>
                <input className="input" type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} placeholder="email@domain.com" />
              </div>
              <div>
                <label className="label">Password</label>
                <input className="input" type="password" value={form.password} onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))} placeholder="Min 8 characters" />
              </div>
              <div className="pt-1">
                <button className="btn btn-primary" onClick={() => setTab('perms')}>
                  Next: Set Permissions →
                </button>
              </div>
            </div>
          )}
          {tab === 'perms' && (
            <div className="space-y-3">
              <p className="text-xs text-gray-500">Toggle the features this sub-admin can access. Disabling a feature hides it from their sidebar.</p>
              <PermissionGrid perms={perms} onChange={setPerms} />
            </div>
          )}
        </div>

        {/* Footer */}
        {(isEdit || tab === 'perms') && (
          <div className="flex justify-end gap-2 px-6 py-4 border-t border-gray-100">
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" onClick={handleSubmit} disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {saving ? 'Saving…' : isEdit ? 'Update Permissions' : 'Create Sub-Admin'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
SubAdminModal.propTypes = {
  existing: PropTypes.object,
  onSave:   PropTypes.func.isRequired,
  onClose:  PropTypes.func.isRequired,
  onToast:  PropTypes.func.isRequired,
};

// ─── Reset Password Modal ──────────────────────────────────────────────────────
function ResetPasswordModal({ subAdmin, onClose, onToast }) {
  const [pw, setPw]         = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!pw || pw.length < 8) { onToast('Password must be at least 8 characters', 'error'); return; }
    setSaving(true);
    try {
      await adminService.resetPassword(subAdmin._id || subAdmin.id, pw);
      onToast('Password reset successfully', 'success');
      onClose();
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to reset password', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-900">Reset Password — {subAdmin.name}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">✕</button>
        </div>
        <div>
          <label className="label">New Password</label>
          <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Min 8 characters" />
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
            {saving ? 'Resetting…' : 'Reset Password'}
          </button>
        </div>
      </div>
    </div>
  );
}
ResetPasswordModal.propTypes = {
  subAdmin: PropTypes.object.isRequired,
  onClose:  PropTypes.func.isRequired,
  onToast:  PropTypes.func.isRequired,
};

// ─── Team / Sub-Admins Tab ─────────────────────────────────────────────────────
function TeamTab({ onToast }) {
  const [list, setList]           = useState([]);
  const [loading, setLoading]     = useState(true);
  const [modal, setModal]         = useState(null); // null | 'create' | { type:'edit'|'reset', subAdmin }
  const [toggling, setToggling]   = useState({});
  const [deleting, setDeleting]   = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminService.listSubAdmins();
      setList(res?.data?.data || []);
    } catch { setList([]); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleToggle = async (sub) => {
    setToggling((p) => ({ ...p, [sub._id]: true }));
    try {
      await adminService.updateStatus(sub._id, !sub.isActive);
      setList((p) => p.map((u) => u._id === sub._id ? { ...u, isActive: !u.isActive } : u));
      onToast(`${sub.name} ${!sub.isActive ? 'activated' : 'deactivated'}`, 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to update status', 'error');
    } finally {
      setToggling((p) => ({ ...p, [sub._id]: false }));
    }
  };

  const handleDelete = async (sub) => {
    if (!window.confirm(`Delete sub-admin "${sub.name}"? This cannot be undone.`)) return;
    setDeleting((p) => ({ ...p, [sub._id]: true }));
    try {
      await adminService.deleteSubAdmin(sub._id);
      setList((p) => p.filter((u) => u._id !== sub._id));
      onToast('Sub-admin deleted', 'success');
    } catch (err) {
      onToast(err?.response?.data?.message || 'Failed to delete', 'error');
    } finally {
      setDeleting((p) => ({ ...p, [sub._id]: false }));
    }
  };

  const permSummary = (perms) => {
    if (!perms) return 'No permissions';
    const enabled = Object.entries(perms)
      .filter(([, v]) => typeof v === 'object' && Object.values(v).some(Boolean))
      .map(([k]) => k.charAt(0).toUpperCase() + k.slice(1));
    return enabled.length ? enabled.join(', ') : 'No access';
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-gray-800">Sub-Admin Accounts</h3>
          <p className="text-xs text-gray-500 mt-0.5">
            Sub-admins can only access features you explicitly allow.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setModal('create')}>
          <Plus className="w-4 h-4" /> Create Sub-Admin
        </button>
      </div>

      {loading ? (
        <div className="card p-10 flex items-center justify-center text-gray-400">
          <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading…
        </div>
      ) : list.length === 0 ? (
        <div className="card p-10 flex flex-col items-center text-gray-400">
          <Users size={32} className="opacity-30 mb-3" />
          <p className="text-sm font-medium">No sub-admins yet</p>
          <p className="text-xs mt-1">Click "Create Sub-Admin" to add one</p>
        </div>
      ) : (
        <div className="card divide-y divide-gray-100">
          {list.map((sub) => {
            const isDel = deleting[sub._id];
            const isTog = toggling[sub._id];
            return (
              <div key={sub._id} className="flex items-start gap-4 p-4">
                {/* Avatar */}
                <div className="w-9 h-9 rounded-full bg-indigo-100 flex items-center justify-center shrink-0 text-indigo-700 font-semibold text-sm">
                  {sub.name.charAt(0).toUpperCase()}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-gray-900">{sub.name}</span>
                    <span className={`badge ${sub.isActive ? 'badge-success' : 'badge-danger'} gap-1 text-[10px]`}>
                      {sub.isActive ? <CheckCircle className="w-2.5 h-2.5" /> : <XCircle className="w-2.5 h-2.5" />}
                      {sub.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500">{sub.email}</p>
                  <p className="text-xs text-gray-400 mt-1 flex items-start gap-1">
                    <Shield className="w-3 h-3 mt-0.5 shrink-0 text-gray-400" />
                    <span className="truncate">{permSummary(sub.permissions)}</span>
                  </p>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    className="btn btn-ghost btn-sm text-blue-600 hover:bg-blue-50"
                    title="Edit permissions"
                    onClick={() => setModal({ type: 'edit', subAdmin: sub })}
                  >
                    <Edit className="w-3.5 h-3.5" />
                  </button>
                  <button
                    className="btn btn-ghost btn-sm text-amber-600 hover:bg-amber-50"
                    title="Reset password"
                    onClick={() => setModal({ type: 'reset', subAdmin: sub })}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    className="btn btn-ghost btn-sm text-gray-600 hover:bg-gray-100"
                    title={sub.isActive ? 'Deactivate' : 'Activate'}
                    onClick={() => handleToggle(sub)}
                    disabled={isTog}
                  >
                    {isTog
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      : sub.isActive
                        ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                        : <XCircle className="w-3.5 h-3.5 text-gray-400" />}
                  </button>
                  <button
                    className="btn btn-ghost btn-sm text-red-500 hover:bg-red-50"
                    title="Delete"
                    onClick={() => handleDelete(sub)}
                    disabled={isDel}
                  >
                    {isDel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modals */}
      {modal === 'create' && (
        <SubAdminModal
          onSave={() => { setModal(null); load(); }}
          onClose={() => setModal(null)}
          onToast={onToast}
        />
      )}
      {modal?.type === 'edit' && (
        <SubAdminModal
          existing={modal.subAdmin}
          onSave={() => { setModal(null); load(); }}
          onClose={() => setModal(null)}
          onToast={onToast}
        />
      )}
      {modal?.type === 'reset' && (
        <ResetPasswordModal
          subAdmin={modal.subAdmin}
          onClose={() => setModal(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
TeamTab.propTypes = { onToast: PropTypes.func.isRequired };

// ─── Main Page ─────────────────────────────────────────────────────────────────
export default function SettingsPage() {
  const { user } = useAuthStore();
  const isAdmin   = user?.role === 'admin';

  const TABS = ALL_TABS.filter((t) => !t.adminOnly || isAdmin);
  const [activeTab, setActiveTab] = useState('profile');
  const [toast, setToast]         = useState(null);

  const showToast = useCallback((message, type) => {
    setToast({ message, type });
  }, []);

  return (
    <div className="page-container space-y-6">
      {/* Toast */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}

      {/* Header */}
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle">Manage your account, API keys, and platform preferences</p>
      </div>

      {/* Tab navigation */}
      <div className="flex gap-1 border-b border-gray-200 overflow-x-auto">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px whitespace-nowrap
              ${activeTab === tab.id
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div>
        {activeTab === 'profile'      && <ProfileTab        onToast={showToast} />}
        {activeTab === 'apikeys'      && <APIKeysTab        onToast={showToast} />}
        {activeTab === 'platforms'    && <PlatformLoginsTab onToast={showToast} />}
        {activeTab === 'ecomsessions' && <EcomSessionsTab   onToast={showToast} />}
        {activeTab === 'limits'       && <RateLimitsTab     onToast={showToast} />}
        {activeTab === 'blocklist'    && <BlocklistTab      onToast={showToast} />}
        {activeTab === 'team'         && <TeamTab           onToast={showToast} />}
      </div>
    </div>
  );
}
