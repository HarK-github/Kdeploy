'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import Wave from '@/components/Wave';
import { getLogin, signOut } from '@/lib/api';
import { APP_NAME, ONLINE } from '@/lib/config';

export default function Nav() {
  const pathname = usePathname();
  const [login, setLogin] = useState(null);
  const isLanding = pathname === '/';

  useEffect(() => {
    if (!ONLINE && !isLanding) getLogin().then(setLogin).catch(() => {});
  }, [isLanding]);

  if (isLanding) return null;

  return (
    <header className="sea sub-banner">
      <Wave interactive={false} />
      <nav className="nav" aria-label="Main">
        <Link className="brand" href="/">{APP_NAME}</Link>
        <div>
          <Link href="/workspace" aria-current={pathname === '/workspace' ? 'page' : undefined}>
            Workspace
          </Link>
          <Link href="/projects" aria-current={pathname === '/projects' ? 'page' : undefined}>
            Projects
          </Link>
          {login && (
            <button type="button" className="btn btn-soft btn-small" onClick={() => signOut().then(() => location.assign('/'))}>
              Sign out {login}
            </button>
          )}
          <Link className="btn btn-light btn-small" href="/new">
            New project
          </Link>
        </div>
      </nav>
    </header>
  );
}
