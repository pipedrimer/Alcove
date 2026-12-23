import { useMemo, useState } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, Search } from 'lucide-react';
import { useTreasury } from '../store/treasuryStore';
import {
  encodeMuxedContractAddress,
  inspectMuxedContractAddress,
  MAX_U64,
} from '../lib/muxedAddress';
import { CopyChip, HoverHint, WAddressTerm } from '../components/ui/Primitives';
import { formatAddress, formatNumber } from '../lib/format';

type CodeTabId = 'rust' | 'typescript' | 'cli';

type EcosystemCategory =
  | 'MuxSweep'
  | 'Circle CCTP'
  | 'Assets'
  | 'DeFi'
  | 'Oracles'
  | 'Base Sepolia';

interface EcosystemContractEntry {
  name: string;
  role: string;
  category: EcosystemCategory;
  address: string;
  explorer: 'stellar' | 'basescan';
}

const ECOSYSTEM_CATEGORIES: Array<'All' | EcosystemCategory> = [
  'All',
  'MuxSweep',
  'Circle CCTP',
  'Assets',
  'DeFi',
  'Oracles',
  'Base Sepolia',
];

const CATEGORY_PILL_STYLES: Record<EcosystemCategory, string> = {
  MuxSweep: 'bg-[#F5F4F0] text-[#111111] border border-[#DCDCD6]',
  'Circle CCTP': 'bg-[#EFF6FF] text-[#1D4ED8]',
  Assets: 'bg-[#ECFDF5] text-[#065F46]',
  DeFi: 'bg-[#ECFDF5] text-[#065F46]',
  Oracles: 'bg-[#FFFBEB] text-[#92400E]',
  'Base Sepolia': 'bg-[#EFF6FF] text-[#1D4ED8]',
};

const BASESCAN_SEPOLIA_BASE = 'https://sepolia.basescan.org';

const LIVE_DEFAULT_W_ADDRESS =
  'WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO';

const DEPLOYED_CONTRACTS = [
  {
    name: 'OmnibusVault',
    role: 'CAP-0084 virtual sub-accounts & O(1) share accounting',
    contractId: 'CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A',
  },
  {
    name: 'OracleGuard',
    role: 'Dual-oracle SEP-40 circuit breaker & freshness checks',
    contractId: 'CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F',
  },
  {
    name: 'YieldAdapter',
    role: 'Automated sweep router for Blend v2.1 & yield reserves',
    contractId: 'CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK',
  },
] as const;

const EXECUTION_PROOFS = [
  {
    num: '01',
    action: 'Live W... Deposit',
    result: '100 XLM → #1001, auto-swept 90 XLM',
    txHash: '889106d733bbe52a675eb1d69bd759511fada57fd902747cc8e97d77a725308d',
  },
  {
    num: '02',
    action: 'Fund Yield Reserve',
    result: '50 XLM streamed into YieldAdapter reserve',
    txHash: '8f69454c9476d843d76ff969e4bfb4b76d6671ff04094c13229cefc7beb053e0',
  },
  {
    num: '03',
    action: 'O(1) Yield Harvest',
    result: 'share_price_ray appreciated in 1 write',
    txHash: 'f1fc97c7054013d046e4f2ced428e9db68e38a8c4a029d5a0d0c05053163a9a5',
  },
  {
    num: '04',
    action: 'Trip SEP-40 Circuit Breaker',
    result: 'Divergence flagged (DIVERGE); sweeps paused',
    txHash: 'dbf35487c9b46eaafe7a5ace2ae4912fd33d810bd099e03dd3b60b9b86c9949e',
  },
  {
    num: '05',
    action: 'Withdraw While Breaker Tripped',
    result: '25 XLM exited (oracle_healthy_at_exit: false)',
    txHash: '174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115',
  },
  {
    num: '06',
    action: 'Reset Circuit Breaker',
    result: 'Normal feeds restored; auto-sweeps re-armed',
    txHash: '3f4808eea234efb535bdf23a9eb247b44f7976dc907ef1db97b82cf83f5ec90c',
  },
  {
    num: '07',
    action: 'Browser-Signed Live W... Deposit',
    result: '5 XLM deposited straight from Web UI (Friendbot wallet → ledger #6337834)',
    txHash: 'a2d72d48e9fd298f91b1d07ef2ca88a092bf7c11ef4889e47e881be45d65e28e',
  },
] as const;

const PRESET_MUX_IDS: ReadonlyArray<{ label: string; value: string }> = [
  { label: '#42', value: '42' },
  { label: '#1001', value: '1001' },
  { label: '#999999', value: '999999' },
  { label: 'u64 max', value: MAX_U64.toString() },
];

export function ProtocolInspectorView() {
  const { protocolConfig, testnetLedger } = useTreasury();

  const [wInput, setWInput] = useState<string>(LIVE_DEFAULT_W_ADDRESS);
  const [customMuxId, setCustomMuxId] = useState<string>('1001');
  const [deriveError, setDeriveError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CodeTabId>('rust');
  const [copiedTab, setCopiedTab] = useState<CodeTabId | null>(null);
  const [directoryQuery, setDirectoryQuery] = useState<string>('');
  const [directoryCategory, setDirectoryCategory] = useState<'All' | EcosystemCategory>('All');

  const ecosystemDirectory = useMemo<EcosystemContractEntry[]>(
    () => [
      {
        name: 'OmnibusVault',
        role: 'CAP-0084 virtual W... sub-accounts & O(1) share accounting',
        category: 'MuxSweep',
        address: protocolConfig.omnibusVaultId,
        explorer: 'stellar',
      },
      {
        name: 'OracleGuard',
        role: 'Dual-oracle SEP-40 circuit breaker & freshness verification',
        category: 'MuxSweep',
        address: protocolConfig.oracleGuardId,
        explorer: 'stellar',
      },
      {
        name: 'YieldAdapter',
        role: 'Automated sweep router for Blend v2.1 & yield reserves',
        category: 'MuxSweep',
        address: protocolConfig.yieldAdapterId,
        explorer: 'stellar',
      },
      {
        name: 'TokenMessengerMinter',
        role: 'Circle CCTP Domain 27 burn/mint messenger on Stellar Testnet',
        category: 'Circle CCTP',
        address: protocolConfig.cctpTokenMessengerMinterId,
        explorer: 'stellar',
      },
      {
        name: 'MessageTransmitter',
        role: 'Circle Iris attestation verifier for cross-chain settlement',
        category: 'Circle CCTP',
        address: protocolConfig.cctpMessageTransmitterId,
        explorer: 'stellar',
      },
      {
        name: 'CctpForwarder',
        role: 'CCTP hook forwarder routing inbound USDC to W... sub-accounts',
        category: 'Circle CCTP',
        address: protocolConfig.cctpForwarderId,
        explorer: 'stellar',
      },
      {
        name: 'USDC SAC',
        role: 'Stellar Asset Contract for Circle Testnet USDC',
        category: 'Assets',
        address: protocolConfig.usdcAssetId,
        explorer: 'stellar',
      },
      {
        name: 'XLM SAC',
        role: 'Stellar Asset Contract for native XLM',
        category: 'Assets',
        address: protocolConfig.xlmAssetId,
        explorer: 'stellar',
      },
      {
        name: 'Blend TestnetV2 Pool',
        role: 'Institutional lending & backstop liquidity pool',
        category: 'DeFi',
        address: protocolConfig.blendTestnetPoolId,
        explorer: 'stellar',
      },
      {
        name: 'Reflector External Oracle',
        role: 'SEP-40 external CEX/FX consensus price feed',
        category: 'Oracles',
        address: protocolConfig.reflectorExternalOracleId,
        explorer: 'stellar',
      },
      {
        name: 'Reflector Stellar DEX Oracle',
        role: 'SEP-40 on-chain Stellar DEX reference price feed',
        category: 'Oracles',
        address: protocolConfig.reflectorDexOracleId,
        explorer: 'stellar',
      },
      {
        name: 'Base Sepolia TokenMessengerV2',
        role: 'CCTP v2 source burn contract on Base Sepolia (Domain 6)',
        category: 'Base Sepolia',
        address: protocolConfig.baseSepoliaTokenMessengerV2,
        explorer: 'basescan',
      },
      {
        name: 'Base Sepolia USDC',
        role: 'ERC-20 Testnet USDC source token on Base Sepolia',
        category: 'Base Sepolia',
        address: protocolConfig.baseSepoliaUsdc,
        explorer: 'basescan',
      },
    ],
    [protocolConfig]
  );

  const filteredDirectory = useMemo(() => {
    const q = directoryQuery.trim().toLowerCase();
    return ecosystemDirectory.filter((item) => {
      if (directoryCategory !== 'All' && item.category !== directoryCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.role.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.address.toLowerCase().includes(q)
      );
    });
  }, [directoryCategory, directoryQuery, ecosystemDirectory]);

  const breakdown = useMemo(() => inspectMuxedContractAddress(wInput), [wInput]);

  const deriveFromId = (rawId: string) => {
    setCustomMuxId(rawId);
    const trimmed = rawId.trim();
    if (!/^\d+$/.test(trimmed)) {
      setDeriveError('Enter an unsigned integer (u64).');
      return;
    }
    try {
      const parsed = BigInt(trimmed);
      if (parsed < 0n || parsed > MAX_U64) {
        setDeriveError(`Must be ≤ ${MAX_U64.toString()}`);
        return;
      }
      const encoded = encodeMuxedContractAddress(protocolConfig.omnibusVaultId, parsed);
      setWInput(encoded);
      setDeriveError(null);
    } catch {
      setDeriveError('Unable to encode sub-account ID.');
    }
  };

  const activeW = breakdown.valid ? breakdown.wAddress : LIVE_DEFAULT_W_ADDRESS;
  const activeMuxId = breakdown.valid ? breakdown.muxIdDecimal : '1001';

  const snippets = useMemo<Record<CodeTabId, { label: string; code: string }>>(
    () => ({
      rust: {
        label: 'Rust soroban-sdk 30.1.0',
        code: `use soroban_sdk::{contractimpl, token, Address, Env, MuxedAddress};

#[contractimpl]
impl OmnibusVault {
    pub fn deposit_muxed(env: Env, from: Address, to: MuxedAddress, amount: i128) -> u64 {
        assert!(amount > 0 && to.address() == env.current_contract_address());
        from.require_auth();

        let muxed_id: u64 = to.id().unwrap_or(0);
        let config = load_config(&env);

        token::Client::new(&env, &config.asset)
            .transfer(&from, &env.current_contract_address(), &amount);

        credit_sub_account(&env, muxed_id, amount);
        try_auto_sweep(&env, &config); // Guarded by SEP-40 OracleGuard
        muxed_id
    }
}`,
      },
      typescript: {
        label: 'TypeScript SDK 17.5.0',
        code: `import { StrKey, encodeMuxedContractAddress } from '@stellar/stellar-sdk';

const OMNIBUS_VAULT = '${protocolConfig.omnibusVaultId}';
const SUB_ACCOUNT_ID = '${activeMuxId}';

// Generate a virtual W... address in 0ms & $0.00 gas (CAP-0084)
const wAddress = encodeMuxedContractAddress(OMNIBUS_VAULT, SUB_ACCOUNT_ID);
// => '${activeW}'

console.assert(StrKey.isValidMuxedContract(wAddress));`,
      },
      cli: {
        label: 'Stellar CLI 30.1.0',
        code: `# Deposit directly into CAP-0084 W... sub-account #${activeMuxId}
stellar contract invoke \\
  --id ${protocolConfig.omnibusVaultId} \\
  --source treasury-depositor \\
  --network testnet \\
  -- deposit_muxed \\
  --from treasury-depositor \\
  --to ${activeW} \\
  --amount 1000000000

# Verify SEP-40 OracleGuard status
stellar contract invoke \\
  --id ${protocolConfig.oracleGuardId} \\
  --network testnet \\
  -- check_safety`,
      },
    }),
    [activeMuxId, activeW, protocolConfig.omnibusVaultId, protocolConfig.oracleGuardId]
  );

  const handleCopyCode = async (tab: CodeTabId) => {
    try {
      await navigator.clipboard.writeText(snippets[tab].code);
      setCopiedTab(tab);
      window.setTimeout(() => setCopiedTab(null), 1600);
    } catch {
      // Ignore clipboard failures gracefully
    }
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-editorial text-4xl leading-[1.1] tracking-tight text-[#111111]">
            On-Chain Proofs
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#5C5C58]">
            Every contract and proof transaction below is deployed and verifiable live on Stellar
            Testnet (Protocol 30).
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-full border border-[#E6E5DF] bg-white px-3.5 py-1.5 font-mono text-xs text-[#5C5C58] self-start sm:self-auto">
          <span className="h-2 w-2 rounded-full bg-[#065F46]" aria-hidden="true" />
          {testnetLedger
            ? `Testnet Ledger #${formatNumber(testnetLedger)}`
            : 'Stellar Testnet · Protocol 30'}
        </div>
      </div>

      {/* Card 1: Verified Live Stellar Testnet Contracts & Transactions */}
      <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 space-y-8">
        {/* Deployed Contracts Table */}
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#F0EFEA]">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">
                Deployed Protocol 30 Contracts
              </h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                Live Soroban smart contracts verified on Stellar Testnet
              </p>
            </div>
            <span className="inline-flex items-center rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-medium text-[#065F46]">
              3 Live Contracts
            </span>
          </div>

          {/* Mobile Stacked Card List (< md) */}
          <div className="md:hidden divide-y divide-[#F0EFEA]">
            {DEPLOYED_CONTRACTS.map((item) => (
              <div key={item.contractId} className="py-4 first:pt-4 last:pb-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-[#111111]">{item.name}</span>
                  <a
                    href={`${protocolConfig.stellarExpertBase}/contract/${item.contractId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    Stellar Expert
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
                <p className="mt-1 text-xs text-[#8A8A84]">{item.role}</p>
                <div className="mt-2.5">
                  <CopyChip
                    value={item.contractId}
                    display={formatAddress(item.contractId, 8, 6)}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#F0EFEA] text-xs font-medium text-[#8A8A84]">
                  <th className="py-3 pr-4 font-medium">Contract</th>
                  <th className="py-3 px-4 font-medium">Contract ID</th>
                  <th className="py-3 pl-4 text-right font-medium">Explorer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EFEA]">
                {DEPLOYED_CONTRACTS.map((item) => (
                  <tr key={item.contractId}>
                    <td className="py-4 pr-4">
                      <div className="font-semibold text-[#111111]">{item.name}</div>
                      <div className="mt-0.5 text-xs text-[#8A8A84]">{item.role}</div>
                    </td>
                    <td className="py-4 px-4">
                      <CopyChip
                        value={item.contractId}
                        display={formatAddress(item.contractId, 10, 8)}
                      />
                    </td>
                    <td className="py-4 pl-4 text-right whitespace-nowrap">
                      <a
                        href={`${protocolConfig.stellarExpertBase}/contract/${item.contractId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        Stellar Expert
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Confirmed Live Execution Proofs Table */}
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#F0EFEA]">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">
                Confirmed Live Execution Proofs
              </h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                End-to-end on-chain proof sequence from W... deposit to open withdrawal under
                oracle trip
              </p>
            </div>
            <span className="inline-flex items-center rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-xs font-medium text-[#1D4ED8]">
              {EXECUTION_PROOFS.length} Confirmed Txs
            </span>
          </div>

          {/* Mobile Stacked Card List (< md) */}
          <div className="md:hidden divide-y divide-[#F0EFEA]">
            {EXECUTION_PROOFS.map((proof) => (
              <div key={proof.txHash} className="py-4 first:pt-4 last:pb-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 text-sm font-medium text-[#111111]">
                    <span className="font-mono text-xs text-[#8A8A84] mr-1.5">#{proof.num} ·</span>
                    <span>{proof.action}</span>
                  </div>
                  <a
                    href={`${protocolConfig.stellarExpertBase}/tx/${proof.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 font-mono text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    View Tx
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">{proof.result}</p>
                <div className="mt-2.5">
                  <CopyChip
                    value={proof.txHash}
                    display={formatAddress(proof.txHash, 8, 6)}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#F0EFEA] text-xs font-medium text-[#8A8A84]">
                  <th className="py-3 pr-3 font-medium">#</th>
                  <th className="py-3 px-3 font-medium">Action</th>
                  <th className="py-3 px-3 font-medium">Key On-Chain Result</th>
                  <th className="py-3 pl-3 text-right font-medium">Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EFEA]">
                {EXECUTION_PROOFS.map((proof) => (
                  <tr key={proof.txHash}>
                    <td className="py-3.5 pr-3 font-mono text-xs text-[#8A8A84]">{proof.num}</td>
                    <td className="py-3.5 px-3 font-medium text-[#111111] whitespace-nowrap">
                      {proof.action}
                    </td>
                    <td className="py-3.5 px-3 text-xs text-[#5C5C58]">{proof.result}</td>
                    <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2.5">
                        <CopyChip
                          value={proof.txHash}
                          display={formatAddress(proof.txHash, 6, 4)}
                        />
                        <a
                          href={`${protocolConfig.stellarExpertBase}/tx/${proof.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#1D4ED8] hover:underline"
                        >
                          View Tx
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Card 2: Ecosystem Contracts Directory */}
      <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-4 border-b border-[#F0EFEA]">
          <div>
            <h2 className="text-base font-semibold text-[#111111]">
              Ecosystem Contracts Directory
            </h2>
            <p className="mt-0.5 text-xs text-[#8A8A84]">
              All {ecosystemDirectory.length} live verified Stellar Testnet &amp; Base Sepolia
              addresses powering MuxSweep
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A8A84]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={directoryQuery}
              onChange={(e) => setDirectoryQuery(e.target.value)}
              placeholder="Search contracts or addresses…"
              aria-label="Search ecosystem contracts"
              className="h-9 w-full rounded-lg border border-[#DCDCD6] bg-[#F7F6F3] pl-8 pr-3 text-xs text-[#111111] placeholder:text-[#8A8A84] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {ECOSYSTEM_CATEGORIES.map((category) => {
            const active = directoryCategory === category;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setDirectoryCategory(category)}
                className={`pressable rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#111111] text-white'
                    : 'border border-[#E6E5DF] bg-[#F7F6F3] text-[#5C5C58] hover:bg-[#EFECE6] hover:text-[#111111]'
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>

        {/* Directory Table & Mobile List */}
        {filteredDirectory.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#8A8A84]">
            No contracts match &ldquo;{directoryQuery}&rdquo;.
          </div>
        ) : (
          <>
            {/* Mobile Stacked Card List (< md) */}
            <div className="md:hidden divide-y divide-[#F0EFEA]">
              {filteredDirectory.map((entry) => {
                const explorerHref =
                  entry.explorer === 'basescan'
                    ? `${BASESCAN_SEPOLIA_BASE}/address/${entry.address}`
                    : `${protocolConfig.stellarExpertBase}/contract/${entry.address}`;
                const explorerLabel =
                  entry.explorer === 'basescan' ? 'BaseScan' : 'Stellar Expert';

                return (
                  <div key={`${entry.category}-${entry.name}`} className="py-4 first:pt-2 last:pb-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-sm text-[#111111]">{entry.name}</span>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${CATEGORY_PILL_STYLES[entry.category]}`}
                      >
                        {entry.category}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#8A8A84]">{entry.role}</p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <CopyChip
                        value={entry.address}
                        display={formatAddress(entry.address, 8, 6)}
                      />
                      <a
                        href={explorerHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        {explorerLabel}
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#F0EFEA] text-xs font-medium text-[#8A8A84]">
                    <th className="py-2.5 pr-4 font-medium">Contract</th>
                    <th className="py-2.5 px-3 font-medium">Category</th>
                    <th className="py-2.5 px-3 font-medium">Address</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Explorer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EFEA]">
                  {filteredDirectory.map((entry) => {
                    const explorerHref =
                      entry.explorer === 'basescan'
                        ? `${BASESCAN_SEPOLIA_BASE}/address/${entry.address}`
                        : `${protocolConfig.stellarExpertBase}/contract/${entry.address}`;
                    const explorerLabel =
                      entry.explorer === 'basescan' ? 'BaseScan' : 'Stellar Expert';

                    return (
                      <tr key={`${entry.category}-${entry.name}`}>
                        <td className="py-3.5 pr-4">
                          <div className="font-medium text-[#111111]">{entry.name}</div>
                          <div className="mt-0.5 text-xs text-[#8A8A84]">{entry.role}</div>
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${CATEGORY_PILL_STYLES[entry.category]}`}
                          >
                            {entry.category}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <CopyChip
                            value={entry.address}
                            display={formatAddress(entry.address, 8, 6)}
                          />
                        </td>
                        <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                          <a
                            href={explorerHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            {explorerLabel}
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Card 3: Interactive W... Address Inspector */}
      <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#111111]">
              Interactive <WAddressTerm /> Address Inspector
            </h2>
            <p className="mt-0.5 text-xs text-[#8A8A84]">
              Paste any 69-character CAP-0084 muxed contract address or derive one from a u64
              sub-account ID.
            </p>
          </div>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
              breakdown.valid
                ? 'bg-[#ECFDF5] text-[#065F46]'
                : 'bg-[#FEF2F2] text-[#B91C1C]'
            }`}
          >
            {breakdown.valid ? 'Valid 43-Byte StrKey' : 'Invalid StrKey'}
          </span>
        </div>

        {/* Input + Quick u64 Generator */}
        <div className="space-y-3">
          <div>
            <label
              htmlFor="w-address-inspector-input"
              className="block text-xs font-medium text-[#5C5C58] mb-1.5"
            >
              Muxed Contract Address (69 characters)
            </label>
            <input
              id="w-address-inspector-input"
              type="text"
              value={wInput}
              onChange={(e) => {
                setWInput(e.target.value);
                setDeriveError(null);
              }}
              spellCheck={false}
              className="w-full max-w-full rounded-lg border border-[#DCDCD6] bg-[#F5F4F0] px-3 sm:px-3.5 py-2.5 font-mono text-xs sm:text-sm text-[#111111] focus:border-[#111111] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="u64-derive-input"
              className="text-xs font-medium text-[#5C5C58]"
            >
              Generate from u64 ID:
            </label>
            <input
              id="u64-derive-input"
              type="text"
              inputMode="numeric"
              value={customMuxId}
              onChange={(e) => deriveFromId(e.target.value)}
              placeholder="e.g. 1001"
              className="w-full sm:w-48 rounded-lg border border-[#DCDCD6] bg-white px-2.5 py-1.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESET_MUX_IDS.map((preset) => {
                const button = (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => deriveFromId(preset.value)}
                    className="pressable rounded-md border border-[#DCDCD6] bg-white px-2.5 py-1 font-mono text-xs text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                  >
                    {preset.label}
                  </button>
                );

                if (preset.label === 'u64 max') {
                  return (
                    <HoverHint
                      key={preset.value}
                      title="Maximum 64-Bit Account ID"
                      hint="Tests the largest unsigned 64-bit mux ID (18,446,744,073,709,551,615) using exact BigInt math with zero precision loss."
                      position="top"
                      align="right"
                    >
                      {button}
                    </HoverHint>
                  );
                }

                return button;
              })}
            </div>
            {deriveError && (
              <span className="text-xs font-medium text-[#B91C1C]">{deriveError}</span>
            )}
          </div>
        </div>

        {/* 4 Crisp Muted-Pastel Byte Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <HoverHint
            title="Version Byte (0xB0)"
            hint="Identifies this 69-character StrKey as a CAP-0084 muxed contract address starting with 'W' instead of a standard 'C' contract."
            position="top"
            align="left"
            className="w-full h-full"
          >
            <div className="h-full w-full rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4">
              <div className="text-[11px] font-medium text-[#1D4ED8]">Byte 0 · Version 0xB0</div>
              <div className="mt-2 font-mono text-lg font-semibold text-[#111111]">
                {breakdown.versionByteHex}
              </div>
              <div className="mt-1 text-xs text-[#5C5C58]">
                Prefix{' '}
                <code className="font-mono font-semibold">&apos;{breakdown.versionChar}&apos;</code>{' '}
                (CAP-0084)
              </div>
            </div>
          </HoverHint>

          <div className="h-full w-full rounded-xl border border-[#E6E5DF] bg-[#F5F4F0] p-4">
            <HoverHint
              title="Omnibus Vault Contract Hash"
              hint="The 32-byte Soroban contract address of the shared OmnibusVault where all incoming W... funds settle."
              position="top"
              align="center"
            >
              <span className="cursor-help text-[11px] font-medium text-[#5C5C58] underline decoration-dotted decoration-[#8A8A84] underline-offset-2">
                Bytes 1–32 · 32-Byte Vault Hash
              </span>
            </HoverHint>
            <div className="mt-2">
              {breakdown.valid ? (
                <CopyChip
                  value={breakdown.contractId}
                  display={formatAddress(breakdown.contractId, 7, 6)}
                  className="bg-white/90 text-xs font-semibold"
                />
              ) : (
                <span className="font-mono text-sm font-semibold text-[#111111]">—</span>
              )}
            </div>
            <div className="mt-1.5">
              {breakdown.contractHashHex ? (
                <CopyChip
                  value={`0x${breakdown.contractHashHex}`}
                  display={`0x${breakdown.contractHashHex.slice(0, 14)}…`}
                  className="bg-white/90 text-[10.5px] text-[#5C5C58]"
                />
              ) : (
                <span className="font-mono text-[11px] text-[#8A8A84]">—</span>
              )}
            </div>
          </div>

          <HoverHint
            title="Sub-Account Mux ID (u64)"
            hint={
              breakdown.valid
                ? `8-byte big-endian u64 tag (#${breakdown.muxIdDecimal} · ${breakdown.muxIdHex}) routing deposits without deploying a new contract.`
                : 'An 8-byte big-endian unsigned integer that tags which virtual customer sub-account receives the deposit—no new contract needed.'
            }
            position="top"
            align="center"
            className="w-full h-full"
          >
            <div className="h-full w-full rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
              <div className="text-[11px] font-medium text-[#92400E]">
                Bytes 33–40 · 8-Byte Sub-Account ID
              </div>
              <div
                title={breakdown.valid ? `#${breakdown.muxIdDecimal}` : undefined}
                className={`mt-2 font-mono font-semibold text-[#111111] tabular-nums break-all ${
                  breakdown.valid && breakdown.muxIdDecimal.length > 10
                    ? 'text-xs leading-5'
                    : 'text-lg'
                }`}
              >
                #{breakdown.valid ? breakdown.muxIdDecimal : '—'}
              </div>
              <div className="mt-1 font-mono text-[11px] text-[#5C5C58] break-all">
                {breakdown.valid ? breakdown.muxIdHex : '—'}
              </div>
            </div>
          </HoverHint>

          <HoverHint
            title="CRC16-XModem Checksum"
            hint="A 2-byte error-detection code that catches address typos immediately before any funds are sent on Stellar."
            position="top"
            align="right"
            className="w-full h-full"
          >
            <div
              className={`h-full w-full rounded-xl border p-4 ${
                breakdown.crc16Valid
                  ? 'border-[#A7F3D0] bg-[#ECFDF5]'
                  : 'border-[#FECACA] bg-[#FEF2F2]'
              }`}
            >
              <div
                className={`text-[11px] font-medium ${
                  breakdown.crc16Valid ? 'text-[#065F46]' : 'text-[#B91C1C]'
                }`}
              >
                Bytes 41–42 · CRC16 Checksum
              </div>
              <div className="mt-2 font-mono text-lg font-semibold text-[#111111]">
                {breakdown.crc16Hex}
              </div>
              <div
                className={`mt-1 text-xs ${
                  breakdown.crc16Valid ? 'text-[#065F46]' : 'text-[#B91C1C]'
                }`}
              >
                {breakdown.crc16Valid ? 'XModem verified' : 'Checksum invalid'}
              </div>
            </div>
          </HoverHint>
        </div>
      </section>

      {/* Card 3: Collapsible Developer Integration Snippets */}
      <details className="group max-w-full rounded-xl border border-[#E6E5DF] bg-white">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-4 sm:p-6 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#111111]">
              Developer Integration Snippets
            </h2>
            <p className="mt-0.5 text-xs text-[#8A8A84]">
              Copy-ready examples for Rust soroban-sdk 30.1.0, TypeScript SDK 17.5.0, and Stellar
              CLI 30.1.0
            </p>
          </div>
          <ChevronDown
            className="h-5 w-5 shrink-0 text-[#8A8A84] transition-transform duration-200 group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        <div className="min-w-0 border-t border-[#F0EFEA] px-4 pb-4 pt-4 sm:px-6 sm:pb-6 sm:pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-[#F5F4F0] p-1">
              {(['rust', 'typescript', 'cli'] as CodeTabId[]).map((tab) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-white text-[#111111] shadow-xs'
                        : 'text-[#5C5C58] hover:text-[#111111]'
                    }`}
                  >
                    {snippets[tab].label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => handleCopyCode(activeTab)}
              className="pressable inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#DCDCD6] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
            >
              {copiedTab === activeTab ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#065F46]" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#5C5C58]" aria-hidden="true" />
                  Copy
                </>
              )}
            </button>
          </div>

          <pre className="max-w-full overflow-x-auto rounded-lg border border-[#E6E5DF] bg-[#F5F4F0] p-4 sm:p-5 font-mono text-[11px] sm:text-xs leading-relaxed text-[#111111]">
            <code>{snippets[activeTab].code}</code>
          </pre>
        </div>
      </details>
    </div>
  );
}
