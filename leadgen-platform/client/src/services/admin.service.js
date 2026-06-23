import api from './api.js';

export const adminService = {
  listSubAdmins:       ()                             => api.get('/admin/sub-admins'),
  createSubAdmin:      (data)                         => api.post('/admin/sub-admins', data),
  updatePermissions:   (id, permissions)              => api.put(`/admin/sub-admins/${id}/permissions`, { permissions }),
  updateStatus:        (id, isActive)                 => api.put(`/admin/sub-admins/${id}/status`, { isActive }),
  resetPassword:       (id, password)                 => api.put(`/admin/sub-admins/${id}/password`, { password }),
  deleteSubAdmin:      (id)                           => api.delete(`/admin/sub-admins/${id}`),
};
