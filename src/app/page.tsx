import Link from 'next/link';

// Landing (screen map step 1). Anyone can look around without an account.
export default function Landing() {
  return (
    <main>
      <h1>DRAFTLE</h1>
      <p className="muted">Draft real footballers with your friends, then play the season.</p>
      <div className="row">
        <Link className="btn" href="/games/new">Create game</Link>
        <Link className="btn" href="/join">Join game</Link>
      </div>
    </main>
  );
}
