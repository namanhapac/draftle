import type { Metadata } from 'next';
import Link from 'next/link';
import { CONTACT_EMAIL, LegalPage } from '@/components/legal';

export const metadata: Metadata = { title: 'Terms of Service · DRAF-TLE' };

export default function Terms() {
  return (
    <LegalPage title="Terms of Service">
      <p>These terms apply when you use DRAF-TLE at www.draf-tle.com. By creating an account or playing, you agree to them.</p>

      <h2>The game</h2>
      <p>DRAF-TLE is a fantasy football game. Managers draft real footballers at made-up prices, and the matches are simulated. Player names, ratings, prices and results in the game are for entertainment. They are not real transfer values or predictions. DRAF-TLE is not connected to, or endorsed by, any player, club, league or game publisher.</p>

      <h2>Your account</h2>
      <ul>
        <li>You must be at least 13 to use DRAF-TLE.</li>
        <li>Keep your sign-in details safe. You are responsible for activity on your account.</li>
        <li>Give accurate details when you sign up.</li>
      </ul>

      <h2>Playing fair</h2>
      <ul>
        <li>Do not cheat, exploit bugs, or interfere with other people&apos;s games.</li>
        <li>Club names and anything else you type must not be offensive, hateful or infringe someone else&apos;s rights.</li>
        <li>Do not try to break, overload or reverse engineer the service.</li>
      </ul>
      <p>We may remove content, or suspend accounts, that break these rules.</p>

      <h2>Paid plans</h2>
      <p>Some features may need a paid plan. Prices are shown before you pay, and Polar processes payments. If a plan renews, you can cancel any time before the next renewal from your account page.</p>

      <h2>The service</h2>
      <p>We are still building DRAF-TLE, so features may change, and games may occasionally be reset or fail. The service is provided as is, without warranties. As far as the law allows, we are not liable for indirect losses or lost game progress.</p>

      <h2>Ending</h2>
      <p>You can stop using DRAF-TLE and ask us to delete your account at any time. We may close accounts that break these terms.</p>

      <h2>Privacy</h2>
      <p>How we handle your data is explained in our <Link href="/privacy">Privacy Policy</Link>.</p>

      <h2>Changes</h2>
      <p>We may update these terms. We will change the date above, and continuing to play means you accept the new terms.{CONTACT_EMAIL ? <> Questions: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</> : null}</p>
    </LegalPage>
  );
}
