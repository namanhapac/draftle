import type { Metadata } from 'next';
import { CONTACT_EMAIL, LegalPage } from '@/components/legal';

export const metadata: Metadata = { title: 'Privacy Policy · DRAF-TLE' };

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <p>DRAF-TLE is a multiplayer football draft game at www.draf-tle.com. This policy explains what we collect when you use it, why, and who handles it for us.</p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details.</strong> Your email address and password (stored hashed by our sign-in provider). If you sign in with Google, we receive your name, email address and profile picture from Google. We do not get your Google password or access to anything else in your Google account.</li>
        <li><strong>Profile.</strong> Your display name and the favourite team you choose.</li>
        <li><strong>Game data.</strong> The games you create or join, your clubs (names, colours, crests), draft picks, lineups, tactics, fixtures and match results. Other managers in the same game can see this.</li>
        <li><strong>First matches.</strong> If you play before making an account, we keep the teams, the result and a scrambled form of your IP address (to limit how many matches one address can start). The result card and your eleven picks stay, so a friend can open your dare; the rest is deleted after 14 days unless you keep the club.</li>
        <li><strong>Step counts.</strong> We count how many visits reach each step of a first match. A visit is a random number that lasts until you close the tab and is not linked to you or your account.</li>
        <li><strong>Today&apos;s draft.</strong> If you play it, your manager, club and score show in that day&apos;s table to other signed-in players.</li>
        <li><strong>Payments.</strong> If you buy a paid plan, our payment provider handles your payment details. We only keep your plan and a customer reference.</li>
        <li><strong>Technical data.</strong> Our hosting provider keeps standard server logs, such as IP address, browser type and request times, for security and troubleshooting.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To create your account and keep you signed in.</li>
        <li>To run the game: drafts, matches, tables and showing your club to the other managers in your games.</li>
        <li>To send emails you need, such as confirming your address or resetting your password.</li>
        <li>To process payments and give you the plan you paid for.</li>
        <li>To keep the service secure and fix problems.</li>
      </ul>
      <p>We do not sell your data, show ads, or use advertising or third-party analytics trackers.</p>

      <h2>Cookies</h2>
      <p>We only use cookies needed to keep you signed in. Your first draft is saved in your browser until you replace it. There are no advertising or tracking cookies.</p>

      <h2>Who processes data for us</h2>
      <ul>
        <li><strong>Supabase</strong>: database and sign-in.</li>
        <li><strong>Vercel</strong>: hosting.</li>
        <li><strong>Google</strong>: sign-in, if you choose Sign in with Google.</li>
        <li><strong>Polar</strong>: payments, if you buy a plan.</li>
      </ul>
      <p>These providers may store data outside your country. They process it only to provide their service to us.</p>

      <h2>How long we keep it</h2>
      <p>We keep your account and game data while your account exists. If you ask us to delete your account, we delete your profile and sign-in details. Games you played in may keep your club and results so the other managers&apos; tables stay correct, without your personal details.</p>

      <h2>Your choices</h2>
      <p>You can change your display name and favourite team, and sign out at any time. You can ask us for a copy of your data, to correct it, or to delete your account.{CONTACT_EMAIL ? <> Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</> : null}</p>

      <h2>Children</h2>
      <p>DRAF-TLE is not meant for children under 13, and we do not knowingly collect their data.</p>

      <h2>Changes</h2>
      <p>If we change this policy, we will update the date above. For important changes, we will tell signed-in users in the app.</p>
    </LegalPage>
  );
}
