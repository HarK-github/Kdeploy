// The build log beside the dots. Each scene of HeroMatrix adds its lines.
const LINES = [
  { scene: 0, text: 'Cloning github.com/you/my-site' },
  { scene: 0, text: 'Commit 7d17afe' },
  { scene: 1, text: 'npm install' },
  { scene: 1, text: 'npm run build' },
  { scene: 2, text: 'Uploading 11 files' },
  { scene: 3, text: 'Live at my-site.localhost', live: true },
];

export default function HeroCodeBlock({ scene }) {
  return (
    <div className="hero-code" aria-hidden="true">
      {LINES.map((line) => (
        <div key={line.text} className={`${line.scene <= scene ? 'shown' : ''} ${line.live ? 'live' : ''}`}>{line.text}</div>
      ))}
    </div>
  );
}
