'use client';

import { useState } from 'react';

const VERSIONS = [
  { id: 'c91f', note: 'New headline', title: 'Fresh bread, daily', button: 'Order now', look: 'sun' },
  { id: '7d17', note: 'Blue theme', title: 'Bread for busy people', button: 'See the menu', look: 'sea' },
  { id: '2ab0', note: 'First version', title: 'My bakery', button: 'Contact', look: 'plain' },
];

// Try rollback without deploying anything.
export default function RollbackDemo() {
  const [live, setLive] = useState(VERSIONS[0]);

  return (
    <div className="rollback">
      <ul>
        {VERSIONS.map((version) => (
          <li key={version.id}>
            <button type="button" aria-pressed={version === live} onClick={() => setLive(version)}>
              <strong>{version.note}</strong>
              <code>{version.id}</code>
              <span>{version === live ? 'Live' : 'Make live'}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mini-browser" aria-live="polite">
        <div className="mini-bar">my-bakery.localhost</div>
        <div key={live.id} className={`mini-site ${live.look}`}>
          <strong>{live.title}</strong>
          <span>{live.button}</span>
        </div>
      </div>
    </div>
  );
}
