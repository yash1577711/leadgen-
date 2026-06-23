import api from './api';

const OutreachService = {
  sendSingle: async (data) => {
    const response = await api.post('/outreach/send-single', data);
    return response.data;
  },

  createCampaign: async (data) => {
    const response = await api.post('/outreach/campaign', data);
    return response.data;
  },

  getLogs: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const response = await api.get(`/outreach/logs${query ? `?${query}` : ''}`);
    return response.data;
  },

  getQueueStats: async () => {
    const response = await api.get('/outreach/queue-stats');
    return response.data?.data || {
      waiting: 0, active: 0, failed: 0, delayed: 0, pending: 0,
      totalSent: 0, totalFailed: 0, totalPending: 0, totalAttempted: 0,
    };
  },

  getWhatsAppStatus: async () => {
    const response = await api.get('/outreach/whatsapp/status');
    return response.data?.data || response.data;
  },

  testWhatsApp: async () => {
    const response = await api.post('/outreach/whatsapp/test');
    return response.data;
  },

  getWhatsAppTemplates: async () => {
    const response = await api.get('/outreach/whatsapp/templates');
    return response.data?.data || { templates: [], activeTemplate: null };
  },

  setActiveWhatsAppTemplate: async (templateName) => {
    const response = await api.put('/outreach/whatsapp/active-template', { templateName });
    return response.data?.data;
  },

  // ── Templates ──────────────────────────────────────────────────────────────

  getTemplates: async () => {
    const response = await api.get('/outreach/templates');
    return response.data?.data || [];
  },

  createTemplate: async (data) => {
    const response = await api.post('/outreach/templates', data);
    return response.data?.data;
  },

  updateTemplate: async (id, data) => {
    const response = await api.put(`/outreach/templates/${id}`, data);
    return response.data?.data;
  },

  deleteTemplate: async (id) => {
    const response = await api.delete(`/outreach/templates/${id}`);
    return response.data;
  },

  previewTemplate: async ({ templateId, channel, lead }) => {
    const response = await api.post('/outreach/templates/preview', { templateId, channel, lead });
    return response.data?.data;
  },
};

export default OutreachService;
