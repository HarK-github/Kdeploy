'use client';

import Link from 'next/link';
import { useState } from 'react';
import { getEnv, makeLive, saveEnv, siteUrl, statusText } from '@/lib/api';
import { formatEnv, parseEnv } from '@/lib/env';

// Versions and build variables of one project. onChange runs after another version was made live.
export default function ProjectDetails({ project, onChange }) {
  const [env, setEnv] = useState(null); // loaded the first time it's opened
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action, done) {
    setBusy(true);
    setMessage('');
    try {
      await action();
      setMessage(done);
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleToggle(event) {
    if (!event.currentTarget.open || env !== null) return;
    getEnv(project.id).then((saved) => setEnv(formatEnv(saved))).catch((err) => setMessage(err.message));
  }

  function handleSave(event) {
    event.preventDefault();
    run(() => saveEnv(project.id, parseEnv(env)), 'Saved. The next deploy uses them.');
  }

  return (
    <details className="project-details" onToggle={handleToggle}>
      <summary>Versions and variables</summary>

      <h3>Versions</h3>
      {project.Deployment.length === 0 && <p className="note">Nothing deployed yet.</p>}
      <ul>
        {project.Deployment.slice(0, 10).map((deployment) => {
          const text = statusText(deployment, project.liveDeploymentId);
          const live = deployment.id === project.liveDeploymentId;
          return (
            <li key={deployment.id}>
              <Link href={`/deployments/${deployment.id}`}>{new Date(deployment.createdAt).toLocaleString()}</Link>
              <code>{deployment.commitSha?.slice(0, 7)}</code>
              <span className={`status ${text === 'Built' ? '' : deployment.status}`}>{text}</span>
              {deployment.available && (
                <span className="page-actions">
                  <a href={siteUrl(deployment.id)} className="btn btn-small btn-soft" target="_blank" rel="noopener noreferrer">
                    Preview ↗
                  </a>
                  {!live && (
                    <button
                      type="button"
                      className="btn btn-small btn-soft"
                      disabled={busy}
                      onClick={() => run(async () => { await makeLive(deployment.id); await onChange(); }, 'This version is live now.')}
                    >
                      Make live
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      <form onSubmit={handleSave}>
        <label>
          <h3>Build variables</h3>
          <textarea
            rows={4}
            value={env ?? ''}
            disabled={env === null}
            onChange={(event) => setEnv(event.target.value)}
            placeholder="VITE_API_URL=https://api.example.com"
            spellCheck={false}
          />
        </label>
        <p className="note">One NAME=value per line. Don&apos;t add secrets: a static site can publish anything its build reads.</p>
        <button className="btn btn-small btn-light" disabled={busy || env === null}>Save variables</button>
      </form>
      <p className="note" role="status">{message}</p>
    </details>
  );
}
