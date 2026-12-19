import { TreasuryProvider, useTreasury } from './store/treasuryStore';
import { Layout } from './components/Layout';
import { OverviewView } from './views/OverviewView';
import { VirtualAccountFactoryView } from './views/VirtualAccountFactoryView';
import { CctpBridgeView } from './views/CctpBridgeView';
import { YieldEngineView } from './views/YieldEngineView';
import { OracleDefenseView } from './views/OracleDefenseView';
import { ProtocolInspectorView } from './views/ProtocolInspectorView';

function TreasuryViewRouter() {
  const { activeView } = useTreasury();

  switch (activeView) {
    case 'overview':
      return <OverviewView />;
    case 'factory':
      return <VirtualAccountFactoryView />;
    case 'cctp':
      return <CctpBridgeView />;
    case 'yield':
      return <YieldEngineView />;
    case 'oracle':
      return <OracleDefenseView />;
    case 'inspector':
      return <ProtocolInspectorView />;
    default:
      return <OverviewView />;
  }
}

export function App() {
  return (
    <TreasuryProvider>
      <Layout>
        <TreasuryViewRouter />
      </Layout>
    </TreasuryProvider>
  );
}

export default App;
