'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  deploy,
  formatBytes,
  formatDuration,
  getDeployment,
  makeLive,
  siteHost,
  siteUrl,
  statusText,
  watchBuild,
} from '@/lib/api';
import { cleanLogLine, stageToStep } from '@/lib/logs';
import SpeederLoader from '@/components/SpeederLoader';
import BuildProgress from '@/components/BuildProgress';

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
  }, [id]);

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

  return (
    <main className="sub-page build-page">
      <div className="page-head">
        <div>
          <h1>{project.name}</h1>
          <div className="sub-meta">
            <span className={`status ${status === 'READY' && !isLive ? '' : status}`} role="status">
              {statusText(deployment, project.liveDeploymentId)}
            </span>
            {deployment.commitSha && <code>{deployment.commitSha.slice(0, 7)}</code>}
            {duration && <span>Built in {duration}</span>}
            {files && files.length > 0 && <span>{files.length} files ({formatBytes(totalBytes)})</span>}
            <code>{siteHost(subDomain)}</code>
            <span>{project.gitURL}</span>
          </div>
        </div>
        <div className="page-actions">
          <Link href="/workspace" className="btn btn-small btn-soft">
            3D workspace
          </Link>
          <Link href="/projects" className="btn btn-small btn-soft">
            Projects
          </Link>
          {isDone && (
            <button type="button" className="btn btn-small btn-soft" disabled={busy} onClick={handleRedeploy}>
              {busy ? 'Starting…' : 'Deploy again'}
            </button>
          )}
          {deployment.available && (
            <a href={siteUrl(id)} className="btn btn-small btn-soft" target="_blank" rel="noopener noreferrer">
              Preview ↗
            </a>
          )}
          {deployment.available && !isLive && (
            <button type="button" className="btn btn-small btn-light" disabled={busy} onClick={handleMakeLive}>
              Make live
            </button>
          )}
          {isLive && (
            <a
              href={siteUrl(subDomain)}
              className="btn btn-small btn-light"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open site ↗
            </a>
          )}
        </div>
      </div>

      <BuildProgress activeStep={activeStep} status={status} />

      {error && <p className="error" role="alert">{error}</p>}

      {isDone && logs.length === 0 ? (
        <p className="note">
          {status === 'FAIL'
            ? 'No logs to show. If it failed straight away, check that the repo URL is correct and public.'
            : 'No logs were recorded for this deployment.'}
        </p>
      ) : (
        <div className="log build-log" ref={logRef} tabIndex={0} role="region" aria-label="Build logs">
          {logs.length === 0 ? (
            <div>Waiting for container output…</div>
          ) : (
            logs.map((log, index) => <div key={index}>{log}</div>)
          )}
        </div>
      )}
    </main>
  );
}
