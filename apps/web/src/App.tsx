import { lazy, Suspense } from 'react';
import { TreasuryProvider, useTreasury } from './store/treasuryStore';
import { Layout } from './components/Layout';
import { OverviewView } from './views/OverviewView';
import type { NavViewId } from './types/treasury';

const VIEWS: Record<NavViewId, React.ComponentType> = {
  overview: OverviewView,
  factory: lazy(() =>
    import('./views/VirtualAccountFactoryView').then((m) => ({ default: m.VirtualAccountFactoryView }))
  ),
  cctp: lazy(() => import('./views/CctpBridgeView').then((m) => ({ default: m.CctpBridgeView }))),
  yield: lazy(() => import('./views/YieldEngineView').then((m) => ({ default: m.YieldEngineView }))),
  oracle: lazy(() =>
    import('./views/OracleDefenseView').then((m) => ({ default: m.OracleDefenseView }))
  ),
  inspector: lazy(() =>
    import('./views/ProtocolInspectorView').then((m) => ({ default: m.ProtocolInspectorView }))
  ),
};

function CurrentView() {
  const { activeView } = useTreasury();
  const View = VIEWS[activeView];
  return (
    <Suspense fallback={<p className="text-sm text-[#5C5C58]">Loading…</p>}>
      <View />
    </Suspense>
  );
}

export function App() {
  return (
    <TreasuryProvider>
      <Layout>
        <CurrentView />
      </Layout>
    </TreasuryProvider>
  );
}

export default App;
