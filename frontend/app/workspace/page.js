'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import BuildProgress from '@/components/BuildProgress';
import ProjectForm from '@/components/ProjectForm';
import Wave from '@/components/Wave';
import Workspace3D from '@/components/Workspace3D';
import {
  API_URL,
  createProject,
  currentDeployment,
  deploy,
  getDeployment,
  getProjects,
  openDeploymentTab,
  prepareDeploymentTab,
  siteUrl,
  STATUS,
} from '@/lib/api';
import { PARTS, SAMPLE_OUTPUT, SAMPLE_PROJECTS, sampleProject, STEP_PART } from '@/lib/architecture';
import { inferStep, parseLog } from '@/lib/logs';

function withStatus(project) {
  const { id, status } = currentDeployment(project.Deployment);
  return {
    ...project,
    status,
    deploymentId: id,
    // Separate from status: an older build stays online while a newer one runs or fails.
    live: Boolean(project.Deployment?.some((d) => d.status === 'READY')),
  };
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

export default function Workspace() {
  const router = useRouter();
  const controlRef = useRef(null);
  const dialogRef = useRef(null);
  const logRef = useRef(null);
  const tabsRef = useRef(null);
  const followingRef = useRef(false); // the view follows a build until you pick a part yourself
  const stopRef = useRef(null); // stops watching the running build

  const [projects, setProjects] = useState(SAMPLE_PROJECTS);
  const [projectId, setProjectId] = useState(SAMPLE_PROJECTS[0].id);
  const [apiOnline, setApiOnline] = useState(false);
  const [selectedPart, setSelectedPart] = useState('all');
  const [buildStep, setBuildStep] = useState(-1);
  const [buildResult, setBuildResult] = useState('');
  const [logs, setLogs] = useState('Press Deploy to watch a build move through the space.');
  const [busy, setBusy] = useState(false);

  const project = projects.find((p) => p.id === projectId);
  const part = PARTS.find((p) => p.id === selectedPart);

  useEffect(() => {
    getProjects()
      .then((list) => {
        setApiOnline(true);
        if (list.length === 0) return;
        setProjects(list.map(withStatus));
        setProjectId(list[0].id);
      })
      .catch(() => {}); // offline: keep the samples
    return () => stopRef.current?.();
  }, []);

  useEffect(() => {
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  useEffect(() => {
    const tabs = tabsRef.current;
    const tab = tabs.querySelector('[aria-pressed="true"]');
    tabs.scrollTo({ left: tab.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' });
  }, [selectedPart]);

  function pickPart(id) {
    followingRef.current = false;
    setSelectedPart(id);
  }

  function movePart(direction) {
    const index = PARTS.indexOf(part) + direction;
    pickPart(PARTS[(index + PARTS.length) % PARTS.length].id);
  }

  const follow = (id) => followingRef.current && setSelectedPart(id);
  const print = (line) => setLogs((previous) => previous + line + '\n');
  const updateProject = (id, patch) =>
    setProjects((previous) => previous.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  function startBuild(target) {
    setBusy(true);
    setBuildResult('');
    setLogs('');
    updateProject(target.id, { status: 'QUEUED' });
    followingRef.current = true;
    follow('build');
  }

  function goToStep(step) {
    setBuildStep(step);
    follow(STEP_PART[step]);
  }

  function finishBuild(target, status) {
    const ready = status === 'READY';
    setBuildStep(-1);
    setBuildResult(status);
    updateProject(target.id, ready ? { status, live: true } : { status });
    follow(ready ? 'site' : 'build');
    setBusy(false);
  }

  async function runSampleBuild(target) {
    startBuild(target);
    await wait(1100);
    updateProject(target.id, { status: 'INPROGRESS' });
    for (const [step, output] of SAMPLE_OUTPUT.entries()) {
      goToStep(step);
      for (const line of output(target)) {
        await wait(650);
        if (target.fails && line === 'Build complete') {
          print('Build failed: exit code 1');
          return finishBuild(target, 'FAIL');
        }
        print(line);
      }
    }
    await wait(800);
    finishBuild(target, 'READY');
  }

  async function runBuild(target, tab) {
    startBuild(target);
    let deploymentId;
    try {
      deploymentId = await deploy(target.id);
    } catch (err) {
      tab?.close();
      print(`Error: ${err.message}`);
      updateProject(target.id, { status: target.status }); // nothing was started
      setBusy(false);
      return;
    }
    updateProject(target.id, { deploymentId });
    openDeploymentTab(deploymentId, tab, router);

    let step = 0;
    let watching = true;
    const socket = io(API_URL);
    socket.on('connect', () => socket.emit('subscribe', `log:${target.subDomain}`));
    socket.on('message', (message) => {
      const line = parseLog(message);
      if (!line) return;
      print(line);
      step = inferStep(line, step);
      goToStep(step);
    });

    const timer = setInterval(async () => {
      const data = await getDeployment(deploymentId).catch(() => null); // a missed check is retried
      if (!data || !watching) return;
      if (data.status !== 'READY' && data.status !== 'FAIL') {
        updateProject(target.id, { status: data.status });
        if (data.status === 'INPROGRESS') setBuildStep((previous) => Math.max(previous, 0)); // cloning prints no logs
        return;
      }
      stopRef.current();
      if (data.status === 'READY') print(`Live at ${siteUrl(target.subDomain)}`);
      finishBuild(target, data.status);
    }, 2000);

    stopRef.current = () => {
      watching = false;
      clearInterval(timer);
      socket.disconnect();
    };
  }

  function handleDeploy() {
    if (project.sample) runSampleBuild(project);
    else runBuild(project, prepareDeploymentTab());
  }

  async function handleCreate(name, gitURL) {
    let created;
    let tab;
    if (apiOnline) {
      tab = prepareDeploymentTab();
      try {
        created = withStatus(await createProject(name, gitURL));
      } catch (err) {
        tab?.close();
        throw err;
      }
    } else {
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'my-site';
      created = { ...sampleProject(slug, gitURL), id: `sample-${Date.now()}` };
    }
    setProjects((previous) => [created, ...previous.filter((p) => p.sample === created.sample)]);
    setProjectId(created.id);
    dialogRef.current.close();
    if (created.sample) runSampleBuild(created);
    else runBuild(created, tab);
  }

  function handleProjectChange(event) {
    const next = projects.find((p) => p.id === event.target.value);
    setProjectId(next.id);
    setBuildResult('');
    setLogs(`Press Deploy to build ${next.name}.`);
  }

  return (
    <>
      <Workspace3D
        selected={selectedPart}
        buildStep={buildStep}
        buildResult={buildResult}
        project={project}
        onSelect={pickPart}
        controlRef={controlRef}
      />

      <div className="scroll-stage">
        <div className="workspace-stage-head">
          <div className="workspace-viewport">
            <div className="space-bar">
              <select
                aria-label="Project"
                value={projectId}
                disabled={busy}
                onChange={handleProjectChange}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <span className={`status ${project.status}`} role="status">
                {STATUS[project.status]}
              </span>

              {project.deploymentId && (
                <Link
                  href={`/deployments/${project.deploymentId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-small btn-soft"
                >
                  Open deployment ↗
                </Link>
              )}

              {!project.sample && project.live && (
                <a
                  href={siteUrl(project.subDomain)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-small btn-soft"
                >
                  Open site ↗
                </a>
              )}

              <button
                type="button"
                className="btn btn-small btn-soft"
                disabled={busy}
                onClick={() => dialogRef.current.showModal()}
              >
                New project
              </button>
              <button
                type="button"
                className="btn btn-small btn-light"
                disabled={busy}
                onClick={handleDeploy}
              >
                {busy ? 'Deploying…' : 'Deploy'}
              </button>
            </div>

            {busy && <BuildProgress activeStep={buildStep} status={project.status} />}

            <a className="scroll-cue" href="#workspace-sheet">
              Scroll for details &amp; logs ↓
            </a>

            <div className="space-zoom">
              <button
                type="button"
                className="btn btn-small btn-soft"
                aria-label="Zoom out"
                onClick={() => controlRef.current?.zoomOut()}
              >
                &minus;
              </button>
              <button
                type="button"
                className="btn btn-small btn-soft"
                aria-label="Zoom in"
                onClick={() => controlRef.current?.zoomIn()}
              >
                +
              </button>
              <button
                type="button"
                className="btn btn-small btn-soft"
                onClick={() => controlRef.current?.reset()}
              >
                Reset
              </button>
            </div>
          </div>
        </div>

        {/* Bottom sheet rises over the 3D workspace on scroll */}
        <main className="bottom-sheet" id="workspace-sheet">
          <div className="sheet-handle" aria-hidden="true" />

          <div
            className="dock"
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') movePart(-1);
              if (event.key === 'ArrowRight') movePart(1);
            }}
          >
            <button
              type="button"
              className="btn btn-small btn-soft"
              aria-label="Previous part"
              onClick={() => movePart(-1)}
            >
              &larr;
            </button>
            <div className="tabs" ref={tabsRef}>
              {PARTS.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selectedPart === id}
                  onClick={() => pickPart(id)}
                >
                  {name}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-small btn-soft"
              aria-label="Next part"
              onClick={() => movePart(1)}
            >
              &rarr;
            </button>
          </div>

          <section className="band band-tight">
            <div className="detail">
              <div aria-live="polite">
                <h3>{part.name}</h3>
                <p>{part.text(project)}</p>
                <code>{part.code(project)}</code>
              </div>
              <pre className="log" ref={logRef} tabIndex={0} aria-label="Build output">
                {logs}
              </pre>
            </div>

            <p className="note">
              Drag an object to move it, or drag the space to turn it.{' '}
              {apiOnline
                ? 'Connected to API on :9002. Deploys open in a new page.'
                : 'Showing sample projects and simulated 3D builds (start API on :9002 for live builds).'}
            </p>
          </section>
        </main>
      </div>

      <dialog ref={dialogRef} aria-labelledby="workspace-dialog-title">
        <div className="sea">
          <Wave interactive={false} />
          <h2 id="workspace-dialog-title">New project</h2>
          <ProjectForm
            onLaunch={handleCreate}
            cancel={
              <button type="button" className="btn btn-quiet" onClick={() => dialogRef.current.close()}>
                Cancel
              </button>
            }
          />
        </div>
      </dialog>
    </>
  );
}
