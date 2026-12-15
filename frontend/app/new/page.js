'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import ProjectForm from '@/components/ProjectForm';
import Wave from '@/components/Wave';
import { ONLINE } from '@/lib/config';
import { createProject, deploy, openDeploymentTab, prepareDeploymentTab } from '@/lib/api';

export default function NewProject() {
  const router = useRouter();
  const created = useRef(null); // kept when only the deploy failed, so a retry doesn't create a second project
  const [deploymentId, setDeploymentId] = useState(null);

  async function launch(name, gitURL) {
    if (ONLINE) return router.push(`/workspace?build=${(await createProject(name, gitURL)).id}`);
    const tab = prepareDeploymentTab();
    try {
      if (created.current?.name !== name || created.current?.gitURL !== gitURL) {
        created.current = await createProject(name, gitURL);
      }
      const id = await deploy(created.current.id);
      created.current = null;
      setDeploymentId(id);
      openDeploymentTab(id, tab, router);
    } catch (err) {
      tab?.close();
      throw err;
    }
  }

  return (
    <main className="sea launch">
      <Wave />
      <div className="launch-body">
        <h1>New project</h1>
        <p className="lede">Connect a public repository and launch {ONLINE ? 'a build in your browser' : 'an isolated container build'}.</p>
        <ProjectForm onLaunch={launch} showExamples={ONLINE} cancel={<Link href="/projects" className="btn btn-quiet">Cancel</Link>} />
        {deploymentId && (
          <p className="note links">
            Deployment started.{' '}
            <Link href={`/deployments/${deploymentId}`} target="_blank">Open deployment page ↗</Link>
          </p>
        )}
      </div>
    </main>
  );
}
