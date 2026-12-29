// A small, live picture of a deployed site: the real page, scaled down. zoom is how much smaller.
export default function SiteFrame({ url, name, zoom = 0.3, children }) {
  return (
    <div className="site-frame" style={{ '--zoom': zoom }}>
      {url ? (
        // credentialless: our pages are cross-origin isolated, which blocks normal frames.
        <iframe
          key={url}
          src={url}
          title={`Preview of ${name}`}
          loading="lazy"
          tabIndex={-1}
          sandbox="allow-scripts allow-same-origin"
          credentialless
        />
      ) : (
        <p>{children}</p>
      )}
    </div>
  );
}
