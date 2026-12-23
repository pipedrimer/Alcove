import crypto from 'node:crypto';
import { contractIdToBytes32Hex, decodeMuxedContractAddress } from '../lib/muxedAddress.js';
import type { CctpStage, CctpTransfer } from '../types.js';

const CIRCLE_IRIS_API_URL =
  process.env.CIRCLE_IRIS_API_URL || 'https://iris-api-sandbox.circle.com';

export const STELLAR_CCTP_DOMAIN = 27 as const;

export const STELLAR_TESTNET_CCTP_CONTRACTS = {
  tokenMessengerMinter: 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP',
  messageTransmitter: 'CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY',
  cctpForwarder: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
} as const;

export const CCTP_SOURCE_CHAINS = {
  base_sepolia: {
    name: 'Base Sepolia',
    domain: 6,
    tokenMessengerV2: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    messageTransmitterV2: '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275',
    usdcToken: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    explorerTxBase: 'https://sepolia.basescan.org/tx/',
  },
  ethereum_sepolia: {
    name: 'Ethereum Sepolia',
    domain: 0,
    tokenMessengerV2: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    usdcToken: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    explorerTxBase: 'https://sepolia.etherscan.io/tx/',
  },
  arbitrum_sepolia: {
    name: 'Arbitrum Sepolia',
    domain: 3,
    tokenMessengerV2: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    usdcToken: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
    explorerTxBase: 'https://sepolia.arbiscan.io/tx/',
  },
} as const;

export type CctpSourceChainKey = keyof typeof CCTP_SOURCE_CHAINS;

/**
 * hookData layout read by Circle's CctpForwarder on Stellar
 * (https://developers.circle.com/cctp/references/stellar):
 *
 *   bytes 0-23   reserved, all zero
 *   bytes 24-27  version, u32 big-endian, 0
 *   bytes 28-31  recipient length L, u32 big-endian
 *   next L bytes recipient address as text: G..., M... or C... only, not W...
 *   the rest     optional data for the integrator, which Circle's contract ignores
 *
 * A W... address is therefore sent as its vault contract plus the account ID as extra data.
 */
export function encodeCctpHookData(wAddress: string): string {
  const { contractId, muxedIdBytes } = decodeMuxedContractAddress(wAddress);
  const recipient = Buffer.from(contractId, 'ascii');
  const header = Buffer.alloc(32);
  header.writeUInt32BE(recipient.length, 28);
  return `0x${Buffer.concat([header, recipient, Buffer.from(muxedIdBytes)]).toString('hex')}`;
}

export class CctpService {
  private transfers = new Map<string, CctpTransfer>();
  private activeTimers = new Set<NodeJS.Timeout>();

  public getTransfers(): CctpTransfer[] {
    return Array.from(this.transfers.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  }

  public getTransfer(id: string): CctpTransfer | undefined {
    return this.transfers.get(id);
  }

  public getTotal24hInflows(): number {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    let total = 0;
    for (const tx of this.transfers.values()) {
      if (Date.parse(tx.createdAt) >= cutoff) {
        total += tx.amount;
      }
    }
    return total;
  }

  /** Returns Circle's attestation for a real burn transaction, or null if there is none. */
  private async lookupIrisAttestation(sourceDomain: number, txHash: string): Promise<string | null> {
    const endpoint = `${CIRCLE_IRIS_API_URL}/v2/messages/${sourceDomain}?transactionHash=${encodeURIComponent(txHash)}`;
    try {
      const res = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(3_500),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { messages?: Array<{ attestation?: string }> };
      const attestation = data.messages?.[0]?.attestation;
      return attestation && attestation !== 'PENDING' ? attestation : null;
    } catch {
      return null;
    }
  }

  /**
   * Builds the payload of a CCTP v2 transfer to Stellar and simulates its four stages.
   * Nothing is burned or minted. If the caller passes the hash of a real burn, Circle's
   * sandbox is asked for its attestation.
   */
  public initiateBridge(params: {
    sourceChain: CctpSourceChainKey;
    muxedId: string;
    accountLabel: string;
    wAddress: string;
    amount: number;
    cctpForwarder: string;
    sourceTxHash?: string;
    onStageUpdate: (transfer: CctpTransfer, stage: CctpStage, detail: string) => void;
    onMintedAndSweep: (transfer: CctpTransfer) => { swept: boolean; reason: string };
  }): CctpTransfer {
    const chainMeta = CCTP_SOURCE_CHAINS[params.sourceChain];
    const id = `cctp_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    const sourceTxHash = params.sourceTxHash ?? null;
    const mintRecipientBytes32 = contractIdToBytes32Hex(params.cctpForwarder);
    const destinationCallerBytes32 = mintRecipientBytes32;
    const hookDataHex = encodeCctpHookData(params.wAddress);

    // EVM USDC uses 6 decimals; Stellar USDC SAC uses 7 decimals (stroops)
    const amountU64Micro = BigInt(Math.round(params.amount * 1e6)).toString();
    const amountStellarStroops = BigInt(Math.round(params.amount * 1e7)).toString();

    const transfer: CctpTransfer = {
      id,
      simulated: true,
      sourceChain: params.sourceChain,
      sourceDomain: chainMeta.domain,
      destinationChain: 'stellar_testnet',
      destinationDomain: STELLAR_CCTP_DOMAIN,
      muxedId: params.muxedId,
      accountLabel: params.accountLabel,
      wAddress: params.wAddress,
      amount: params.amount,
      amountU64Micro,
      amountStellarStroops,
      cctpForwarder: params.cctpForwarder,
      mintRecipientBytes32,
      destinationCallerBytes32,
      hookDataHex,
      sourceTxHash,
      irisStatus: 'pending',
      attestationHex: null,
      stage: 'burn_confirmed',
      stages: [
        {
          stage: 'burn_confirmed',
          label: `Burn on ${chainMeta.name} (simulated)`,
          status: 'completed',
          timestamp: now,
          detail: `depositForBurnWithHook(${amountU64Micro} micro-USDC, destinationDomain=27) would be sent on ${chainMeta.name}.`,
        },
        {
          stage: 'iris_attested',
          label: 'Circle attestation',
          status: 'active',
          timestamp: null,
          detail: sourceTxHash
            ? 'Asking the Circle sandbox about the given burn.'
            : 'Circle would sign the burn message.',
        },
        {
          stage: 'stellar_minted',
          label: 'Mint and forward on Stellar (simulated)',
          status: 'pending',
          timestamp: null,
          detail: 'CctpForwarder would mint the USDC and send it to the vault.',
        },
        {
          stage: 'swept',
          label: 'Credit and sweep (simulated)',
          status: 'pending',
          timestamp: null,
          detail: `Account #${params.muxedId} would be credited, then idle money swept if prices are safe.`,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    this.transfers.set(id, transfer);

    // Stage 2: attestation
    const t1 = setTimeout(async () => {
      this.activeTimers.delete(t1);
      const attestation = sourceTxHash
        ? await this.lookupIrisAttestation(chainMeta.domain, sourceTxHash)
        : null;
      const ts = new Date().toISOString();
      transfer.stage = 'iris_attested';
      transfer.irisStatus = attestation ? 'complete' : 'simulated';
      transfer.attestationHex = attestation;
      transfer.updatedAt = ts;
      transfer.stages[1].status = 'completed';
      transfer.stages[1].timestamp = ts;
      transfer.stages[1].detail = attestation
        ? `Circle returned an attestation for the given burn (${attestation.slice(0, 18)}...).`
        : 'Simulated. No Circle attestation was requested or found.';
      transfer.stages[2].status = 'active';
      params.onStageUpdate(transfer, 'iris_attested', transfer.stages[1].detail);

      // Stage 3: simulated mint and credit
      const t2 = setTimeout(() => {
        this.activeTimers.delete(t2);
        const tsMint = new Date().toISOString();
        const outcome = params.onMintedAndSweep(transfer);
        transfer.stage = 'stellar_minted';
        transfer.updatedAt = tsMint;
        transfer.stages[2].status = 'completed';
        transfer.stages[2].timestamp = tsMint;
        transfer.stages[2].detail = `Simulated mint of ${params.amount.toLocaleString()} USDC for account #${params.muxedId}.`;
        transfer.stages[3].status = 'active';
        params.onStageUpdate(transfer, 'stellar_minted', transfer.stages[2].detail);

        // Stage 4: simulated sweep, or held liquid while the breaker is tripped
        const t3 = setTimeout(() => {
          this.activeTimers.delete(t3);
          const tsSweep = new Date().toISOString();
          transfer.stage = 'swept';
          transfer.updatedAt = tsSweep;
          if (outcome.swept) {
            transfer.stages[3].status = 'completed';
            transfer.stages[3].timestamp = tsSweep;
            transfer.stages[3].detail = outcome.reason;
          } else {
            transfer.stages[3].status = 'blocked';
            transfer.stages[3].timestamp = tsSweep;
            transfer.stages[3].detail = outcome.reason;
          }
          params.onStageUpdate(transfer, 'swept', transfer.stages[3].detail);
        }, 1400);
        t3.unref();
        this.activeTimers.add(t3);
      }, 1700);
      t2.unref();
      this.activeTimers.add(t2);
    }, 1600);
    t1.unref();
    this.activeTimers.add(t1);

    return transfer;
  }

  public dispose(): void {
    for (const timer of this.activeTimers) {
      clearTimeout(timer);
    }
    this.activeTimers.clear();
  }
}
