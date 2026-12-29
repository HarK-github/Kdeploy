// The build log beside the dots. Each step of HeroMatrix adds its lines.
export default function HeroCodeBlock({ scene, name }) {
  const lines = [
    { scene: 0, text: `Cloning ${name}` },
    { scene: 1, text: 'npm install' },
    { scene: 1, text: 'npm run build' },
    { scene: 2, text: 'Uploading files' },
    { scene: 3, text: `Live at ${name.toLowerCase()}.localhost`, live: true },
  ];
  return (
    <div className="hero-code" aria-hidden="true">
      {lines.map((line, index) => (
        <div key={index} className={`${line.scene <= scene ? 'shown' : ''} ${line.live ? 'live' : ''}`}>{line.text}</div>
      ))}
    </div>
  );
}
