'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import ProjectDetails from '@/components/ProjectDetails';
import SpeederLoader from '@/components/SpeederLoader';
import {
  currentDeployment,
  deploy,
  getProjects,
  openDeploymentTab,
  prepareDeploymentTab,
  siteHost,
  siteUrl,
  statusText,
} from '@/lib/api';
import { ONLINE } from '@/lib/config';

export default function Projects() {
  const router = useRouter();
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState('');
  const [deployingId, setDeployingId] = useState(null);

  useEffect(() => {
    getProjects().then(setProjects).catch((err) => setError(err.message));
  }, []);

  async function handleDeploy(projectId) {
    if (ONLINE) return router.push(`/workspace?build=${projectId}`);
    setDeployingId(projectId);
    setError('');
    const win = prepareDeploymentTab();
    try {
      const deploymentId = await deploy(projectId);
      openDeploymentTab(deploymentId, win, router);
      getProjects().then(setProjects).catch(() => {});
    } catch (err) {
      win?.close();
      setError(err.message);
    } finally {
      setDeployingId(null);
    }
  }

  return (
    <main className="sub-page">
      <div className="page-head">
        <div>
          <h1>Projects</h1>
          <p className="note">{ONLINE ? 'Saved in this browser only.' : 'Connected repositories and their latest deployments.'}</p>
        </div>
        <div className="page-actions">
          <Link href="/workspace" className="btn btn-soft btn-small">
            3D workspace
          </Link>
          <Link href="/new" className="btn btn-light btn-small">
            New project
          </Link>
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {!projects && !error && <SpeederLoader fullscreen label="Loading projects" />}
      {deployingId && <SpeederLoader fullscreen label="Starting build" />}
      {projects?.length === 0 && (
        <p className="note">No projects yet. Create one to launch your first container build.</p>
      )}

      <ul className="project-list">
        {projects?.map((project) => {
          const latest = currentDeployment(project.Deployment);
          const { id, status } = latest;
          const text = statusText(latest, project.liveDeploymentId);
          const statusClass = `status ${text === 'Built' ? '' : status}`;
          const isLive = project.Deployment.some((d) => d.status === 'READY');

          return (
            <li key={project.id} className="project-row">
              <div className="project-info">
                <h2>{project.name}</h2>
                <span className="project-repo">{project.gitURL}</span>
                {!project.browser && <code className="project-sub">{siteHost(project.subDomain)}</code>}
              </div>

              {id ? (
                <Link
                  href={`/deployments/${id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={statusClass}
                >
                  {text} ↗
                </Link>
              ) : (
                <span className={statusClass}>{text}</span>
              )}

              <div className="page-actions">
                {id && (
                  <Link
                    href={`/deployments/${id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-small btn-soft"
                  >
                    Logs ↗
                  </Link>
                )}
                {isLive && (
                  <a
                    href={siteUrl(project.subDomain)}
                    className="btn btn-small btn-soft"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open site ↗
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-small btn-light"
                  aria-label={`Deploy ${project.name}`}
                  disabled={deployingId !== null}
                  onClick={() => handleDeploy(project.id)}
                >
                  {deployingId === project.id ? 'Deploying…' : 'Deploy'}
                </button>
              </div>
              {!project.browser && (
                <ProjectDetails project={project} onChange={() => getProjects().then(setProjects)} />
              )}
            </li>
          );
        })}
      </ul>
    </main>
  );
}
