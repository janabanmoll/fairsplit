import { useEffect } from 'react';
import { Browser } from '@capacitor/browser';
import { getRuntimePlatform } from '../lib/runtime.js';
import { isNewerVersion } from '../lib/appUpdates.js';

const RELEASE_API = 'https://api.github.com/repos/janabanmoll/fairsplit/releases/latest';
const CURRENT_VERSION = import.meta.env.VITE_FAIRSPLIT_APP_VERSION || '';
const CHECK_INTERVAL = 12 * 60 * 60 * 1000;

export default function NativeUpdateCheck() {
  useEffect(() => {
    if (getRuntimePlatform() !== 'android' || !CURRENT_VERSION) return;
    const lastCheck = Number(localStorage.getItem('fairsplit_android_update_checked_at') || 0);
    if (Date.now() - lastCheck < CHECK_INTERVAL) return;

    fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Release check failed (${response.status})`);
        return response.json();
      })
      .then(async (release) => {
        localStorage.setItem('fairsplit_android_update_checked_at', String(Date.now()));
        if (!isNewerVersion(release.tag_name, CURRENT_VERSION)) return;

        const apk = release.assets?.find((asset) => asset.name === 'fairsplit-android.apk');
        if (!apk?.browser_download_url || new URL(apk.browser_download_url).hostname !== 'github.com') {
          throw new Error('The latest release does not contain a valid Android installer');
        }
        if (window.confirm(`FairSplit ${release.tag_name} is available. Open the download to update? Android will ask you to confirm installation.`)) {
          await Browser.open({ url: apk.browser_download_url });
        }
      })
      .catch((error) => console.warn('Could not check for FairSplit Android updates:', error));
  }, []);

  return null;
}
