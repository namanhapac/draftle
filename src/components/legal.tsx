// Shared layout for the privacy policy and terms pages, plus the site footer.
import Link from 'next/link';
import { TopBar } from './shell';
import { Icon } from './ui';

/** Address people can write to about their data. Set it to show the contact line. */
export const CONTACT_EMAIL: string | null = null;
export const LEGAL_UPDATED = '23 December 2026';

export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main>
      <TopBar right={<Link className="btn small" href="/"><Icon name="home" size={12} /> Home</Link>} />
      <article className="narrow legal" style={{ maxWidth: 720 }}>
        <h1 className="title" style={{ marginBottom: 8 }}>{title}</h1>
        <p className="lbl" style={{ marginBottom: 32 }}>Updated {LEGAL_UPDATED}</p>
        {children}
      </article>
      <SiteFooter />
    </main>
  );
}

export function SiteFooter({ about }: { about?: string }) {
  return (
    <footer className="row" style={{ justifyContent: 'center', flexWrap: 'wrap', gap: '8px 24px', padding: '16px 24px', borderTop: '2px solid var(--ink)', background: 'var(--ground-2)' }}>
      {about && <p style={{ flexBasis: '100%', margin: 0, textAlign: 'center', fontSize: 14 }}>{about}</p>}
      <span className="lbl">© 2026 DRAF-TLE</span>
      <Link href="/privacy" className="lbl" style={{ color: 'var(--ink)' }}>Privacy</Link>
      <Link href="/terms" className="lbl" style={{ color: 'var(--ink)' }}>Terms</Link>
    </footer>
  );
}
