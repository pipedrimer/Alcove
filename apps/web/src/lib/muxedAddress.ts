import {
  StrKey,
  encodeMuxedContractAddress as sdkEncodeMuxedContractAddress,
} from '@stellar/stellar-sdk';
import type { MuxedAddressBreakdown } from '../types/treasury';

/**
 * CAP-0084 (Stellar Protocol 30) Muxed Contract Address (`W...`) utilities.
 * Uses `@stellar/stellar-sdk` v17.5.0 native `encodeMuxedContractAddress` & `StrKey`
 * alongside an exact RFC 4648 Base32 + CRC16-XModem byte-level inspector.
 *
 * Binary layout (43 bytes -> 69 Base32 chars):
 *   Byte 0       : Version byte 0xB0 (22 << 3 -> 'W')
 *   Bytes 1..32  : 32-byte Soroban contract hash
 *   Bytes 33..40 : 8-byte big-endian unsigned 64-bit mux ID (u64)
 *   Bytes 41..42 : 2-byte little-endian CRC16-XModem checksum
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_LOOKUP: Record<string, number> = Object.fromEntries(
  BASE32_ALPHABET.split('').map((ch, idx) => [ch, idx])
);

export const VERSION_BYTE_CONTRACT = 2 << 3; // 0x10 -> 'C'
export const VERSION_BYTE_MUXED_CONTRACT = 22 << 3; // 0xB0 -> 'W'
export const MAX_U64 = (1n << 64n) - 1n;

export function crc16XModem(data: Uint8Array): number {
  let crc = 0x0000;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(str: string): Uint8Array {
  const clean = str.trim().toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const idx = BASE32_LOOKUP[ch];
    if (idx === undefined) {
      throw new Error(`Invalid Base32 character "${ch}" at index ${i}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(out);
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '').trim();
  if (clean.length % 2 !== 0) {
    throw new Error('Hex string must have an even length');
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function encodeContractId(contractHash: Uint8Array): string {
  if (contractHash.length !== 32) {
    throw new Error(`Expected 32-byte contract hash, got ${contractHash.length}`);
  }
  const payload = new Uint8Array(1 + 32);
  payload[0] = VERSION_BYTE_CONTRACT;
  payload.set(contractHash, 1);

  const checksum = crc16XModem(payload);
  const full = new Uint8Array(35);
  full.set(payload, 0);
  full[33] = checksum & 0xff;
  full[34] = (checksum >>> 8) & 0xff;

  return base32Encode(full);
}

export function deriveContractIdFromHex(hex32: string): string {
  const bytes = hexToBytes(hex32.padEnd(64, '0').slice(0, 64));
  return encodeContractId(bytes);
}

export function decodeContractId(contractId: string): Uint8Array {
  const raw = base32Decode(contractId);
  if (raw.length !== 35) {
    throw new Error(`Invalid contract StrKey length: expected 35 bytes, got ${raw.length}`);
  }
  if (raw[0] !== VERSION_BYTE_CONTRACT) {
    throw new Error(`Invalid contract version byte: 0x${raw[0].toString(16)}`);
  }
  const body = raw.slice(0, 33);
  const expectedCrc = crc16XModem(body);
  const actualCrc = raw[33] | (raw[34] << 8);
  if (expectedCrc !== actualCrc) {
    throw new Error('Invalid CRC16-XModem checksum on contract ID');
  }
  return raw.slice(1, 33);
}

/**
 * Encodes a Soroban Contract ID (`C...`) + unsigned 64-bit Mux ID into a CAP-0084 `W...` StrKey.
 * Uses `@stellar/stellar-sdk` v17.5.0 `encodeMuxedContractAddress(contractId, id.toString())`
 * with exact RFC 4648 fallback.
 */
export function encodeMuxedContractAddress(
  contractId: string,
  muxId: bigint | number | string
): string {
  const idBig = typeof muxId === 'bigint' ? muxId : BigInt(muxId);
  if (idBig < 0n || idBig > MAX_U64) {
    throw new Error(`Mux ID must fit in uint64 (0..${MAX_U64.toString()})`);
  }

  if (typeof sdkEncodeMuxedContractAddress === 'function') {
    try {
      return sdkEncodeMuxedContractAddress(contractId, idBig.toString());
    } catch {
      // Fallback to pure-TS implementation below
    }
  }

  const contractHash = decodeContractId(contractId);
  const payload = new Uint8Array(1 + 32 + 8);
  payload[0] = VERSION_BYTE_MUXED_CONTRACT;
  payload.set(contractHash, 1);

  const view = new DataView(payload.buffer, payload.byteOffset + 33, 8);
  view.setBigUint64(0, idBig, false);

  const checksum = crc16XModem(payload);
  const full = new Uint8Array(43);
  full.set(payload, 0);
  full[41] = checksum & 0xff;
  full[42] = (checksum >>> 8) & 0xff;

  return base32Encode(full);
}

export function decodeMuxedContractAddress(wAddress: string): {
  contractId: string;
  contractHash: Uint8Array;
  muxId: bigint;
} {
  const raw = base32Decode(wAddress);
  if (raw.length !== 43) {
    throw new Error(`Invalid W... StrKey length: expected 43 bytes, got ${raw.length}`);
  }
  if (raw[0] !== VERSION_BYTE_MUXED_CONTRACT) {
    throw new Error(`Expected CAP-0084 version byte 0xB0, got 0x${raw[0].toString(16)}`);
  }
  const body = raw.slice(0, 41);
  const expectedCrc = crc16XModem(body);
  const actualCrc = raw[41] | (raw[42] << 8);
  if (expectedCrc !== actualCrc) {
    throw new Error('Invalid CRC16-XModem checksum on W... address');
  }
  const contractHash = raw.slice(1, 33);
  const view = new DataView(raw.buffer, raw.byteOffset + 33, 8);
  const muxId = view.getBigUint64(0, false);

  return {
    contractId: encodeContractId(contractHash),
    contractHash,
    muxId,
  };
}

export function inspectMuxedContractAddress(wAddress: string): MuxedAddressBreakdown {
  const clean = wAddress.trim().toUpperCase();
  try {
    const raw = base32Decode(clean);
    if (raw.length !== 43) {
      throw new Error(`Expected 43 decoded bytes, got ${raw.length}`);
    }
    const versionByte = raw[0];
    const contractHash = raw.slice(1, 33);
    const muxBytes = raw.slice(33, 41);
    const view = new DataView(muxBytes.buffer, muxBytes.byteOffset, 8);
    const muxId = view.getBigUint64(0, false);

    const body = raw.slice(0, 41);
    const expectedCrc = crc16XModem(body);
    const actualCrc = raw[41] | (raw[42] << 8);
    const crcValid = expectedCrc === actualCrc;
    const isW = versionByte === VERSION_BYTE_MUXED_CONTRACT;

    // Cross-validate against @stellar/stellar-sdk StrKey
    const sdkValid =
      typeof StrKey.isValidMuxedContract === 'function'
        ? StrKey.isValidMuxedContract(clean)
        : crcValid && isW;

    return {
      wAddress: clean,
      valid: crcValid && isW && sdkValid,
      contractId: encodeContractId(contractHash),
      versionByteHex: `0x${versionByte.toString(16).toUpperCase().padStart(2, '0')}`,
      versionByteDecimal: versionByte,
      versionChar: clean[0] ?? '?',
      contractHashHex: bytesToHex(contractHash),
      muxIdDecimal: muxId.toString(),
      muxIdHex: `0x${bytesToHex(muxBytes)}`,
      crc16Hex: `0x${bytesToHex(raw.slice(41, 43))}`,
      crc16Valid: crcValid,
      rawBytesLength: raw.length,
      rawHex: bytesToHex(raw),
    };
  } catch {
    return {
      wAddress: clean,
      valid: false,
      contractId: 'INVALID',
      versionByteHex: '0x00',
      versionByteDecimal: 0,
      versionChar: clean[0] ?? '?',
      contractHashHex: '',
      muxIdDecimal: '0',
      muxIdHex: '0x0000000000000000',
      crc16Hex: '0x0000',
      crc16Valid: false,
      rawBytesLength: 0,
      rawHex: '',
    };
  }
}

export function isValidMuxedContractAddress(wAddress: string): boolean {
  if (!wAddress || wAddress.length !== 69 || !wAddress.startsWith('W')) {
    return false;
  }
  return inspectMuxedContractAddress(wAddress).valid;
}

/**
 * Verified Live Stellar Testnet Protocol 30 & Base Sepolia Contract Addresses
 */
export const DEFAULT_CONTRACT_IDS = {
  // MuxSweep Omnibus Vault — LIVE DEPLOYED on Stellar Testnet (Protocol 30)
  omnibusVault: 'CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A',
  // Verified Live Circle CCTP Domain 27 Testnet Contracts
  cctpForwarder: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
  cctpTokenMessengerMinter: 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP',
  cctpMessageTransmitter: 'CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY',
  // MuxSweep Yield Adapter (LIVE DEPLOYED) + Blend TestnetV2 Pool
  yieldAdapter: 'CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK',
  blendTestnetPool: 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF',
  // MuxSweep SEP-40 Oracle Guard (LIVE DEPLOYED) + Reflector Testnet Oracles
  oracleGuard: 'CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F',
  reflectorExternalOracle: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
  reflectorDexOracle: 'CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP',
  // Verified Live Testnet Asset SACs
  usdcAsset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  xlmAsset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  // Base Sepolia (Domain 6) Verified EVM Addresses
  baseSepoliaTokenMessengerV2: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
  baseSepoliaUsdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  // Secondary Yield Sleeve Placeholders
  usdt0Sleeve: deriveContractIdFromHex(
    '4d7578537765657055534454304f6d6e69636861696e536c6565766500000006'
  ),
  yldsSleeve: deriveContractIdFromHex(
    '4d75785377656570594c44535257415472656173757279536c65657665000007'
  ),
  mgusdSleeve: deriveContractIdFromHex(
    '4d757853776565704d4755534452657365727665536c65657665000000000008'
  ),
} as const;
