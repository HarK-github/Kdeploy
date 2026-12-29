import Link from 'next/link';
import HeroMatrix from '@/components/HeroMatrix';
import RollbackDemo from '@/components/RollbackDemo';
import Wave from '@/components/Wave';
import { APP_NAME, ONLINE } from '@/lib/config';

const FACTS = [
  { title: 'Watch it happen', text: 'Every line of the build appears as it is printed. If something breaks, the error is at the top, not buried in the log.' },
  { title: 'A failed build changes nothing', text: 'New files go in their own folder. Visitors only move to them after the whole build has worked.' },
  { title: 'Push to deploy', text: 'Connect a GitHub webhook and every push to your main branch goes live by itself.' },
  { title: 'Add a small backend', text: 'Put a .wasm function in your site and it answers at /api/, with strict time and memory limits.' },
];

const FAQS = [
  {
    q: 'Which projects can I deploy?',
    a: 'Public repositories with an npm build script that writes a static site to a dist folder. A standard Vite app works as it is.',
  },
  {
    q: 'What happens when I deploy again?',
    a: 'The new version is built next to the old one and takes over when it is ready. The address stays the same, and the last 5 versions are kept so you can go back.',
  },
  {
    q: 'Where does my code run?',
    a: 'On your own machine. Each build gets a fresh Docker container that is removed as soon as the build ends.',
  },
  {
    q: 'What if two people deploy at once?',
    a: 'Two builds run side by side and the rest wait in line, oldest first. The line survives a restart.',
  },
];

// Opens /new with the address filled in, so it works before any JavaScript has loaded.
function RepoForm({ id }) {
  return (
    <form action="/new" className="repo-form">
      <label htmlFor={id}>Git repository address</label>
      <input id={id} name="repo" type="url" required placeholder="https://github.com/you/my-site" autoComplete="off" spellCheck={false} />
      <button className="btn btn-light">Deploy</button>
    </form>
  );
}

export default function Home() {
  return (
    <>
      <div className="sea landing-hero">
        <Wave />
        <nav className="nav" aria-label="Main">
          <Link className="brand" href="/">{APP_NAME}</Link>
          <div>
            <Link href="/projects">Projects</Link>
            <Link href="/workspace">Workspace</Link>
            <Link className="btn btn-light btn-small" href="/new">New project</Link>
          </div>
        </nav>
        <div className="hero-body">
          <div>
            <h1>Paste a repo. Get a live site.</h1>
            <p className="lede">
              {ONLINE
                ? 'Try it here: your site is built in this browser tab. Run Kdeploy on your own machine for web addresses, versions and rollback.'
                : 'Your project is built in its own container, on your own machine, and opens at its own address.'}
            </p>
            <RepoForm id="hero-repo" />
          </div>
          <HeroMatrix />
        </div>
      </div>

      <main>
        <section className="paper">
          <div className="wide split">
            <div>
              <h2>Changed your mind? Go back in one click.</h2>
              <p>Every version stays ready. Going back switches the address to it, with nothing to rebuild. Try it here.</p>
            </div>
            <RollbackDemo />
          </div>
        </section>

        <section className="wide facts">
          <h2>Know what your deploy is doing</h2>
          <ul>
            {FACTS.map(({ title, text }) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="wide split" id="faq">
          <h2>Good to know</h2>
          <div className="faq">
            {FAQS.map(({ q, a }, index) => (
              <details key={q} open={index === 0}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <div className="sea closing">
        <Wave flip />
        <div className="copy">
          <h2>What will you put online?</h2>
          <RepoForm id="closing-repo" />
        </div>
        <footer>
          <p>{APP_NAME}</p>
          <p><Link href="/workspace">See a deploy in 3D</Link></p>
        </footer>
      </div>
    </>
  );
}
