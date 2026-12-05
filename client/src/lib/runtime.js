export function isNativeApp(runtime = import.meta.env?.VITE_FAIRSPLIT_RUNTIME) {
  return runtime === 'android'
    || runtime === 'ios'
    || (typeof window !== 'undefined' && window.fairsplitApp?.platform === 'windows');
}
