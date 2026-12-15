'use client';

import { useState } from 'react';
import { EXAMPLES } from '@/lib/browserProjects';

// onLaunch(name, gitURL) may throw; the message is shown and the fields are kept.
export default function ProjectForm({ onLaunch, cancel, showExamples }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function launch(name, gitURL, form) {
    setBusy(true);
    setError('');
    try {
      await onLaunch(name, gitURL);
      form?.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    launch(data.get('name').trim(), data.get('gitURL').trim(), event.currentTarget);
  }

  return (
    <form className="launch-form" onSubmit={handleSubmit}>
      <label>
        Project name
        <input name="name" required pattern=".*\S.*" title="Enter a name" placeholder="my-site" autoComplete="off" />
      </label>
      <label>
        Git repository URL
        <input
          name="gitURL"
          type="url"
          required
          pattern="https://[^\/]+/.+"
          title="Enter a public repo URL that starts with https://"
          placeholder="https://github.com/you/my-site"
          autoComplete="off"
        />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {cancel}
        <button className="btn btn-light" disabled={busy}>{busy ? 'Starting…' : 'Deploy'}</button>
      </div>
      {showExamples && (
        <div className="examples">
          <h2>Or run a ready-made project</h2>
          <ul>
            {EXAMPLES.map(({ name, text, gitURL }) => (
              <li key={name}>
                <button type="button" disabled={busy} onClick={() => launch(name, gitURL)}>
                  <strong>{text}</strong>
                  <span>{gitURL.replace('https://github.com/', '')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
