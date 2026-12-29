import Link from 'next/link';
import HeroMatrix from '@/components/HeroMatrix';
import RollbackDemo from '@/components/RollbackDemo';
import Wave from '@/components/Wave';
import { APP_NAME } from '@/lib/config';

const FACTS = [
  { title: 'Watch it happen', text: 'Every line of the build appears as it is printed. If something breaks, the error is at the top, not buried in the log.' },
  { title: 'A failed build changes nothing', text: 'New files go in their own folder. Visitors only move to them after the whole build has worked.' },
  { title: 'Push to deploy', text: 'Connect a GitHub webhook and every push to your main branch goes live by itself.' },
  { title: 'Run your backend too', text: 'An Express app gets its own container. Visitors only move to a new version once it answers.' },
];

const FAQS = [
  {
    q: 'Which projects can I deploy?',
    a: 'Public repositories with an npm build script that writes a static site to a dist folder, such as a standard Vite app, or a Node server that runs with npm start, such as an Express app.',
  },
  {
    q: 'What happens when I deploy again?',
    a: 'The new version is built next to the old one and takes over when it is ready. The address stays the same, and the last 5 versions are kept so you can go back.',
  },
  {
    q: 'Where does my code run?',
    a: 'On your own machine. Each build gets a fresh Docker container that is removed as soon as the build ends. A Node server keeps running in a container of its own.',
  },
  {
    q: 'What if two people deploy at once?',
    a: 'Two builds run side by side and the rest wait in line, oldest first. The line survives a restart.',
  },
];

export default function Home() {
  return (
    <>
      <HeroMatrix />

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
          <Link className="btn btn-light btn-big" href="/new">Deploy a project</Link>
        </div>
        <footer>
          <p>{APP_NAME}</p>
          <p><Link href="/workspace">See a deploy in 3D</Link></p>
        </footer>
      </div>
    </>
  );
}
