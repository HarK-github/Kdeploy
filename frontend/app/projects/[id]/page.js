'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import BuildVariables from '@/components/BuildVariables';
import SiteFrame from '@/components/SiteFrame';
import SpeederLoader from '@/components/SpeederLoader';
import { deploy, formatDuration, getProjects, hasPreview, isOnline, isRunning, makeLive, siteHost, siteUrl, statusText, timeAgo } from '@/lib/api';

export default function Project() {
  const { id } = useParams();
  const router = useRouter();
  const [project, setProject] = useState(null);
  const [pickedId, setPickedId] = useState(null); // the version in the big preview; null means the live one
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const found = (await getProjects()).find((p) => p.id === id);
    if (!found) throw new Error("This project doesn't exist.");
    setProject(found);
  }, [id]);

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);

  useEffect(() => {
    if (!project?.Deployment.some((d) => isRunning(d.status))) return;
    const timer = setTimeout(() => load().catch(() => setProject({ ...project })), 3000);
    return () => clearTimeout(timer);
  }, [project, load]);

  async function run(action) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  if (!project) {
    return (
      <main className="sub-page">
        {error ? <p className="error" role="alert">{error}</p> : <SpeederLoader fullscreen label="Loading project" />}
      </main>
    );
  }

  const versions = project.Deployment;
  const online = isOnline(project);
  const picked = versions.find((d) => d.id === (pickedId ?? project.liveDeploymentId));
  const isLive = !picked || picked.id === project.liveDeploymentId;

  return (
    <main className="sub-page">
      <div className="page-head">
        <div>
          <h1>{project.name}</h1>
          <p><a href={project.gitURL} target="_blank" rel="noopener noreferrer">{project.gitURL}</a></p>
        </div>
        <div className="page-actions">
          {online && (
            <a href={siteUrl(project.subDomain)} className="btn btn-soft" target="_blank" rel="noopener noreferrer">Open site ↗</a>
          )}
          <button
            type="button"
            className="btn btn-light"
            disabled={busy}
            onClick={() => run(async () => router.push(`/deployments/${await deploy(project.id)}`))}
          >
            Deploy
          </button>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      <div className="project-view">
        <section aria-label="Preview">
          <SiteFrame url={hasPreview(picked) ? siteUrl(picked.id) : online && siteUrl(project.subDomain)} name={project.name} zoom={0.55}>
            Your site appears here after the first successful deploy.
          </SiteFrame>
          <div className="frame-bar">
            {isLive ? (
              <p>{online ? <><span className="status READY">Live</span> <code>{siteHost(project.subDomain)}</code></> : 'Not online yet'}</p>
            ) : (
              <>
                <p>You&apos;re looking at the version from {timeAgo(picked.createdAt)}. Visitors don&apos;t see it.</p>
                <button
                  type="button"
                  className="btn btn-light"
                  disabled={busy}
                  onClick={() => run(async () => {
                    await makeLive(picked.id);
                    setPickedId(null);
                    await load();
                    setMessage('Done. Visitors see this version now.');
                  })}
                >
                  Make this live
                </button>
              </>
            )}
          </div>
          <p className="saved" role="status">{message}</p>
        </section>

        <section>
          <h2>Versions</h2>
          {versions.length === 0 && <p className="note">Nothing deployed yet.</p>}
          <ol className="versions">
            {versions.slice(0, 12).map((version) => {
              const text = statusText(version, project.liveDeploymentId);
              return (
                <li key={version.id} className={text === 'Live' ? 'is-live' : undefined}>
                  <button
                    type="button"
                    disabled={!version.available}
                    aria-pressed={version.id === picked?.id}
                    onClick={() => { setPickedId(version.id); setMessage(''); }}
                  >
                    <strong>{timeAgo(version.createdAt)}</strong>
                    <span className={`status ${text === 'Built' ? '' : version.status}`}>{text}</span>
                    <small>
                      {[version.commitSha?.slice(0, 7), formatDuration(version.startedAt, version.finishedAt)].filter(Boolean).join(', ')}
                    </small>
                  </button>
                  <Link href={`/deployments/${version.id}`} aria-label={`Build log from ${timeAgo(version.createdAt)}`}>Log</Link>
                </li>
              );
            })}
          </ol>
        </section>
      </div>

      <BuildVariables projectId={project.id} />
    </main>
  );
}
