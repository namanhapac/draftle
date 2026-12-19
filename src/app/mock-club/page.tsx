import { CloseLink, Steps, TopBar } from '@/components/shell';
import { ClubEditor, MOCK_GAME } from '@/components/ClubEditor';

export default function MockClub() {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--ground) radial-gradient(#dccaa4 1.5px, transparent 1.5px) 0 0 / 18px 18px' }}>
      <TopBar right={<CloseLink />} />
      <main className="page" style={{ maxWidth: 1180, paddingTop: 36 }}>
        <Steps at={2} />
        <div className="row" style={{ marginBottom: 24 }}><h1 className="title">Your club</h1><span className="tag">{MOCK_GAME}</span></div>
        <ClubEditor gameName={MOCK_GAME} />
      </main>
    </div>
  );
}
