'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import ProjectForm from '@/components/ProjectForm';
import Wave from '@/components/Wave';
import { ONLINE } from '@/lib/config';
import { createProject, deploy } from '@/lib/api';

export default function NewProject() {
  const router = useRouter();
  const created = useRef(null); // kept when only the deploy failed, so a retry doesn't create a second project

  async function launch(name, gitURL) {
    if (ONLINE) return router.push(`/workspace?build=${(await createProject(name, gitURL)).id}`);
    if (created.current?.name !== name || created.current?.gitURL !== gitURL) {
      created.current = await createProject(name, gitURL);
    }
    router.push(`/deployments/${await deploy(created.current.id)}`);
    created.current = null;
  }

  return (
    <main className="sea launch">
      <Wave />
      <div className="launch-body">
        <h1>What are we deploying?</h1>
        <p className="lede">Any public repository whose npm run build makes a static site in dist{ONLINE ? '' : ', or whose npm start runs a Node server'}.</p>
        <ProjectForm onLaunch={launch} showExamples={ONLINE} cancel={<Link href="/projects" className="btn btn-quiet">Cancel</Link>} />
      </div>
    </main>
  );
}
