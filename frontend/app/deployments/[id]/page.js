'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  deploy,
  formatBytes,
  formatDuration,
  getDeployment,
  hasPreview,
  makeLive,
  siteHost,
  siteUrl,
  watchBuild,
} from '@/lib/api';
import { cleanLogLine, findError, stageToStep, stepTimes } from '@/lib/logs';
import SpeederLoader from '@/components/SpeederLoader';
import BuildProgress from '@/components/BuildProgress';
import SiteFrame from '@/components/SiteFrame';

export default function Deployment() {
  const { id } = useParams();
  const router = useRouter();
  const logRef = useRef(null);
  const [deployment, setDeployment] = useState(null);
  const [logs, setLogs] = useState([]);
  const [liveStep, setLiveStep] = useState(-1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const project = deployment?.project;
  const status = deployment?.status;
  const subDomain = project?.subDomain;
  const isLive = status === 'READY' && (!project.liveDeploymentId || project.liveDeploymentId === id);
  const isDone = status === 'READY' || status === 'FAIL';

  // Runs again when the build ends: the saved logs have the time of every line.
  useEffect(() => {
    let active = true;
    getDeployment(id)
      .then((data) => {
        if (!active) return;
        setDeployment(data);
        setError('');
        if (Array.isArray(data.logs) && data.logs.length > 0) {
          const saved = [];
          let step = data.status === 'INPROGRESS' ? 0 : -1;
          for (const entry of data.logs) {
            const line = cleanLogLine(entry.log);
            if (!line) continue;
            saved.push(line);
            const nextStep = stageToStep(entry.stage, line, step);
            if (nextStep >= 0) step = Math.max(step, nextStep);
          }
          setLogs(saved);
          setLiveStep(step);
        } else if (data.status === 'INPROGRESS') {
          setLiveStep(0);
        }
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [id, isDone]);

  useEffect(() => {
    if (!subDomain || isDone) return;
    return watchBuild(
      subDomain,
      id,
      ({ line, step }) => {
        setLogs((previous) => [...previous, line]);
        if (step >= 0) setLiveStep((previous) => Math.max(previous, step));
      },
      (nextStatus, { liveDeploymentId, ...payload } = {}) => {
        setDeployment((previous) => (previous ? {
          ...previous,
          status: nextStatus,
          ...payload,
          project: { ...previous.project, ...payload.project, ...(liveDeploymentId && { liveDeploymentId }) },
        } : previous));
        if (nextStatus === 'INPROGRESS') setLiveStep((previous) => Math.max(previous, 0));
      },
      (files) => {
        setDeployment((previous) => (previous ? { ...previous, files } : previous));
      }
    );
  }, [id, subDomain, isDone]);

  useEffect(() => {
    const box = logRef.current;
    if (!box) return;
    const newest = box.lastElementChild?.offsetHeight ?? 0;
    const fromEnd = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (fromEnd < newest + 60) box.scrollTop = box.scrollHeight;
  }, [logs]);

  async function handleRedeploy() {
    setBusy(true);
    try {
      router.push(`/deployments/${await deploy(project.id)}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function handleMakeLive() {
    setBusy(true);
    setError('');
    try {
      const liveDeploymentId = await makeLive(id);
      setDeployment((previous) => ({ ...previous, project: { ...previous.project, liveDeploymentId } }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!deployment) {
    return (
      <main className="sub-page">
        {error ? <p className="error" role="alert">{error}</p> : <SpeederLoader fullscreen label="Loading deployment" />}
      </main>
    );
  }

  const activeStep = status === 'READY' ? 4 : liveStep;
  const duration = formatDuration(deployment.startedAt, deployment.finishedAt);
  const files = Array.isArray(deployment.files) ? deployment.files : null;
  const totalBytes = files ? files.reduce((sum, f) => sum + (f.size || 0), 0) : 0;
  const reason = status === 'FAIL' ? findError(logs) : [];
  const times = isDone
    ? stepTimes(deployment.logs ?? [], deployment.finishedAt).map((ms) => ms && (ms < 1000 ? 'Under 1s' : formatDuration(new Date(0), ms)))
    : [];
  const headline = {
    QUEUED: 'Waiting for a free builder',
    INPROGRESS: `Building ${project.name}`,
    READY: isLive ? `${project.name} is live` : `${project.name} is built, but not live`,
    FAIL: `${project.name} didn't build`,
  }[status] ?? project.name;

  return (
    <main className="sub-page">
      <div className="page-head">
        <div>
          <h1 role="status">{headline}</h1>
          <p>
            <Link href={`/projects/${project.id}`}>All versions of {project.name}</Link>
          </p>
        </div>
        <div className="page-actions">
          {isDone && (
            <button type="button" className={`btn ${status === 'FAIL' ? 'btn-light' : 'btn-soft'}`} disabled={busy} onClick={handleRedeploy}>
              {status === 'FAIL' ? 'Try again' : 'Deploy again'}
            </button>
          )}
          {deployment.available && !isLive && (
            <button type="button" className="btn btn-light" disabled={busy} onClick={handleMakeLive}>
              Make this live
            </button>
          )}
          {isLive && (
            <a href={siteUrl(subDomain)} className="btn btn-light" target="_blank" rel="noopener noreferrer">
              Open site ↗
            </a>
          )}
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      <BuildProgress activeStep={activeStep} status={status} times={times} />

      {status === 'FAIL' && (
        <section className="reason">
          <h2>What went wrong</h2>
          {reason.length > 0 ? (
            <pre>{reason.join('\n')}</pre>
          ) : (
            <p>{logs.length === 0 ? 'There are no logs. Check that the repository address is correct and public.' : 'The log below has the details.'}</p>
          )}
          <p>{project.liveDeploymentId ? 'Your live site still shows the last version that worked.' : 'Nothing was put online.'}</p>
        </section>
      )}

      {status === 'READY' && (
        <div className="result">
          <SiteFrame url={siteUrl(hasPreview(deployment) ? id : subDomain)} name={project.name} zoom={0.5} />
          <dl>
            <div>
              <dt>Address</dt>
              <dd><a href={siteUrl(subDomain)} target="_blank" rel="noopener noreferrer">{siteHost(subDomain)}</a></dd>
            </div>
            {hasPreview(deployment) && (
              <div>
                <dt>This version only</dt>
                <dd><a href={siteUrl(id)} target="_blank" rel="noopener noreferrer">Preview link ↗</a></dd>
              </div>
            )}
            {duration && <div><dt>Build time</dt><dd>{duration}</dd></div>}
            {files && <div><dt>Size</dt><dd>{files.length} files, {formatBytes(totalBytes)}</dd></div>}
            {deployment.commitSha && <div><dt>Commit</dt><dd>{deployment.commitSha.slice(0, 7)}</dd></div>}
          </dl>
        </div>
      )}

      <section className="log-section">
        <h2>Build log</h2>
        <div className="log" ref={logRef} tabIndex={0} role="region" aria-label="Build log">
          {logs.length === 0 && <div>{isDone ? 'Nothing was recorded.' : 'The first lines appear when the container starts.'}</div>}
          {logs.map((log, index) => <div key={index}>{log}</div>)}
        </div>
      </section>
    </main>
  );
}
