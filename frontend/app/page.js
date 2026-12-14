import Link from 'next/link';
import Wave from '@/components/Wave';
import BuildProgress from '@/components/BuildProgress';

const FAQS = [
  {
    q: 'How does Kdeploy isolate each build?',
    a: 'Every deploy launches a fresh container with its own repository URL, project ID and deployment ID. It is removed as soon as the build ends.',
  },
  {
    q: 'How do real-time logs reach the browser?',
    a: 'Inside the container, build output is published to a Redis channel for the project. The API server listens to those channels and forwards every chunk over Socket.IO on port 9002.',
  },
  {
    q: 'What happens when a subdomain receives traffic?',
    a: 'The reverse proxy on port 8001 reads the hostname, takes the subdomain, and streams the matching static files from S3 storage. No container has to start.',
  },
  {
    q: 'Which projects can I deploy?',
    a: 'Public repositories with an npm build script that outputs static files to a dist folder, such as a Vite app.',
  },
  {
    q: 'What happens when I deploy again?',
    a: "The new build runs in its own container and replaces the project's files once it succeeds. The URL stays the same.",
  },
];

export default function Home() {
  return (
    <>
      <div className="sea landing-hero">
        <Wave />
        <nav className="nav" aria-label="Main">
          <Link className="brand" href="/">Kdeploy</Link>
          <div>
            <Link href="/workspace">Workspace</Link>
            <Link href="/projects">Projects</Link>
            <a href="#faq">FAQ</a>
            <Link className="btn btn-light btn-small" href="/new">New project</Link>
          </div>
        </nav>
        <div className="copy">
          <h1>Deploy once.<br />Containers ignite and route.</h1>
          <p className="lede">
            Connect a Git repository, spin up an isolated Docker build container, and stream every line of output live to an instant subdomain.
          </p>
          <div className="actions">
            <Link className="btn btn-dark" href="/new">Deploy a project</Link>
            <Link className="btn btn-light" href="/workspace">
              Open workspace
            </Link>
          </div>
          <p className="links">
            <a href="#services">See the architecture</a> &middot; <a href="#faq">Read the FAQ</a>
          </p>
        </div>
      </div>

      <main>
        <section className="band">
          <h2>Atomic provisioning</h2>
          <ul className="columns">
            <li>
              <h3>Isolated runner</h3>
              <p>Fresh container per deploy</p>
            </li>
            <li>
              <h3>Zero bleed disk</h3>
              <p>Auto-removed after the build</p>
            </li>
            <li>
              <h3>Instant proxy</h3>
              <p>Subdomain served on port 8001</p>
            </li>
          </ul>
        </section>

        <section className="band">
          <h2>Cold repository to live site in five steps.</h2>
          <BuildProgress activeStep={2} status="INPROGRESS" />
          <div className="actions">
            <Link className="btn btn-soft" href="/workspace">
              Explore 3D pipeline workspace &rarr;
            </Link>
          </div>
        </section>

        <section className="band" id="services">
          <h2>Three decoupled services from source to live site.</h2>
          <ul className="columns">
            <li>
              <h3>Git import</h3>
              <p>Add any public HTTPS repository URL and get a unique subdomain on creation.</p>
              <code>POST /project</code>
            </li>
            <li>
              <h3>Docker containers</h3>
              <p>Each deploy starts an isolated container that clones, installs, builds and uploads the output to S3 storage.</p>
              <code>POST /deploy</code>
            </li>
            <li>
              <h3>Live socket logs</h3>
              <p>Container output streams over Redis and Socket.IO, straight to your browser.</p>
              <code>Socket.IO :9002</code>
            </li>
          </ul>
        </section>

        <section className="band">
          <h2>Predictable container concurrency as your team ships.</h2>
          <ul className="columns">
            <li>
              <h3>Hobby</h3>
              <p className="price">$0</p>
              <p>1 concurrent container, 7-day log archive, subdomain routing</p>
            </li>
            <li>
              <h3>Pro</h3>
              <p className="price">$29</p>
              <p>5 concurrent containers, 30-day log archive, custom subdomains and instant rollbacks</p>
            </li>
            <li>
              <h3>Scale</h3>
              <p className="price">$99</p>
              <p>20 concurrent containers, 365-day log retention, dedicated warm pool and priority routing</p>
            </li>
          </ul>
        </section>

        <section className="band" id="faq">
          <h2>Runtime mechanics.</h2>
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
          <h2>Ship from a Git URL without provisioning a single server.</h2>
          <p className="lede">
            Create a project, trigger an isolated container, and inspect live output in seconds.
          </p>
          <div className="actions">
            <Link className="btn btn-dark" href="/new">Start new project</Link>
            <Link className="btn btn-light" href="/projects">
              View projects
            </Link>
          </div>
        </div>
        <footer>
          <p>Kdeploy, ephemeral container hosting</p>
          <p>Docker, S3 storage, Socket.IO</p>
        </footer>
      </div>
    </>
  );
}
