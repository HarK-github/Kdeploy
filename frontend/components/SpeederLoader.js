'use client';

export default function SpeederLoader({ label = 'Deploying', fullscreen = false }) {
  return (
    <div
      className={fullscreen ? 'speeder-stage speeder-stage--fullscreen' : 'speeder-stage'}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div className="longfazers" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>

      <div className="loader" aria-hidden="true">
        <span>
          <span />
          <span />
          <span />
          <span />
        </span>
        <div className="base">
          <span />
          <div className="face" />
        </div>
      </div>

      {label && <span className="speeder-label">{label}</span>}
    </div>
  );
}
