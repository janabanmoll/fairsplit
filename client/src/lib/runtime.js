export function isNativeApp() {
  return import.meta.env?.VITE_FAIRSPLIT_RUNTIME === 'android'
    || (typeof window !== 'undefined' && window.fairsplitApp?.platform === 'windows');
}
