import api from './api.js';

export const whatsappService = {
  // Multi-instance
  getInstances:    ()                          => api.get('/whatsapp/instances'),
  createInstance:  (name)                      => api.post('/whatsapp/instances', { name }),
  deleteInstance:  (instanceId)                => api.delete(`/whatsapp/instances/${instanceId}`),
  connectInstance: (instanceId)                => api.post(`/whatsapp/instances/${instanceId}/connect`),
  disconnectInstance: (instanceId)             => api.post(`/whatsapp/instances/${instanceId}/disconnect`),

  // Queue
  getQueue:        ()                          => api.get('/whatsapp/queue'),

  // Template
  getTemplate:     ()                          => api.get('/whatsapp/template'),
  setTemplate:     (template)                  => api.put('/whatsapp/template', { template }),

  // Send
  send:            (phone, message, leadId, instanceId) =>
    api.post('/whatsapp/send', { phone, message, leadId, instanceId }),
  sendBulk:        (leadIds, message)          => api.post('/whatsapp/send-bulk', { leadIds, message }),

  // Compat
  getStatus:       ()                          => api.get('/whatsapp/status'),
};
