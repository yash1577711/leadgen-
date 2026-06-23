import axios from 'axios';
import useAuthStore from '../store/authStore';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api/v1',
  timeout: 30000,
  withCredentials: true,          // send httpOnly cookies (refresh token)
  headers: { 'Content-Type': 'application/json' },
});

// ── Request interceptor — attach Authorization header ────────────────────────
api.interceptors.request.use(
  (config) => {
    const token = useAuthStore.getState().token;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ── Response interceptor — auto-refresh on 401 ───────────────────────────────
let _refreshing = false;
let _refreshQueue = [];

function drainQueue(error, token = null) {
  _refreshQueue.forEach(({ resolve, reject }) =>
    error ? reject(error) : resolve(token)
  );
  _refreshQueue = [];
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;

    // Don't retry refresh calls or already-retried requests
    if (
      !error.response ||
      error.response.status !== 401 ||
      original._retry ||
      original.url?.includes('/auth/refresh-token') ||
      original.url?.includes('/auth/login') ||
      original.url?.includes('/auth/register')
    ) {
      if (error.response?.status === 401) {
        useAuthStore.getState().logout();
        window.location.href = '/login';
      }
      return Promise.reject(error);
    }

    if (_refreshing) {
      // Queue requests that arrive while a refresh is in-flight
      return new Promise((resolve, reject) => {
        _refreshQueue.push({ resolve, reject });
      }).then((token) => {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      });
    }

    original._retry = true;
    _refreshing = true;

    try {
      // Cookie-based refresh — no body needed, httpOnly cookie sent automatically
      const { data } = await axios.post(
        '/api/v1/auth/refresh-token',
        {},
        { withCredentials: true }
      );
      const newToken = data?.data?.accessToken;
      if (!newToken) throw new Error('No token in refresh response');

      useAuthStore.getState().setAuth(useAuthStore.getState().user, newToken);
      api.defaults.headers.common.Authorization = `Bearer ${newToken}`;

      drainQueue(null, newToken);
      original.headers.Authorization = `Bearer ${newToken}`;
      return api(original);
    } catch (refreshErr) {
      drainQueue(refreshErr);
      useAuthStore.getState().logout();
      window.location.href = '/login';
      return Promise.reject(refreshErr);
    } finally {
      _refreshing = false;
    }
  }
);

export default api;
