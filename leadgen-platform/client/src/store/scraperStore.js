import { create } from 'zustand';
import { persist } from 'zustand/middleware';

const DEFAULT_ECOM_CONFIG = {
  amazon:   { enabled: true, categories: [], pageTarget: 'all' },
  flipkart: { enabled: true, categories: [], pageTarget: 'all' },
  meesho:   { enabled: true, categories: [], pageTarget: 'all' },
  shopsy:   { enabled: true, categories: [], pageTarget: 'all' },
};

const useScraperStore = create(
  persist(
    (set) => ({
      // ── Live runtime state (not persisted across refresh) ──────────────────
      isRunning: false,
      progress: {
        scraped: 0,
        new: 0,
        duplicates: 0,
        percent: 0,
        source: '',
      },
      job: null,

      // ── User config (persisted in localStorage) ────────────────────────────
      enabledSources: [],
      ecomConfig: DEFAULT_ECOM_CONFIG,

      // ── Setters ────────────────────────────────────────────────────────────
      setProgress: (progressData) =>
        set((state) => ({
          progress: { ...state.progress, ...progressData },
        })),

      setJob: (job) => set({ job }),

      setRunning: (isRunning) => set({ isRunning }),

      resetProgress: () =>
        set({
          progress: {
            scraped: 0,
            new: 0,
            duplicates: 0,
            percent: 0,
            source: '',
          },
        }),

      setEnabledSources: (sources) => set({ enabledSources: sources }),

      setEcomConfig: (config) => set({ ecomConfig: config }),

      updateEcomPlatform: (platformId, platformConfig) =>
        set((state) => ({
          ecomConfig: { ...state.ecomConfig, [platformId]: platformConfig },
        })),
    }),
    {
      name: 'scraper-config-v2',
      // Only persist user config, not live runtime state
      partialize: (state) => ({
        enabledSources: state.enabledSources,
        ecomConfig:     state.ecomConfig,
      }),
    }
  )
);

export default useScraperStore;
