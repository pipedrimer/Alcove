import { lazy, Suspense } from 'react';
import { AlcoveProvider, useAlcove } from './store/alcoveStore';
import { Layout } from './components/Layout';
import { OverviewView } from './views/OverviewView';
import type { NavViewId } from './types/alcove';

const VIEWS: Record<NavViewId, React.ComponentType> = {
  overview: OverviewView,
  accounts: lazy(() => import('./views/AccountsView').then((m) => ({ default: m.AccountsView }))),
  statements: lazy(() =>
    import('./views/StatementsView').then((m) => ({ default: m.StatementsView }))
  ),
  proofs: lazy(() => import('./views/ProofsView').then((m) => ({ default: m.ProofsView }))),
};

function CurrentView() {
  const { activeView } = useAlcove();
  const View = VIEWS[activeView];
  return (
    <Suspense fallback={<p className="text-sm text-[#5C5C58]">Loading…</p>}>
      <View />
    </Suspense>
  );
}

export function App() {
  return (
    <AlcoveProvider>
      <Layout>
        <CurrentView />
      </Layout>
    </AlcoveProvider>
  );
}

export default App;
