import api from './api';

const ScraperService = {
  /**
   * Start a new scrape job.
   * payload: { sources, categories, city, limit, force }
   * force=true clears today's ScrapedQuery records so all combos re-run from scratch
   */
  startScrape: async (payload = {}) => {
    const response = await api.post('/scraper/start', payload);
    return response.data;
  },

  /**
   * Stop the currently running scrape job.
   */
  stopScrape: async () => {
    const response = await api.post('/scraper/stop');
    return response.data;
  },

  /**
   * Get the current scraper status and progress.
   */
  getStatus: async () => {
    const response = await api.get('/scraper/status');
    return response.data;
  },

  /**
   * Get history of past scrape jobs.
   */
  getJobHistory: async (params = {}) => {
    const query = new URLSearchParams(params).toString();
    const response = await api.get(`/scraper/jobs${query ? `?${query}` : ''}`);
    return response.data;
  },

  /**
   * Get deduplication statistics.
   */
  getDedupStats: async () => {
    const response = await api.get('/scraper/dedup-stats');
    return response.data;
  },

  // ── E-commerce session management ─────────────────────────────────────────

  getEcomSessions: async () => {
    const response = await api.get('/scraper/ecom-session');
    return response.data;
  },

  setEcomSession: async (platform, cookies) => {
    const response = await api.post(`/scraper/ecom-session/${platform}`, { cookies });
    return response.data;
  },

  clearEcomSession: async (platform) => {
    const response = await api.delete(`/scraper/ecom-session/${platform}`);
    return response.data;
  },

  getConfig: async () => {
    const response = await api.get('/scraper/config');
    return response.data;
  },

  saveConfig: async (config) => {
    const response = await api.put('/scraper/config', config);
    return response.data;
  },

  resetConfig: async () => {
    const response = await api.post('/scraper/config/reset');
    return response.data;
  },
};

export default ScraperService;
