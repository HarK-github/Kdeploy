'use client';

import { useEffect, useState } from 'react';
import { getEnv, saveEnv } from '@/lib/api';
import { formatEnv, parseEnv } from '@/lib/env';

export default function BuildVariables({ projectId }) {
  const [env, setEnv] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getEnv(projectId).then((saved) => setEnv(formatEnv(saved))).catch((err) => setMessage(err.message));
  }, [projectId]);

  async function handleSave(event) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      await saveEnv(projectId, parseEnv(env));
      setMessage('Saved. The next deploy uses them.');
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="variables" onSubmit={handleSave}>
      <label htmlFor="variables">Build variables</label>
      <p>One NAME=value per line. Don&apos;t add secrets: a static site can publish anything its build reads.</p>
      <textarea
        id="variables"
        rows={5}
        value={env ?? ''}
        disabled={env === null}
        onChange={(event) => setEnv(event.target.value)}
        placeholder="VITE_API_URL=https://api.example.com"
        spellCheck={false}
      />
      <div className="page-actions">
        <button className="btn btn-soft" disabled={busy || env === null}>Save variables</button>
        <span role="status">{message}</span>
      </div>
    </form>
  );
}
