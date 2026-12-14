'use client';

import { useState } from 'react';

// onLaunch(name, gitURL) may throw; the message is shown and the fields are kept.
export default function ProjectForm({ onLaunch, cancel }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError('');
    try {
      await onLaunch(data.get('name').trim(), data.get('gitURL').trim());
      form.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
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
    </form>
  );
}
