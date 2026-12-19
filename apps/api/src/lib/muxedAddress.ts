import * as StellarSdk from '@stellar/stellar-sdk';
import { StrKey, Address } from '@stellar/stellar-sdk';
import type { MuxedAddressBreakdown } from '../types.js';

/**
 * CAP-0084: SC_ADDRESS_TYPE_MUXED_CONTRACT ('W...')
 * Base32 index of 'W' = 22 -> version byte = 22 << 3 = 176 (0xB0)
 * Raw StrKey payload layout (43 bytes total -> 69 unpadded RFC 4648 Base32 chars):
 *   [0]      : 0xB0 version byte (1 byte)
 *   [1..32]  : Soroban Contract ID hash (32 bytes)
 *   [33..40] : Big-endian uint64 muxed_id (8 bytes)
 *   [41..42] : Little-endian CRC16-XModem checksum of bytes [0..40] (2 bytes)
 */
export const VERSION_BYTE_MUXED_CONTRACT = 22 << 3; // 0xB0 (176) -> 'W'
export const VERSION_BYTE_CONTRACT = 2 << 3; // 0x10 (16) -> 'C'
export const MAX_UINT64 = (1n << 64n) - 1n;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE32_ALPHABET.length; i++) {
  BASE32_LOOKUP[BASE32_ALPHABET.charCodeAt(i)] = i;
}

type SdkCap0084Exports = {
  encodeMuxedContractAddress?: (contractId: string, id: string) => string;
  extractBaseAddress?: (muxedAddress: string) => string;
};

type SdkStrKeyCap0084 = typeof StrKey & {
  encodeMuxedContract?: (data: Uint8Array) => string;
  decodeMuxedContract?: (encoded: string) => Uint8Array;
  isValidMuxedContract?: (encoded: string) => boolean;
};

const sdkRoot = StellarSdk as unknown as SdkCap0084Exports;
const sdkStrKey = StrKey as SdkStrKeyCap0084;

export function hasNativeSdkMuxedContractSupport(): boolean {
  return (
    typeof sdkRoot.encodeMuxedContractAddress === 'function' ||
    (typeof sdkStrKey.isValidMuxedContract === 'function' &&
      typeof sdkStrKey.decodeMuxedContract === 'function')
  );
}

/**
 * Standard Stellar StrKey CRC16-XModem (poly 0x1021, init 0x0000).
 */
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

/**
 * Unpadded RFC 4648 Base32 encoder matching Stellar SEP-23 StrKey rules.
 */
export function base32Encode(bytes: Uint8Array): string {
  let output = '';
  let buffer = 0;
  let bitsLeft = 0;

  for (let i = 0; i < bytes.length; i++) {
    buffer = (buffer << 8) | bytes[i];
    bitsLeft += 8;
    while (bitsLeft >= 5) {
      bitsLeft -= 5;
      output += BASE32_ALPHABET[(buffer >> bitsLeft) & 0x1f];
    }
  }

  if (bitsLeft > 0) {
    output += BASE32_ALPHABET[(buffer << (5 - bitsLeft)) & 0x1f];
  }

  return output;
}

/**
 * Strict unpadded RFC 4648 Base32 decoder enforcing zero unused trailing bits (SEP-23).
 */
export function base32Decode(encoded: string): Uint8Array {
  if (!encoded || encoded.length === 0) {
    throw new Error('Empty StrKey string');
  }
  const bytes: number[] = [];
  let buffer = 0;
  let bitsLeft = 0;

  for (let i = 0; i < encoded.length; i++) {
    const code = encoded.charCodeAt(i);
    if (code >= 128 || BASE32_LOOKUP[code] === -1) {
      throw new Error(`Invalid Base32 character '${encoded[i]}' at index ${i}`);
    }
    buffer = (buffer << 5) | BASE32_LOOKUP[code];
    bitsLeft += 5;
    if (bitsLeft >= 8) {
      bitsLeft -= 8;
      bytes.push((buffer >> bitsLeft) & 0xff);
    }
  }

  // SEP-23 strictness: unused trailing bits must be 0
  if (bitsLeft > 0) {
    const mask = (1 << bitsLeft) - 1;
    if ((buffer & mask) !== 0) {
      throw new Error('Non-zero trailing padding bits in Base32 StrKey');
    }
  }

  return Uint8Array.from(bytes);
}

export function normalizeMuxedId(muxedId: bigint | number | string): bigint {
  let id: bigint;
  if (typeof muxedId === 'bigint') {
    id = muxedId;
  } else if (typeof muxedId === 'number') {
    if (!Number.isSafeInteger(muxedId) || muxedId < 0) {
      throw new Error(`muxedId number must be a non-negative safe integer: ${muxedId}`);
    }
    id = BigInt(muxedId);
  } else {
    const trimmed = muxedId.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`muxedId string must be an unsigned base-10 integer: "${muxedId}"`);
    }
    id = BigInt(trimmed);
  }

  if (id < 0n || id > MAX_UINT64) {
    throw new Error(`muxedId out of uint64 range [0, 2^64-1]: ${id.toString()}`);
  }
  return id;
}

/**
 * Encodes a Soroban Contract ID ('C...') and uint64 muxed_id into a spec-compliant
 * CAP-0084 SC_ADDRESS_TYPE_MUXED_CONTRACT ('W...') StrKey address.
 * Uses native @stellar/stellar-sdk v17.5.0 `encodeMuxedContractAddress(contractId, idStr)`
 * when available, with a spec-verified CAP-0084 fallback encoder.
 */
export function encodeMuxedContractAddress(
  contractId: string,
  muxedId: bigint | number | string
): string {
  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid Soroban Contract ID (expected valid C... StrKey): ${contractId}`);
  }
  const id = normalizeMuxedId(muxedId);
  const idDecimal = id.toString(10);

  // 1. Native @stellar/stellar-sdk v17.5.0 root helper (requires decimal string id)
  if (typeof sdkRoot.encodeMuxedContractAddress === 'function') {
    const nativeEncoded = sdkRoot.encodeMuxedContractAddress(contractId, idDecimal);
    if (nativeEncoded.startsWith('W') && nativeEncoded.length === 69) {
      return nativeEncoded;
    }
  }

  // 2. Native StrKey.encodeMuxedContract(40-byte payload) if present
  const contractBytes = StrKey.decodeContract(contractId); // 32 bytes
  const payload = new Uint8Array(40);
  payload.set(contractBytes, 0);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  view.setBigUint64(32, id, false); // big-endian uint64 per CAP-0084

  if (typeof sdkStrKey.encodeMuxedContract === 'function') {
    const nativeEncoded = sdkStrKey.encodeMuxedContract(payload);
    if (nativeEncoded.startsWith('W') && nativeEncoded.length === 69) {
      return nativeEncoded;
    }
  }

  // 3. Spec-verified CAP-0084 fallback encoder: [0xB0][32B contract hash][8B BE u64][2B LE CRC16-XModem]
  const raw = new Uint8Array(43);
  raw[0] = VERSION_BYTE_MUXED_CONTRACT;
  raw.set(payload, 1);

  const checksum = crc16XModem(raw.subarray(0, 41));
  raw[41] = checksum & 0xff; // little-endian low byte
  raw[42] = (checksum >> 8) & 0xff; // little-endian high byte

  return base32Encode(raw);
}

/**
 * Decodes a CAP-0084 'W...' muxed contract address into its underlying C... contractId and uint64 muxedId.
 */
export function decodeMuxedContractAddress(wAddress: string): {
  contractId: string;
  muxedId: bigint;
  contractBytes: Uint8Array;
  muxedIdBytes: Uint8Array;
  checksumBytes: Uint8Array;
} {
  const cleaned = wAddress.trim();
  if (!cleaned.startsWith('W')) {
    throw new Error(`Muxed contract address must start with 'W' (got '${cleaned.slice(0, 4)}...')`);
  }
  if (cleaned.length !== 69) {
    throw new Error(`Invalid CAP-0084 W... address length: expected 69 chars, got ${cleaned.length}`);
  }

  // Validate with native SDK if available
  if (typeof sdkStrKey.isValidMuxedContract === 'function') {
    if (!sdkStrKey.isValidMuxedContract(cleaned)) {
      throw new Error('StrKey.isValidMuxedContract rejected this W... address');
    }
  }

  const raw = base32Decode(cleaned);
  if (raw.length !== 43) {
    throw new Error(`Invalid decoded StrKey byte length: expected 43 bytes, got ${raw.length}`);
  }

  const versionByte = raw[0];
  if (versionByte !== VERSION_BYTE_MUXED_CONTRACT) {
    throw new Error(
      `Invalid CAP-0084 version byte: expected 0x${VERSION_BYTE_MUXED_CONTRACT.toString(16).toUpperCase()}, got 0x${versionByte.toString(16).toUpperCase()}`
    );
  }

  const expectedChecksum = crc16XModem(raw.subarray(0, 41));
  const actualChecksum = raw[41] | (raw[42] << 8);
  if (expectedChecksum !== actualChecksum) {
    throw new Error(
      `CRC16-XModem checksum mismatch: expected 0x${expectedChecksum.toString(16).padStart(4, '0')}, got 0x${actualChecksum.toString(16).padStart(4, '0')}`
    );
  }

  // Cross-verify payload using native SDK StrKey.decodeMuxedContract when present
  let contractBytes: Uint8Array;
  let muxedIdBytes: Uint8Array;
  if (typeof sdkStrKey.decodeMuxedContract === 'function') {
    const payload40 = sdkStrKey.decodeMuxedContract(cleaned);
    contractBytes = payload40.subarray(0, 32);
    muxedIdBytes = payload40.subarray(32, 40);
  } else {
    contractBytes = raw.subarray(1, 33);
    muxedIdBytes = raw.subarray(33, 41);
  }

  const checksumBytes = raw.subarray(41, 43);
  const view = new DataView(
    muxedIdBytes.buffer,
    muxedIdBytes.byteOffset,
    muxedIdBytes.byteLength
  );
  const muxedId = view.getBigUint64(0, false); // big-endian uint64

  const contractId =
    typeof sdkRoot.extractBaseAddress === 'function'
      ? sdkRoot.extractBaseAddress(cleaned)
      : StrKey.encodeContract(Buffer.from(contractBytes));

  return {
    contractId,
    muxedId,
    contractBytes,
    muxedIdBytes,
    checksumBytes,
  };
}

export function isValidMuxedContractAddress(wAddress: string): boolean {
  if (typeof sdkStrKey.isValidMuxedContract === 'function') {
    if (!sdkStrKey.isValidMuxedContract(wAddress.trim())) {
      return false;
    }
  }
  try {
    decodeMuxedContractAddress(wAddress);
    return true;
  } catch {
    return false;
  }
}

/**
 * Full CAP-0084 binary/StrKey breakdown for the Protocol Inspector UI.
 */
export function decodeMuxedBreakdown(wAddress: string): MuxedAddressBreakdown {
  const cleaned = wAddress.trim();
  const nativeSdkSupported = hasNativeSdkMuxedContractSupport();

  try {
    const raw = base32Decode(cleaned);
    const versionByte = raw[0] ?? 0;
    const versionByteHex = `0x${versionByte.toString(16).padStart(2, '0').toUpperCase()}`;
    const versionByteBinary = versionByte.toString(2).padStart(8, '0');

    if (raw.length !== 43 || cleaned.length !== 69) {
      return {
        valid: false,
        error: `Expected 69 Base32 chars (43 raw bytes) for CAP-0084 W... address, got ${cleaned.length} chars (${raw.length} bytes)`,
        wAddress: cleaned,
        addressType: 'UNKNOWN',
        prefix: cleaned.slice(0, 1) || '',
        rawLengthBytes: raw.length,
        encodedLengthChars: cleaned.length,
        contractId: '',
        muxedId: '',
        versionByte,
        versionByteHex,
        versionByteBinary,
        contractHashHex: '',
        muxedIdHex: '',
        checksumHex: '',
        checksumValid: false,
        nativeSdkSupported,
        specReference: 'CAP-0084 / SEP-23 (SC_ADDRESS_TYPE_MUXED_CONTRACT, version byte 22 << 3 = 0xB0)',
      };
    }

    const expectedChecksum = crc16XModem(raw.subarray(0, 41));
    const actualChecksum = raw[41] | (raw[42] << 8);
    const checksumValid = expectedChecksum === actualChecksum;

    const contractBytes = raw.subarray(1, 33);
    const muxedIdBytes = raw.subarray(33, 41);
    const checksumBytes = raw.subarray(41, 43);

    const view = new DataView(
      muxedIdBytes.buffer,
      muxedIdBytes.byteOffset,
      muxedIdBytes.byteLength
    );
    const muxedIdBig = view.getBigUint64(0, false);

    const validVersion = versionByte === VERSION_BYTE_MUXED_CONTRACT;
    const contractId =
      validVersion && checksumValid && typeof sdkRoot.extractBaseAddress === 'function'
        ? sdkRoot.extractBaseAddress(cleaned)
        : StrKey.encodeContract(Buffer.from(contractBytes));

    let addressFromStringValid = true;
    if (validVersion && checksumValid && nativeSdkSupported) {
      try {
        Address.fromString(cleaned);
      } catch {
        addressFromStringValid = false;
      }
    }

    const valid = validVersion && checksumValid && cleaned.startsWith('W') && addressFromStringValid;

    return {
      valid,
      error: !validVersion
        ? `Invalid version byte ${versionByteHex} (expected 0xB0 for 'W')`
        : !checksumValid
          ? `CRC16-XModem checksum mismatch (expected 0x${expectedChecksum.toString(16).padStart(4, '0')})`
          : !addressFromStringValid
            ? 'Address.fromString() validation failed'
            : undefined,
      wAddress: cleaned,
      addressType: validVersion ? 'SC_ADDRESS_TYPE_MUXED_CONTRACT' : 'UNKNOWN',
      prefix: cleaned.slice(0, 1),
      rawLengthBytes: raw.length,
      encodedLengthChars: cleaned.length,
      contractId,
      muxedId: muxedIdBig.toString(10),
      versionByte,
      versionByteHex,
      versionByteBinary,
      contractHashHex: Buffer.from(contractBytes).toString('hex'),
      muxedIdHex: Buffer.from(muxedIdBytes).toString('hex'),
      checksumHex: Buffer.from(checksumBytes).toString('hex'),
      checksumValid,
      nativeSdkSupported,
      specReference: 'CAP-0084 / SEP-23 (SC_ADDRESS_TYPE_MUXED_CONTRACT, version byte 22 << 3 = 0xB0)',
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Failed to decode StrKey address',
      wAddress: cleaned,
      addressType: 'UNKNOWN',
      prefix: cleaned.slice(0, 1) || '',
      rawLengthBytes: 0,
      encodedLengthChars: cleaned.length,
      contractId: '',
      muxedId: '',
      versionByte: 0,
      versionByteHex: '0x00',
      versionByteBinary: '00000000',
      contractHashHex: '',
      muxedIdHex: '',
      checksumHex: '',
      checksumValid: false,
      nativeSdkSupported,
      specReference: 'CAP-0084 / SEP-23 (SC_ADDRESS_TYPE_MUXED_CONTRACT, version byte 22 << 3 = 0xB0)',
    };
  }
}

/**
 * Converts a Stellar Soroban contract ID ('C...') to a 0x-prefixed 32-byte hex string
 * for Circle CCTP v2 mintRecipient / destinationCaller EVM parameters.
 */
export function contractIdToBytes32Hex(contractId: string): string {
  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid contract ID: ${contractId}`);
  }
  const bytes = StrKey.decodeContract(contractId);
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

/**
 * Deterministically creates a valid Soroban C... contract ID from a seed label
 * (used strictly as a spec-valid fallback before live Testnet contract deployment).
 */
export function deterministicContractIdFromSeed(seed: string): string {
  const hash = new Uint8Array(32);
  let acc = 0x811c9dc5;
  for (let i = 0; i < 32; i++) {
    const ch = seed.charCodeAt(i % seed.length);
    acc ^= ch ^ (i * 31);
    acc = Math.imul(acc, 0x01000193) >>> 0;
    hash[i] = (acc ^ (acc >>> 16) ^ (i * 17)) & 0xff;
  }
  return StrKey.encodeContract(Buffer.from(hash));
}
