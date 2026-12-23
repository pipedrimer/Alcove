import type { ProtocolConfig } from '../types/treasury';
import { EXPLORER_BASE, ORACLE_GUARD_ID, VAULT_ID, YIELD_ADAPTER_ID } from './deployment';
import { EXTERNAL_CONTRACT_IDS } from './muxedAddress';

export const PROTOCOL_CONFIG: ProtocolConfig = {
  rpcUrl:
    (import.meta.env.VITE_STELLAR_RPC_URL as string | undefined) ||
    'https://soroban-testnet.stellar.org',
  omnibusVaultId: VAULT_ID,
  oracleGuardId: ORACLE_GUARD_ID,
  yieldAdapterId: YIELD_ADAPTER_ID,
  cctpForwarderId: EXTERNAL_CONTRACT_IDS.cctpForwarder,
  cctpTokenMessengerMinterId: EXTERNAL_CONTRACT_IDS.cctpTokenMessengerMinter,
  cctpMessageTransmitterId: EXTERNAL_CONTRACT_IDS.cctpMessageTransmitter,
  blendTestnetPoolId: EXTERNAL_CONTRACT_IDS.blendTestnetPool,
  reflectorExternalOracleId: EXTERNAL_CONTRACT_IDS.reflectorExternalOracle,
  reflectorDexOracleId: EXTERNAL_CONTRACT_IDS.reflectorDexOracle,
  usdcAssetId: EXTERNAL_CONTRACT_IDS.usdcAsset,
  xlmAssetId: EXTERNAL_CONTRACT_IDS.xlmAsset,
  baseSepoliaTokenMessengerV2: EXTERNAL_CONTRACT_IDS.baseSepoliaTokenMessengerV2,
  baseSepoliaUsdc: EXTERNAL_CONTRACT_IDS.baseSepoliaUsdc,
  stellarExpertBase: EXPLORER_BASE,
  stellarDomain: 27,
};
