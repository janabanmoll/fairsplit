export function getRuntimePlatform(runtime = import.meta.env?.VITE_FAIRSPLIT_RUNTIME) {
  if (runtime === 'android' || runtime === 'ios' || runtime === 'windows') return runtime;
  return typeof window !== 'undefined' ? window.fairsplitApp?.platform || 'web' : 'web';
}

export function isNativeApp(runtime) {
  return ['android', 'ios', 'windows'].includes(getRuntimePlatform(runtime));
}
