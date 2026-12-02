// Player options: display preferences only, kept in this browser (not in saves).
export type Theme = 'system' | 'light' | 'dark';
export type VoyageView = 'table' | 'states';
export type CourseModel = 'stored' | 'live';
export interface Options { theme: Theme; voyageView: VoyageView; courseModel: CourseModel }

const KEY = 'rocketspotting.options';
export const DEFAULT_OPTIONS: Options = { theme: 'system', voyageView: 'states', courseModel: 'stored' };

export function loadOptions(): Options {
  try { return { ...DEFAULT_OPTIONS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; }
  catch { return DEFAULT_OPTIONS; }
}

export function saveOptions(o: Options) {
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* storage unavailable: options last this session */ }
}

export function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
