'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL, deploy, getDeployment, siteHost, siteUrl, STATUS } from '@/lib/api';
import { inferStep, parseLog } from '@/lib/logs';
import SpeederLoader from '@/components/SpeederLoader';
import BuildProgress from '@/components/BuildProgress';

export default function Deployment() {
  const { id } = useParams();
  const router = useRouter();
  const logRef = useRef(null);
  const [deployment, setDeployment] = useState(null);
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const project = deployment?.project;
  const status = deployment?.status;
  const subDomain = project?.subDomain;
  const isDone = status === 'READY' || status === 'FAIL';

  useEffect(() => {
    if (isDone) return;
    const check = () =>
      getDeployment(id)
        .then((data) => {
          setDeployment(data);
          setError('');
        })
        .catch((err) => setError(err.message));
    check();
    const timer = setInterval(check, 2000);
    return () => clearInterval(timer);
  }, [id, isDone]);

  useEffect(() => {
    if (!subDomain || isDone) return;
    const socket = io(API_URL);
    socket.on('connect', () => socket.emit('subscribe', `log:${subDomain}`));
    socket.on('message', (message) => {
      const log = parseLog(message);
      if (log) setLogs((previous) => [...previous, log]);
    });
    return () => socket.disconnect();
  }, [subDomain, isDone]);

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

  if (!deployment) {
    return (
      <main className="sub-page">
        {error ? <p className="error" role="alert">{error}</p> : <SpeederLoader fullscreen label="Loading deployment" />}
      </main>
    );
  }

  const activeStep = logs.reduce((step, line) => inferStep(line, step), status === 'INPROGRESS' ? 0 : -1);

  return (
    <main className="sub-page build-page">
      <div className="page-head">
        <div>
          <h1>{project.name}</h1>
          <div className="sub-meta">
            <span className={`status ${status}`} role="status">{STATUS[status]}</span>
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
          {status === 'READY' && (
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
            : "Logs aren't saved after a build."}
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
