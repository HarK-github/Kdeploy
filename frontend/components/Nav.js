'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Wave from '@/components/Wave';

export default function Nav() {
  const pathname = usePathname();
  if (pathname === '/') return null;

  return (
    <header className="sea sub-banner">
      <Wave interactive={false} />
      <nav className="nav" aria-label="Main">
        <Link className="brand" href="/">Kdeploy</Link>
        <div>
          <Link href="/workspace" aria-current={pathname === '/workspace' ? 'page' : undefined}>
            Workspace
          </Link>
          <Link href="/projects" aria-current={pathname === '/projects' ? 'page' : undefined}>
            Projects
          </Link>
          <Link className="btn btn-light btn-small" href="/new">
            New project
          </Link>
        </div>
      </nav>
    </header>
  );
}
