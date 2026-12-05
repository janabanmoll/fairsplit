import { ArrowLeft, ArrowUpRight, Download, Laptop, Smartphone, TabletSmartphone, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';

const downloadsBase = 'https://github.com/janabanmoll/fairsplit-downloads/releases/latest/download';
const androidUrl = `${downloadsBase}/fairsplit-android.apk`;
const windowsUrl = `${downloadsBase}/FairSplit-Setup.exe`;
const appStoreUrl = import.meta.env.VITE_IOS_APP_STORE_URL || '';
const platforms = [
  {
    name: 'Android',
    detail: 'Install the FairSplit APK on Android phones and tablets.',
    status: androidUrl ? 'APK download' : 'Builds are being prepared',
    url: androidUrl,
    action: 'Download APK',
    Icon: Smartphone,
  },
  {
    name: 'iPhone & iPad',
    detail: 'Install FairSplit from the Apple App Store on iPhone or iPad.',
    status: appStoreUrl ? 'Available on the App Store' : 'App Store listing in progress',
    url: appStoreUrl,
    action: 'View on App Store',
    Icon: TabletSmartphone,
  },
  {
    name: 'Windows',
    detail: 'Install the FairSplit desktop app on Windows 10 or later.',
    status: windowsUrl ? 'Windows installer' : 'Builds are being prepared',
    url: windowsUrl,
    action: 'Download for Windows',
    Icon: Laptop,
  },
];

export default function Downloads() {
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
          <span className="eyebrow"><Download size={14} /> FairSplit everywhere</span>
          <h1>One less thing to split.</h1>
          <p>Get FairSplit on your phone or computer. Your groups and balances stay in sync across devices.</p>
        </header>

        <section className="download-grid" aria-label="FairSplit downloads">
          {platforms.map(({ name, detail, status, url, action, Icon }) => (
            <article className="download-card" key={name}>
              <span className="download-card__icon"><Icon size={24} /></span>
              <h2>{name}</h2>
              <p>{detail}</p>
              <span className="download-card__status">{status}</span>
              <div className="download-card__action">
                {url ? (
                  <a className="button button--primary" href={url} target="_blank" rel="noreferrer">
                    {action} <ArrowUpRight size={16} />
                  </a>
                ) : (
                  <button className="button button--ghost" type="button" disabled>
                    {action}
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>

        <p className="downloads-note">
          Android APKs are sideloaded; only install builds published by FairSplit. iPhone and iPad installs will be available from the App Store after Apple approves the listing.
          {' '}<a href="https://janabanmoll.github.io/fairsplit-downloads/" target="_blank" rel="noreferrer">Open the standalone download page</a>.
          {' '}<Link to="/login">Sign in to FairSplit</Link> <ArrowUpRight size={12} />
        </p>
      </div>
    </div>
  );
}
