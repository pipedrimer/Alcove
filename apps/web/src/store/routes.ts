import { useCallback, useEffect, useState } from 'react';
import type { NavViewId } from '../types/treasury';

export interface RouteInfo {
  id: NavViewId;
  path: string;
  label: string;
  title: string;
}

export const ROUTES: RouteInfo[] = [
  { id: 'overview', path: '/', label: 'Overview', title: 'MuxSweep: one Stellar vault, many deposit addresses' },
  { id: 'factory', path: '/accounts', label: 'Accounts', title: 'Accounts | MuxSweep' },
  { id: 'cctp', path: '/bridge', label: 'Bridge', title: 'Bridge simulation | MuxSweep' },
  { id: 'yield', path: '/yield', label: 'Yield', title: 'Yield | MuxSweep' },
  { id: 'oracle', path: '/safety', label: 'Safety', title: 'Safety | MuxSweep' },
  { id: 'inspector', path: '/proofs', label: 'Proofs', title: 'Proofs | MuxSweep' },
];

export const pathForView = (id: NavViewId): string =>
  ROUTES.find((route) => route.id === id)?.path ?? '/';

function currentView(): NavViewId {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return ROUTES.find((route) => route.path === path)?.id ?? 'overview';
}

export function useRoute(): [NavViewId, (view: NavViewId) => void] {
  const [view, setView] = useState<NavViewId>(currentView);

  useEffect(() => {
    const onPopState = () => setView(currentView());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.title = ROUTES.find((route) => route.id === view)?.title ?? 'MuxSweep';
  }, [view]);

  const navigate = useCallback((next: NavViewId) => {
    const path = pathForView(next);
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
    setView(next);
    window.scrollTo({ top: 0 });
  }, []);

  return [view, navigate];
}
