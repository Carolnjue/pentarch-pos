// Code-splitting helper: const Page = lazy(() => import('./Page.jsx'))
import { useEffect, useState } from 'preact/hooks';
import { SkeletonRows } from '../ui/kit.jsx';
import { t } from '../i18n/index.js';

export function lazy(loader) {
  let Comp = null, promise = null;
  // a failed chunk load (flaky network on first install) is retried on the next attempt instead of being cached forever
  const load = () => (promise ||= loader().then((m) => { Comp = m.default; return Comp; }, (e) => { promise = null; throw e; }));
  function Lazy(props) {
    const [failed, setFailed] = useState(false);
    const [, force] = useState(0);
    useEffect(() => {
      let live = true;
      // Comp may have arrived (background preload) between this render and the effect: re-render then too, never wait forever
      if (Comp) { force((n) => n + 1); return; }
      const tryLoad = (n) => load().then(() => live && force((x) => x + 1), () => { if (!live) return; if (n < 3) setTimeout(() => tryLoad(n + 1), 600 * (n + 1)); else setFailed(true); });
      tryLoad(0);
      return () => { live = false; };
    }, []);
    if (!Comp && failed) return <div class="page"><div class="empty"><b>{t('This screen could not be loaded.')}</b><button class="btn" onClick={() => location.reload()}>{t('Reload')}</button></div></div>;
    if (!Comp) return <div class="page"><SkeletonRows n={7} /></div>;
    return <Comp {...props} />;
  }
  Lazy.preload = load;
  return Lazy;
}
