'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import SiteFrame from '@/components/SiteFrame';
import SpeederLoader from '@/components/SpeederLoader';
import { currentDeployment, deploy, getProjects, isRunning, isOnline, siteHost, siteUrl, statusText, timeAgo } from '@/lib/api';
import { repoSlug } from '@/lib/architecture';
import { ONLINE } from '@/lib/config';

export default function Projects() {
  const router = useRouter();
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState('');
  const [deployingId, setDeployingId] = useState(null);

  useEffect(() => {
    getProjects().then(setProjects).catch((err) => setError(err.message));
  }, []);

  // While something is building, look again every few seconds.
  useEffect(() => {
    if (!projects?.some((p) => isRunning(currentDeployment(p.Deployment).status))) return;
    const timer = setTimeout(() => getProjects().then(setProjects).catch(() => setProjects([...projects])), 3000);
    return () => clearTimeout(timer);
  }, [projects]);

  async function handleDeploy(projectId) {
    if (ONLINE) return router.push(`/workspace?build=${projectId}`);
    setDeployingId(projectId);
    setError('');
    try {
      router.push(`/deployments/${await deploy(projectId)}`);
    } catch (err) {
      setError(err.message);
      setDeployingId(null);
    }
  }

  return (
    <main className="sub-page">
      <div className="page-head">
        <h1>Projects</h1>
        {ONLINE && <p>Saved in this browser only.</p>}
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {!projects && !error && <SpeederLoader fullscreen label="Loading projects" />}

      {projects && (
        <ul className="project-grid">
          {projects.map((project) => {
            const latest = currentDeployment(project.Deployment);
            const online = isOnline(project);
            const href = project.browser ? `/workspace?build=${project.id}` : `/projects/${project.id}`;
            return (
              <li key={project.id}>
                <SiteFrame url={online && siteUrl(project.subDomain)} name={project.name}>
                  {project.browser ? 'Builds in your browser' : isRunning(latest.status) ? 'First build is running' : 'Nothing online yet'}
                </SiteFrame>
                <div className="project-text">
                  <h2><Link href={href}>{project.name}</Link></h2>
                  <p>{repoSlug(project.gitURL)}</p>
                  <p>
                    <span className={`status ${latest.status}`}>
                      {statusText(latest, project.liveDeploymentId)} {latest.createdAt && timeAgo(latest.createdAt)}
                    </span>
                  </p>
                </div>
                <div className="page-actions">
                  {online && (
                    <a href={siteUrl(project.subDomain)} title={siteHost(project.subDomain)} className="btn btn-small btn-soft" target="_blank" rel="noopener noreferrer">
                      Open site ↗
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn-small btn-soft"
                    aria-label={`Deploy ${project.name}`}
                    disabled={deployingId !== null}
                    onClick={() => handleDeploy(project.id)}
                  >
                    {deployingId === project.id ? 'Starting…' : 'Deploy'}
                  </button>
                </div>
              </li>
            );
          })}
          <li className="project-add">
            <Link href="/new">
              <strong>New project</strong>
              <span>{projects.length === 0 ? 'Paste a repository address to put your first site online' : 'Paste a repository address'}</span>
            </Link>
          </li>
        </ul>
      )}
    </main>
  );
}
