'use client';

import { useEffect, useState } from 'react';
import { repoSlug } from '@/lib/architecture';
import { EXAMPLES } from '@/lib/browserProjects';

// https://github.com/you/my-site -> my-site
const nameFrom = (gitURL) => repoSlug(gitURL.trim().replace(/\/+$/, '')).split('/')[1] || '';

// onLaunch(name, gitURL) may throw; the message is shown and the fields are kept.
export default function ProjectForm({ onLaunch, cancel, showExamples }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gitURL, setGitURL] = useState('');
  const [name, setName] = useState(null); // null: follow the address until it's edited

  useEffect(() => {
    setGitURL(new URLSearchParams(location.search).get('repo') || ''); // from the form on the home page
  }, []);

  async function launch(projectName, url) {
    setBusy(true);
    setError('');
    try {
      await onLaunch(projectName, url);
      setGitURL('');
      setName(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    launch((name ?? nameFrom(gitURL)).trim(), gitURL.trim());
  }

  return (
    <form className="launch-form" onSubmit={handleSubmit}>
      <label>
        Git repository address
        <input
          name="gitURL"
          type="url"
          required
          pattern="https://[^\/]+/.+"
          title="Enter a public repo address that starts with https://"
          placeholder="https://github.com/you/my-site"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={gitURL}
          onChange={(event) => setGitURL(event.target.value)}
        />
      </label>
      <label>
        Project name
        <input
          name="name"
          required
          pattern=".*\S.*"
          title="Enter a name"
          placeholder="my-site"
          autoComplete="off"
          value={name ?? nameFrom(gitURL)}
          onChange={(event) => setName(event.target.value)}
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
            {EXAMPLES.map(({ name: example, text, gitURL: url }) => (
              <li key={example}>
                <button type="button" disabled={busy} onClick={() => launch(example, url)}>
                  <strong>{text}</strong>
                  <span>{url.replace('https://github.com/', '')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
