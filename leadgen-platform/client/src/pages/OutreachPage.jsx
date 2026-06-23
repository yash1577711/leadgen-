import { useState, useEffect, useCallback } from 'react';
import PropTypes from 'prop-types';
import {
  MessageSquare, Send, Zap, Users, Mail, Phone,
  CheckCircle, XCircle, Clock, AlertCircle, Loader2,
  Plus, Trash2, Edit3, Eye, ChevronDown, BookOpen, Save, X,
} from 'lucide-react';
import OutreachService from '../services/outreach.service';
import CampaignsService from '../services/campaigns.service';

// ─── Constants ────────────────────────────────────────────────────────────────
const CATEGORIES = [
  'Restaurant', 'Hotel', 'Gym', 'Salon', 'Clinic', 'Real Estate',
  'Retail', 'Coaching', 'Event Management', 'Printing', 'Logistics',
  'IT Services', 'Architect', 'Interior Design',
];

const CHANNELS = [
  { id: 'whatsapp', label: 'WhatsApp', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'sms',      label: 'SMS',      icon: <Phone className="w-4 h-4" /> },
  { id: 'email',    label: 'Email',    icon: <Mail className="w-4 h-4" /> },
];

const CHANNEL_OPTS = ['sms', 'email', 'whatsapp', 'all'];

// ─── Wati Status Card ──────────────────────────────────────────────────────────
function WatiStatusCard() {
  const [status, setStatus]     = useState(null);
  const [testing, setTesting]   = useState(false);
  const [testResult, setTestResult] = useState(null); // { ok, error, hint, note }

  const [templates, setTemplates]           = useState([]);
  const [activeTemplate, setActiveTemplate]  = useState(null);
  const [selected, setSelected]              = useState('');
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templatesError, setTemplatesError]  = useState('');
  const [saving, setSaving]                  = useState(false);
  const [saveMsg, setSaveMsg]                = useState(null); // { ok, text }

  const refreshStatus = useCallback(() => {
    OutreachService.getWhatsAppStatus()
      .then((d) => {
        setStatus(d?.status || 'not_configured');
        setActiveTemplate(d?.activeTemplate || null);
      })
      .catch(() => setStatus('not_configured'));
  }, []);

  const loadTemplates = useCallback(() => {
    setLoadingTemplates(true);
    setTemplatesError('');
    OutreachService.getWhatsAppTemplates()
      .then((d) => {
        setTemplates(d?.templates || []);
        setActiveTemplate(d?.activeTemplate || null);
        setSelected(d?.activeTemplate || '');
      })
      .catch((err) => setTemplatesError(err?.response?.data?.message || err.message || 'Could not load templates — check your Wati credentials'))
      .finally(() => setLoadingTemplates(false));
  }, []);

  useEffect(() => { refreshStatus(); loadTemplates(); }, [refreshStatus, loadTemplates]);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await OutreachService.testWhatsApp();
      // res = { success, data: { ok, error?, hint?, note? } }
      setTestResult(res?.data || { ok: false, error: 'No response from server' });
    } catch (err) {
      setTestResult({ ok: false, error: err?.response?.data?.message || err.message || 'Request failed' });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!selected) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      await OutreachService.setActiveWhatsAppTemplate(selected);
      setSaveMsg({ ok: true, text: `Active template set to "${selected}" — takes effect immediately, no restart needed.` });
      refreshStatus();
    } catch (err) {
      setSaveMsg({ ok: false, text: err?.response?.data?.message || err.message || 'Failed to save' });
    } finally {
      setSaving(false);
    }
  };

  const configured = status === 'configured';
  const selectedTemplate = templates.find((t) => t.name === selected);

  return (
    <div className="card">
      <div className="card-header flex items-center justify-between">
        <h2 className="section-title flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-green-600" />
          WhatsApp (Wati)
        </h2>
        <span className={`badge ${configured ? 'badge-success' : 'badge-danger'} gap-1`}>
          {configured ? <CheckCircle className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
          {configured ? 'Configured' : 'Not Configured'}
        </span>
      </div>
      <div className="card-body space-y-3">
        {configured ? (
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-gray-700">Wati HTTP API is active.</p>
              <p className="text-xs text-gray-400 mt-1">No QR scan needed — messages go via Wati's template message API.</p>
            </div>
            <button className="btn btn-outline btn-sm shrink-0" onClick={handleTest} disabled={testing}>
              {testing ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Test Connection'}
            </button>
          </div>
        ) : (
          <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800">
            <p className="font-medium mb-1">Setup required</p>
            <p>Add <code className="bg-yellow-100 px-1 rounded">WATI_API_ENDPOINT</code> and <code className="bg-yellow-100 px-1 rounded">WATI_ACCESS_TOKEN</code> to <code>server/.env</code>, then pick a template below.</p>
            <p className="mt-1 text-xs">Get these from your <strong>Wati dashboard → API Docs</strong></p>
          </div>
        )}

        {/* Test result — detailed feedback */}
        {testResult && (
          <div className={`p-3 rounded-lg border text-sm ${testResult.ok ? 'bg-green-50 border-green-200 text-green-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
            <p className="font-medium flex items-center gap-1.5">
              {testResult.ok
                ? <><CheckCircle className="w-3.5 h-3.5" /> Access token and template are valid</>
                : <><XCircle className="w-3.5 h-3.5" /> {testResult.error}</>}
            </p>
            {testResult.ok && testResult.note && (
              <p className="text-xs mt-1 opacity-80">Note: {testResult.note}</p>
            )}
            {!testResult.ok && testResult.hint && (
              <p className="text-xs mt-1 opacity-90">💡 {testResult.hint}</p>
            )}
          </div>
        )}

        {/* Template selector — pick which Wati template is used for outbound sends */}
        <div className="pt-2 border-t border-gray-100">
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-medium text-gray-700">Active WhatsApp template</p>
            <button className="text-xs text-blue-600 hover:underline" onClick={loadTemplates} disabled={loadingTemplates}>
              {loadingTemplates ? 'Refreshing…' : 'Refresh list'}
            </button>
          </div>

          {activeTemplate && (
            <p className="text-xs text-gray-500 mb-2">Currently active: <code className="bg-gray-100 px-1 rounded">{activeTemplate}</code></p>
          )}

          {templatesError ? (
            <p className="text-xs text-red-600">{templatesError}</p>
          ) : (
            <div className="flex items-center gap-2">
              <select
                className="input input-sm flex-1"
                value={selected}
                onChange={(e) => { setSelected(e.target.value); setSaveMsg(null); }}
                disabled={loadingTemplates || templates.length === 0}
              >
                <option value="">{loadingTemplates ? 'Loading…' : 'Select a template…'}</option>
                {templates.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} — {t.status}{t.paramCount > 0 ? ` (${t.paramCount} var)` : ' (no vars)'}
                  </option>
                ))}
              </select>
              <button
                className="btn btn-primary btn-sm shrink-0"
                onClick={handleSaveTemplate}
                disabled={!selected || selected === activeTemplate || saving}
              >
                {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Use this'}
              </button>
            </div>
          )}

          {selectedTemplate && selectedTemplate.status !== 'APPROVED' && (
            <p className="text-xs text-amber-600 mt-1.5">
              ⚠️ This template is <strong>{selectedTemplate.status}</strong> — Meta hasn't approved it yet, sends will fail until it is.
            </p>
          )}
          {selectedTemplate && selectedTemplate.paramCount === 0 && (
            <p className="text-xs text-amber-600 mt-1.5">
              ⚠️ This template has no variables — every lead will get the exact same fixed text, no personalization.
            </p>
          )}

          {saveMsg && (
            <p className={`text-xs mt-1.5 ${saveMsg.ok ? 'text-green-600' : 'text-red-600'}`}>{saveMsg.text}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Template Modal ────────────────────────────────────────────────────────────
function TemplateModal({ template = null, onSave, onClose }) {
  const isEdit = !!template;
  const [form, setForm] = useState({
    name:              template?.name              || '',
    description:       template?.description       || '',
    channel:           template?.channel           || 'all',
    body:              template?.body              || '',
    subject:           template?.subject           || '',
    useAI:             template?.useAI             ?? false,
    systemInstruction: template?.systemInstruction || '',
    trainingExamples:  template?.trainingExamples  || [],
    isDefault:         template?.isDefault         ?? false,
    isActive:          template?.isActive          ?? true,
  });
  const [saving, setSaving]   = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);

  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const addExample = () =>
    setForm((p) => ({ ...p, trainingExamples: [...p.trainingExamples, { context: '', message: '' }] }));

  const removeExample = (i) =>
    setForm((p) => ({ ...p, trainingExamples: p.trainingExamples.filter((_, j) => j !== i) }));

  const setExample = (i, k, v) =>
    setForm((p) => {
      const ex = [...p.trainingExamples];
      ex[i] = { ...ex[i], [k]: v };
      return { ...p, trainingExamples: ex };
    });

  const handlePreview = async () => {
    setPreviewing(true);
    try {
      const res = await OutreachService.previewTemplate({
        templateId: template?._id || null,
        channel: form.channel === 'all' ? 'whatsapp' : form.channel,
        lead: { businessName: 'Royal Tandoor Restaurant', city: 'Mumbai', category: 'Restaurant' },
      });
      setPreview(res);
    } catch (err) {
      setPreview({ message: 'Preview error: ' + (err?.response?.data?.message || err.message) });
    } finally {
      setPreviewing(false);
    }
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.body.trim()) return;
    setSaving(true);
    try {
      await onSave(form, template?._id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h3 className="font-semibold text-gray-900">
            {isEdit ? 'Edit Template' : 'Create Message Template'}
          </h3>
          <button onClick={onClose} className="btn btn-ghost p-1.5"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-6 space-y-5">
          {/* Name + channel row */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Template Name *</label>
              <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Gym Owners Intro" />
            </div>
            <div>
              <label className="label">Channel</label>
              <select className="input" value={form.channel} onChange={(e) => set('channel', e.target.value)}>
                {CHANNEL_OPTS.map((c) => <option key={c} value={c}>{c === 'all' ? 'All channels' : c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
              </select>
            </div>
          </div>

          {/* Mode toggle */}
          <div>
            <label className="label">Message Mode</label>
            <div className="flex gap-2 p-1 bg-gray-100 rounded-xl w-fit">
              <button
                type="button"
                onClick={() => set('useAI', false)}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all ${!form.useAI ? 'bg-white shadow text-blue-700' : 'text-gray-500'}`}
              >
                Direct Template
              </button>
              <button
                type="button"
                onClick={() => set('useAI', true)}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all ${form.useAI ? 'bg-white shadow text-blue-700' : 'text-gray-500'}`}
              >
                AI with Training
              </button>
            </div>
            <p className="text-xs text-gray-400 mt-1">
              {form.useAI
                ? 'AI generates messages in the style of your training examples below'
                : 'Fills {variable} placeholders directly — no AI call needed'}
            </p>
          </div>

          {/* Email subject */}
          {(form.channel === 'email' || form.channel === 'all') && (
            <div>
              <label className="label">Email Subject (use {'{variables}'})</label>
              <input className="input" value={form.subject} onChange={(e) => set('subject', e.target.value)} placeholder="Grow {businessName} with smarter outreach" />
            </div>
          )}

          {/* Body */}
          <div>
            <label className="label">
              {form.useAI ? 'Style Instruction / Persona (optional)' : 'Message Body *'}
            </label>
            <textarea
              className="input min-h-[130px] resize-none font-mono text-sm"
              value={form.body}
              onChange={(e) => set('body', e.target.value)}
              placeholder={form.useAI
                ? 'Write in Hinglish, casual tone, max 4 lines, always end with a question…'
                : 'Hi {ownerName}! We found {businessName} in {city} and wanted to reach out…'}
            />
            {!form.useAI && (
              <p className="text-xs text-gray-400 mt-1">
                Variables: <code className="bg-gray-100 px-1 rounded">{'{businessName}'}</code>{' '}
                <code className="bg-gray-100 px-1 rounded">{'{ownerName}'}</code>{' '}
                <code className="bg-gray-100 px-1 rounded">{'{city}'}</code>{' '}
                <code className="bg-gray-100 px-1 rounded">{'{category}'}</code>
              </p>
            )}
          </div>

          {/* Training examples (AI mode only) */}
          {form.useAI && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="label mb-0">Training Examples ({form.trainingExamples.length}/10)</label>
                <button
                  type="button"
                  className="btn btn-outline btn-sm text-xs"
                  onClick={addExample}
                  disabled={form.trainingExamples.length >= 10}
                >
                  <Plus className="w-3 h-3" /> Add Example
                </button>
              </div>
              <p className="text-xs text-gray-400 mb-3">
                Each example teaches the AI what a perfect message looks like for that business type. More examples = better results.
              </p>
              <div className="space-y-3 max-h-64 overflow-y-auto">
                {form.trainingExamples.map((ex, i) => (
                  <div key={i} className="border border-gray-200 rounded-lg p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-gray-600">Example {i + 1}</span>
                      <button type="button" onClick={() => removeExample(i)} className="btn btn-ghost p-1 text-red-400">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <input
                      className="input text-sm"
                      value={ex.context}
                      onChange={(e) => setExample(i, 'context', e.target.value)}
                      placeholder="Business type (e.g. gym in Delhi, restaurant owner)"
                    />
                    <textarea
                      className="input text-sm min-h-[80px] resize-none"
                      value={ex.message}
                      onChange={(e) => setExample(i, 'message', e.target.value)}
                      placeholder="Write the ideal message for this business type…"
                    />
                  </div>
                ))}
                {form.trainingExamples.length === 0 && (
                  <p className="text-sm text-gray-400 italic text-center py-4">
                    No examples yet. Add at least 2–3 for best results.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Preview */}
          {preview && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
              <p className="text-xs font-semibold text-blue-700 mb-1">Preview (Royal Tandoor Restaurant, Mumbai)</p>
              {preview.subject && <p className="text-xs text-gray-500 mb-1">Subject: {preview.subject}</p>}
              <p className="text-sm text-gray-800 whitespace-pre-wrap">{preview.message}</p>
            </div>
          )}

          {/* Options row */}
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
              <input type="checkbox" checked={form.isDefault} onChange={(e) => set('isDefault', e.target.checked)} />
              Set as default for this channel
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100 bg-gray-50 rounded-b-2xl">
          <button
            className="btn btn-outline btn-sm text-xs gap-1"
            onClick={handlePreview}
            disabled={previewing || !form.body.trim()}
          >
            {previewing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Eye className="w-3 h-3" />}
            Preview
          </button>
          <div className="flex gap-2">
            <button className="btn btn-outline" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" onClick={handleSave} disabled={saving || !form.name.trim() || !form.body.trim()}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {isEdit ? 'Update' : 'Create'} Template
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
TemplateModal.propTypes = {
  template: PropTypes.object,
  onSave:   PropTypes.func.isRequired,
  onClose:  PropTypes.func.isRequired,
};

// ─── Templates Section ─────────────────────────────────────────────────────────
function TemplatesSection() {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading]     = useState(true);
  const [modal, setModal]         = useState(null); // null | 'create' | template-object

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await OutreachService.getTemplates();
      setTemplates(data || []);
    } catch { setTemplates([]); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSave = async (data, id) => {
    if (id) {
      await OutreachService.updateTemplate(id, data);
    } else {
      await OutreachService.createTemplate(data);
    }
    await load();
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this template?')) return;
    await OutreachService.deleteTemplate(id);
    await load();
  };

  const channelColor = {
    sms:      'badge-primary',
    email:    'badge-warning',
    whatsapp: 'badge-success',
    all:      'badge-muted',
  };

  return (
    <div className="card">
      <div className="card-header flex items-center justify-between">
        <h2 className="section-title flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-indigo-600" />
          Message Templates
        </h2>
        <button className="btn btn-primary btn-sm" onClick={() => setModal('create')}>
          <Plus className="w-4 h-4" /> New Template
        </button>
      </div>

      <div className="card-body p-0">
        {/* Explanation */}
        <div className="px-5 pt-4 pb-3 bg-indigo-50 border-b border-indigo-100">
          <p className="text-sm text-indigo-800">
            <strong>Direct Template</strong> — write message with <code className="bg-indigo-100 px-1 rounded">{'{businessName}'}</code> variables, filled from lead data. No AI needed.
            <span className="mx-2 text-indigo-300">|</span>
            <strong>AI with Training</strong> — give example messages, AI generates new ones in that exact style and tone.
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-10 text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading…
          </div>
        ) : templates.length === 0 ? (
          <div className="text-center py-12 text-gray-400">
            <BookOpen className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm font-medium">No templates yet</p>
            <p className="text-xs mt-1">Create your first template to customise how messages are generated</p>
            <button className="btn btn-primary mt-4 btn-sm" onClick={() => setModal('create')}>
              <Plus className="w-4 h-4" /> Create First Template
            </button>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {templates.map((t) => (
              <div key={t._id} className="flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors">
                <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5 text-indigo-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-gray-900 truncate">{t.name}</p>
                    {t.isDefault && <span className="badge badge-primary text-xs">Default</span>}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className={`badge ${channelColor[t.channel] || 'badge-muted'} text-xs`}>{t.channel}</span>
                    <span className="badge badge-muted text-xs">{t.useAI ? `AI (${t.trainingExamples?.length || 0} examples)` : 'Direct'}</span>
                    {t.description && <span className="text-xs text-gray-400 truncate">{t.description}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button className="btn btn-ghost p-1.5 text-gray-400 hover:text-blue-600" onClick={() => setModal(t)}>
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button className="btn btn-ghost p-1.5 text-gray-400 hover:text-red-500" onClick={() => handleDelete(t._id)}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {modal && (
        <TemplateModal
          template={modal === 'create' ? null : modal}
          onSave={handleSave}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

// ─── Campaign Builder ──────────────────────────────────────────────────────────
function CampaignBuilder({ onLaunch, launching }) {
  const [category, setCategory]     = useState('');
  const [selectedChannels, setSelectedChannels] = useState(['whatsapp']);
  const [mode, setMode]             = useState('ai');  // 'ai' | 'template' | 'manual'
  const [templates, setTemplates]   = useState([]);
  const [templateId, setTemplateId] = useState('');
  const [manualMsg, setManualMsg]   = useState('');

  useEffect(() => {
    OutreachService.getTemplates()
      .then((t) => setTemplates(t || []))
      .catch(() => setTemplates([]));
  }, []);

  const toggleChannel = (id) => {
    setSelectedChannels((p) => p.includes(id) ? p.filter((c) => c !== id) : [...p, id]);
  };

  const handleLaunch = () => {
    onLaunch({
      category,
      channels: selectedChannels,
      mode,
      templateId: mode === 'template' ? templateId : undefined,
      message:    mode === 'manual' ? manualMsg : undefined,
    });
  };

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="section-title flex items-center gap-2">
          <Users className="w-4 h-4 text-indigo-600" />
          Campaign Builder
        </h2>
      </div>
      <div className="card-body space-y-5">
        {/* Category */}
        <div>
          <label className="label">Target Category</label>
          <div className="relative">
            <select className="input appearance-none pr-8" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">— Select category —</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-gray-400 pointer-events-none" />
          </div>
        </div>

        {/* Channels */}
        <div>
          <label className="label">Channels</label>
          <div className="flex flex-wrap gap-2">
            {CHANNELS.map((ch) => (
              <button key={ch.id} type="button" onClick={() => toggleChannel(ch.id)}
                className={`btn text-sm ${selectedChannels.includes(ch.id) ? 'btn-primary' : 'btn-outline'}`}>
                {ch.icon} {ch.label}
              </button>
            ))}
          </div>
        </div>

        {/* Message mode */}
        <div>
          <label className="label">Message Source</label>
          <div className="flex gap-1 p-1 bg-gray-100 rounded-xl">
            {[
              { id: 'ai',       label: 'AI Auto-generate',  icon: <Zap className="w-3 h-3" /> },
              { id: 'template', label: 'Use Template',      icon: <BookOpen className="w-3 h-3" /> },
              { id: 'manual',   label: 'Write Custom',      icon: <Edit3 className="w-3 h-3" /> },
            ].map((m) => (
              <button key={m.id} type="button" onClick={() => setMode(m.id)}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${mode === m.id ? 'bg-white shadow text-blue-700' : 'text-gray-500'}`}>
                {m.icon} {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Template picker */}
        {mode === 'template' && (
          <div>
            <label className="label">Select Template</label>
            {templates.length === 0 ? (
              <p className="text-sm text-gray-400 italic">No templates yet — create one in the Templates section above.</p>
            ) : (
              <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">— Choose a template —</option>
                {templates.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.name} ({t.channel}) {t.useAI ? '— AI' : '— Direct'}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Manual message */}
        {mode === 'manual' && (
          <div>
            <label className="label">Message Text</label>
            <textarea
              className="input min-h-[110px] resize-none"
              placeholder="Hi {businessName}! We found your business in {city} and wanted to reach out…"
              value={manualMsg}
              onChange={(e) => setManualMsg(e.target.value)}
            />
            <p className="text-xs text-gray-400 mt-1">Variables: {'{businessName}'}, {'{ownerName}'}, {'{city}'}, {'{category}'}</p>
          </div>
        )}

        {mode === 'ai' && (
          <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-xs text-yellow-800">
            <Zap className="w-3.5 h-3.5 inline mr-1 text-yellow-500" />
            Claude AI will generate a personalised message for each lead based on their business details.
            Set a default template to control the style — or leave it for the built-in prompt.
          </div>
        )}

        {/* Launch */}
        <button
          className="btn btn-primary w-full"
          disabled={!category || selectedChannels.length === 0 || launching ||
            (mode === 'template' && !templateId) ||
            (mode === 'manual' && !manualMsg.trim())}
          onClick={handleLaunch}
        >
          {launching ? <><Loader2 className="w-4 h-4 animate-spin" /> Launching…</> : <><Send className="w-4 h-4" /> Launch Campaign</>}
        </button>
      </div>
    </div>
  );
}
CampaignBuilder.propTypes = {
  onLaunch:  PropTypes.func.isRequired,
  launching: PropTypes.bool.isRequired,
};

// ─── Outreach Stats ────────────────────────────────────────────────────────────
function OutreachStats() {
  const rows = [
    { channel: 'WhatsApp', icon: <MessageSquare className="w-5 h-5 text-green-600" />,  bg: 'bg-green-50  border-green-200',  text: 'text-green-700'  },
    { channel: 'SMS',      icon: <Phone className="w-5 h-5 text-blue-600" />,           bg: 'bg-blue-50   border-blue-200',   text: 'text-blue-700'   },
    { channel: 'Email',    icon: <Mail className="w-5 h-5 text-purple-600" />,          bg: 'bg-purple-50 border-purple-200', text: 'text-purple-700' },
  ];
  return (
    <div className="card">
      <div className="card-header"><h2 className="section-title">Outreach Stats by Channel</h2></div>
      <div className="card-body grid grid-cols-1 sm:grid-cols-3 gap-4">
        {rows.map((c) => (
          <div key={c.channel} className={`rounded-xl border p-4 ${c.bg}`}>
            <div className="flex items-center gap-2 mb-3">{c.icon}<span className={`font-semibold ${c.text}`}>{c.channel}</span></div>
            <div className="space-y-1 text-sm">
              {['Sent', 'Delivered', 'Responded'].map((k) => (
                <div key={k} className="flex justify-between">
                  <span className="text-gray-500">{k}</span>
                  <span className="font-medium">—</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Bulk Outreach Panel ─────────────────────────────────────────────────────────
// Lets the user pick WHICH accumulated leads to send outreach to, without
// creating a new campaign each time — e.g. after leaving the scraper running
// overnight, log back in and send to "Today" or "Last 200" or one specific
// platform's leads with a couple of clicks.
const SCOPE_OPTS = [
  { id: 'today', label: 'Today (and anything new today)' },
  { id: 'all',   label: 'All time' },
];
const LIMIT_OPTS = [
  { id: '',    label: 'All matching' },
  { id: '100', label: 'Last 100' },
  { id: '200', label: 'Last 200' },
  { id: '500', label: 'Last 500' },
];
const SOURCE_OPTS = [
  { id: '',         label: 'All platforms' },
  { id: 'amazon',   label: 'Amazon only' },
  { id: 'flipkart', label: 'Flipkart only' },
  { id: 'meesho',   label: 'Meesho only' },
];

function BulkOutreachPanel({ onResult }) {
  const [scope, setScope]   = useState('today');
  const [limit, setLimit]   = useState('');
  const [source, setSource] = useState('');
  const [sending, setSending] = useState(false);

  // Custom message state
  const [msgMode, setMsgMode]             = useState('auto');   // 'auto' | 'custom'
  const [customChannel, setCustomChannel] = useState('email');
  const [customSubject, setCustomSubject] = useState('');
  const [customMsg, setCustomMsg]         = useState('');

  const buildFilters = () => {
    const filters = { scope };
    if (limit)  filters.limit  = Number(limit);
    if (source) filters.source = source;
    filters.status = 'new';
    return filters;
  };

  const handleSend = async () => {
    setSending(true);
    try {
      const campaigns = await CampaignsService.list();
      const list = campaigns?.campaigns || campaigns || [];
      let active = list.find((c) => c.status === 'active');

      if (!active) {
        if (msgMode === 'auto') {
          onResult({ success: false, error: 'No active campaign — create one in Campaign Builder below first.' });
          return;
        }
        // Auto-create a placeholder campaign so we have a valid campaignId
        const created = await CampaignsService.create({
          name:             `Custom Blast ${new Date().toLocaleDateString('en-IN')}`,
          channels:         [customChannel],
          messageTemplate:  customMsg,
          useAI:            false,
          status:           'active',
          targetCategories: [],
        });
        active = created?.data?.campaign || created?.data || created;
      }

      const payload = {
        campaignId: active._id,
        filters:    buildFilters(),
      };

      if (msgMode === 'custom' && customMsg.trim()) {
        payload.message  = customMsg.trim();
        payload.channels = [customChannel];
        if (customChannel === 'email' && customSubject.trim()) {
          payload.subject = customSubject.trim();
        }
      }

      const res = await OutreachService.createCampaign(payload);
      onResult({ success: true, queued: res?.data?.queued ?? 0, total: res?.data?.total ?? 0, skipped: res?.data?.skipped ?? 0 });
    } catch (err) {
      onResult({ success: false, error: err?.response?.data?.message || err.message });
    } finally {
      setSending(false);
    }
  };

  const canSend = msgMode === 'auto' || (msgMode === 'custom' && customMsg.trim().length > 0);

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="section-title flex items-center gap-2">
          <Zap className="w-4 h-4 text-blue-600" />
          Bulk Outreach — pick which leads to send to
        </h2>
      </div>
      <div className="card-body space-y-4">
        <p className="text-xs text-gray-500">
          Only sends to leads not yet contacted (status: new) — won&apos;t re-send to leads already reached.
        </p>

        {/* Lead filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">When</label>
            <select className="input input-sm w-full" value={scope} onChange={(e) => setScope(e.target.value)}>
              {SCOPE_OPTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">How many</label>
            <select className="input input-sm w-full" value={limit} onChange={(e) => setLimit(e.target.value)}>
              {LIMIT_OPTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Platform</label>
            <select className="input input-sm w-full" value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCE_OPTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
        </div>

        {/* Message mode toggle */}
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-2">Message</label>
          <div className="flex gap-1 p-1 bg-gray-100 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setMsgMode('auto')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${msgMode === 'auto' ? 'bg-white shadow text-blue-700' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <Zap className="w-3 h-3" /> AI / Campaign
            </button>
            <button
              type="button"
              onClick={() => setMsgMode('custom')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${msgMode === 'custom' ? 'bg-white shadow text-blue-700' : 'text-gray-500 hover:text-gray-700'}`}
            >
              <Edit3 className="w-3 h-3" /> Custom Message
            </button>
          </div>
          {msgMode === 'auto' && (
            <p className="text-xs text-gray-400 mt-1.5">
              Uses your active campaign&apos;s message template / AI settings.
            </p>
          )}
        </div>

        {/* Custom message composer */}
        {msgMode === 'custom' && (
          <div className="space-y-3 border border-blue-100 rounded-xl p-4 bg-blue-50/30">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Channel</label>
              <select
                className="input input-sm"
                value={customChannel}
                onChange={(e) => setCustomChannel(e.target.value)}
              >
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="sms">SMS</option>
              </select>
            </div>

            {customChannel === 'email' && (
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Email Subject</label>
                <input
                  className="input input-sm w-full"
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  placeholder="e.g. Partnership opportunity for {businessName}"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Message *</label>
              <textarea
                className="input w-full min-h-[120px] resize-none text-sm font-mono"
                value={customMsg}
                onChange={(e) => setCustomMsg(e.target.value)}
                placeholder={customChannel === 'email'
                  ? 'Hi {businessName},\n\nI came across your business in {city} and wanted to reach out…\n\nBest regards,\nYour Name'
                  : 'Hi {businessName}! I saw your business in {city}…'}
              />
              <p className="text-xs text-gray-400 mt-1">
                Variables:{' '}
                <code className="bg-gray-100 px-1 rounded">{'{businessName}'}</code>{' '}
                <code className="bg-gray-100 px-1 rounded">{'{ownerName}'}</code>{' '}
                <code className="bg-gray-100 px-1 rounded">{'{city}'}</code>{' '}
                <code className="bg-gray-100 px-1 rounded">{'{category}'}</code>
                {' '}— replaced per lead automatically.
              </p>
            </div>
          </div>
        )}

        <button className="btn btn-primary btn-sm" onClick={handleSend} disabled={sending || !canSend}>
          {sending
            ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Sending…</>
            : <><Send className="w-3.5 h-3.5" /> Start Outreach</>}
        </button>
      </div>
    </div>
  );
}
BulkOutreachPanel.propTypes = {
  onResult: PropTypes.func.isRequired,
};

// ─── Launch Result Banner ──────────────────────────────────────────────────────
function LaunchBanner({ result, onDismiss }) {
  if (!result) return null;
  return (
    <div className={`flex items-start gap-3 p-4 rounded-xl border ${result.success ? 'bg-green-50 border-green-200 text-green-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
      {result.success ? <CheckCircle className="w-5 h-5 shrink-0 mt-0.5" /> : <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />}
      <div className="flex-1">
        {result.success
          ? (
            <p className="font-medium">
              {result.queued} message{result.queued !== 1 ? 's' : ''} queued
              {typeof result.total === 'number' ? ` out of ${result.total} matching lead${result.total !== 1 ? 's' : ''}` : ''}
              {result.skipped ? ` (${result.skipped} skipped — score too low)` : ''}.
            </p>
          )
          : <p className="font-medium">Launch failed: {result.error}</p>}
      </div>
      <button className="btn btn-ghost p-1" onClick={onDismiss}><XCircle className="w-4 h-4" /></button>
    </div>
  );
}
LaunchBanner.propTypes = {
  result:    PropTypes.shape({ success: PropTypes.bool, queued: PropTypes.number, error: PropTypes.string }),
  onDismiss: PropTypes.func.isRequired,
};

// ─── Main Page ─────────────────────────────────────────────────────────────────
export default function OutreachPage() {
  const [launching, setLaunching]       = useState(false);
  const [launchResult, setLaunchResult] = useState(null);
  const [queueStats, setQueueStats]     = useState(null);

  // Poll queue stats every 10 s
  useEffect(() => {
    const fetch = () => OutreachService.getQueueStats().then(setQueueStats).catch(() => {});
    fetch();
    const interval = setInterval(fetch, 10_000);
    return () => clearInterval(interval);
  }, []);

  const handleLaunch = async ({ category, channels, mode, templateId, message }) => {
    setLaunching(true);
    setLaunchResult(null);
    try {
      const campaign = await CampaignsService.create({
        name:             `${category} Outreach ${new Date().toLocaleDateString('en-IN')}`,
        channels,
        messageTemplate:  mode === 'manual' ? message : undefined,
        targetCategories: category ? [category] : [],
        useAI:            mode === 'ai',
        status:           'active',
      });
      const cId = campaign?.data?.campaign?._id || campaign?.data?._id;
      if (!cId) throw new Error('Campaign creation failed');

      const res = await OutreachService.createCampaign({
        campaignId: cId,
        filters:    { category },
      });
      setLaunchResult({ success: true, queued: res?.data?.queued ?? 0 });
      // Refresh queue stats after launch
      OutreachService.getQueueStats().then(setQueueStats).catch(() => {});
    } catch (err) {
      setLaunchResult({ success: false, error: err?.response?.data?.message || err.message });
    } finally {
      setLaunching(false);
    }
  };

  const qActive       = queueStats?.active        ?? 0;
  const qPending      = queueStats?.pending       ?? 0;
  const totalSent     = queueStats?.totalSent     ?? null;
  const totalFailed   = queueStats?.totalFailed   ?? 0;
  const totalAttempted = queueStats?.totalAttempted ?? null;

  return (
    <div className="page-container space-y-6">
      <div>
        <h1 className="page-title">Outreach</h1>
        <p className="page-subtitle">Manage WhatsApp, SMS & Email campaigns</p>
      </div>

      <LaunchBanner result={launchResult} onDismiss={() => setLaunchResult(null)} />

      {/* Outreach stats row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Total sent */}
        <div className="card p-5 flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-green-600 flex items-center justify-center shadow-sm flex-shrink-0">
            <CheckCircle className="w-6 h-6 text-white" />
          </div>
          <div>
            <p className="text-2xl font-bold text-gray-900">
              {totalSent === null ? '…' : totalSent.toLocaleString()}
            </p>
            <p className="text-sm text-gray-500">Messages sent</p>
          </div>
        </div>

        {/* Live queue */}
        <div className="card p-5 flex items-center gap-4">
          <div className={`w-12 h-12 rounded-xl flex items-center justify-center shadow-sm flex-shrink-0 ${qActive > 0 ? 'bg-blue-600' : 'bg-gray-400'}`}>
            <Send className="w-6 h-6 text-white" />
          </div>
          <div>
            <p className="text-2xl font-bold text-gray-900">
              {queueStats === null ? '…' : qPending}
            </p>
            <p className="text-sm text-gray-500">In queue now</p>
            {qActive > 0 && (
              <p className="text-xs text-blue-600 mt-0.5 font-medium">{qActive} sending…</p>
            )}
          </div>
          <div className="ml-auto">
            <span className={`badge gap-1.5 ${qActive > 0 ? 'badge-primary' : 'badge-muted'}`}>
              <Clock className="w-3 h-3" /> {qActive > 0 ? 'Live' : 'Idle'}
            </span>
          </div>
        </div>

        {/* Failed */}
        <div className="card p-5 flex items-center gap-4">
          <div className={`w-12 h-12 rounded-xl flex items-center justify-center shadow-sm flex-shrink-0 ${totalFailed > 0 ? 'bg-red-500' : 'bg-gray-400'}`}>
            <XCircle className="w-6 h-6 text-white" />
          </div>
          <div>
            <p className={`text-2xl font-bold ${totalFailed > 0 ? 'text-red-600' : 'text-gray-900'}`}>
              {totalAttempted === null ? '…' : totalFailed.toLocaleString()}
            </p>
            <p className="text-sm text-gray-500">Failed</p>
            {totalAttempted !== null && totalAttempted > 0 && (
              <p className="text-xs text-gray-400 mt-0.5">
                {Math.round((totalFailed / totalAttempted) * 100)}% fail rate
              </p>
            )}
          </div>
        </div>
      </div>

      {/* WhatsApp status */}
      <WatiStatusCard />

      {/* Bulk Outreach — pick which accumulated leads to send to */}
      <BulkOutreachPanel onResult={setLaunchResult} />

      {/* Templates (training) */}
      <TemplatesSection />

      {/* Campaign Builder */}
      <CampaignBuilder onLaunch={handleLaunch} launching={launching} />

      {/* Stats */}
      <OutreachStats />
    </div>
  );
}
