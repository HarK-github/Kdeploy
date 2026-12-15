import { APP_NAME } from '@/lib/config';

// A site built in the browser. As a popover it can cover the whole tab without reloading; Esc closes it.
export default function SitePreview({ html, name }) {
  return (
    <div className="preview" id="site-preview" popover="auto">
      <iframe title={`Preview of ${name}`} sandbox="allow-scripts" srcDoc={html} />
      <button type="button" className="btn btn-small preview-expand" aria-label="Expand or shrink the preview" popoverTarget="site-preview" />
      <button type="button" className="preview-badge" aria-label={`Built with ${APP_NAME}. Expand or shrink the preview`} title={`Built with ${APP_NAME}`} popoverTarget="site-preview">
        K
      </button>
    </div>
  );
}
