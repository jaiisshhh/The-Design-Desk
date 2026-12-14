import { Link, useRouteError, useLocation } from 'react-router';
import { Compass, TriangleAlert } from 'lucide-react';
import { useDocumentTitle, Loading } from '../components/common/ui.jsx';
import { isChunkError, reloadForStaleChunk } from '../services/chunkRecovery.js';

export default function NotFound({ what = 'page' }) {
  const { pathname } = useLocation();
  useDocumentTitle('Not found');
  return (
    <div className="page page-narrow">
      <div className="empty" style={{ marginTop: 40 }}>
        <Compass aria-hidden="true" />
        <h3>This {what} does not exist</h3>
        <p>
          Nothing lives at <code>{pathname}</code>. It may have been renamed. Try search (Ctrl/⌘ K) or start from the roadmap.
        </p>
        <div className="btn-row" style={{ justifyContent: 'center', marginTop: 14 }}>
          <Link className="btn btn-primary" to="/roadmap">
            Open the roadmap
          </Link>
          <Link className="btn" to="/">
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}

export function RouteError() {
  const err = useRouteError();
  // A newer version was deployed while this tab was open: reload to fetch it.
  if (isChunkError(err) && reloadForStaleChunk(err)) return <Loading label="Loading the latest version…" />;
  return (
    <div className="page page-narrow">
      <div className="empty" style={{ marginTop: 40 }}>
        <TriangleAlert aria-hidden="true" />
        <h3>Something went wrong</h3>
        <p>{err?.statusText || err?.message || 'An unexpected error occurred while rendering this page.'}</p>
        <div className="btn-row" style={{ justifyContent: 'center', marginTop: 14 }}>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Try again
          </button>
          <a className="btn" href="/">
            Home
          </a>
        </div>
      </div>
    </div>
  );
}
