import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Download, Laptop, Smartphone, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';

const releaseSources = [
  {
    api: 'https://api.github.com/repos/janabanmoll/fairsplit/releases?per_page=10',
    page: 'https://github.com/janabanmoll/fairsplit/releases',
  },
  {
    api: 'https://api.github.com/repos/janabanmoll/fairsplit-downloads/releases?per_page=10',
    page: 'https://github.com/janabanmoll/fairsplit-downloads/releases',
  },
];

const platforms = [
  {
    name: 'Android',
    detail: 'Install the FairSplit APK on Android phones and tablets.',
    asset: 'fairsplit-android.apk',
    action: 'Download APK',
    Icon: Smartphone,
  },
  {
    name: 'Windows',
    detail: 'Install the FairSplit desktop app on Windows 10 or later.',
    asset: 'FairSplit-Setup.exe',
    action: 'Download for Windows',
    Icon: Laptop,
  },
];

async function fetchReleases(url, signal) {
  const response = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json' },
    signal,
  });
  if (!response.ok) throw new Error(`Release lookup failed (${response.status})`);
  const releases = await response.json();
  if (!Array.isArray(releases)) throw new Error('GitHub returned an invalid release list');
  return releases.filter((release) => (
    release
    && typeof release.tag_name === 'string'
    && !release.draft
    && !release.prerelease
  ));
}

function getReleaseAssetUrl(release, name) {
  const asset = release.assets?.find((item) => item.name === name);
  if (!asset?.browser_download_url) return null;
  try {
    const url = new URL(asset.browser_download_url);
    return url.protocol === 'https:' && url.hostname === 'github.com' ? url.href : null;
  } catch {
    return null;
  }
}

function formatReleaseDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

export default function Downloads() {
  const [releaseData, setReleaseData] = useState({ loading: true, releases: [], source: null, error: '' });

  useEffect(() => {
    const controller = new AbortController();
    async function loadReleases() {
      try {
        const currentReleases = await fetchReleases(releaseSources[0].api, controller.signal);
        if (currentReleases.length) {
          setReleaseData({ loading: false, releases: currentReleases, source: 0, error: '' });
          return;
        }

        const previousReleases = await fetchReleases(releaseSources[1].api, controller.signal);
        setReleaseData({ loading: false, releases: previousReleases, source: previousReleases.length ? 1 : null, error: '' });
      } catch (error) {
        if (error.name !== 'AbortError') {
          setReleaseData({ loading: false, releases: [], source: null, error: error.message });
        }
      }
    }

    loadReleases();
    return () => controller.abort();
  }, []);

  return (
    <div className="downloads-page">
      <div className="downloads-page__inner">
        <div>
          <Link className="brand downloads-page__brand" to="/">
            <span className="brand__mark"><Wallet size={21} /></span>
            <span className="brand__text">Fair<span>Split</span></span>
          </Link>
          <Link className="button button--ghost downloads-page__back" to="/login">
            <ArrowLeft size={16} /> Back to FairSplit
          </Link>
        </div>

        <header className="downloads-hero">
          <span className="eyebrow"><Download size={14} /> FairSplit releases</span>
          <h1>Get the latest FairSplit.</h1>
          <p>Download an app or browse the latest stable releases and what changed.</p>
        </header>

        <section className="release-list" aria-label="FairSplit releases">
          {releaseData.loading && <p className="release-message" role="status">Loading published releases…</p>}
          {!releaseData.loading && releaseData.error && (
            <div className="release-message" role="alert">
              <p>Could not load published releases. Please try again later.</p>
              <a href={releaseSources[0].page} target="_blank" rel="noreferrer">
                Open GitHub releases <ArrowUpRight size={14} />
              </a>
            </div>
          )}
          {!releaseData.loading && !releaseData.error && releaseData.releases.length === 0 && (
            <div className="release-message">
              <p>No stable app releases have been published yet.</p>
              <a href={releaseSources[0].page} target="_blank" rel="noreferrer">
                Check GitHub releases <ArrowUpRight size={14} />
              </a>
            </div>
          )}
          {releaseData.source === 1 && (
            <p className="release-notice" role="status">
              Showing the current published build while new releases are being set up.
            </p>
          )}
          {releaseData.releases.map((release, index) => (
            <article className="release-card" key={`${release.tag_name}-${release.published_at}`}>
              <header className="release-card__header">
                <div>
                  <div className="release-card__eyebrow">
                    {index === 0 && <span className="release-card__badge">Latest</span>}
                    <span>{release.tag_name}</span>
                  </div>
                  <h2>{release.name || release.tag_name}</h2>
                </div>
                <time dateTime={release.published_at || release.created_at}>
                  {formatReleaseDate(release.published_at || release.created_at)}
                </time>
              </header>

              <div className="release-card__downloads">
                {platforms.map(({ name, detail, asset, action, Icon }) => {
                  const url = getReleaseAssetUrl(release, asset);
                  return (
                    <div className="release-download" key={asset}>
                      <span className="release-download__icon"><Icon size={20} /></span>
                      <div className="release-download__copy">
                        <strong>{name}</strong>
                        <span>{url ? detail : 'Not included in this release.'}</span>
                      </div>
                      {url ? (
                        <a className="button button--primary" href={url} target="_blank" rel="noreferrer">
                          {action} <ArrowUpRight size={15} />
                        </a>
                      ) : (
                        <button className="button button--ghost" type="button" disabled>{action}</button>
                      )}
                    </div>
                  );
                })}
              </div>

              {release.html_url && (
                <a className="release-card__notes" href={release.html_url} target="_blank" rel="noreferrer">
                  View release notes <ArrowUpRight size={14} />
                </a>
              )}
            </article>
          ))}
        </section>

        <p className="downloads-note">
          Android APKs are sideloaded; only install builds published by FairSplit.
          {' '}<Link to="/login">Sign in to FairSplit</Link> <ArrowUpRight size={12} />
        </p>
      </div>
    </div>
  );
}
