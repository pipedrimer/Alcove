import { encodeMuxedContractAddress, StrKey } from '@stellar/stellar-sdk';

/**
 * `W...` addresses (CAP-0084): one contract plus an account number. The Stellar SDK does the
 * encoding and checks the checksum.
 *
 * Raw layout: 1 version byte, 32-byte contract hash, 8-byte big-endian number, 2-byte checksum.
 */

export { encodeMuxedContractAddress };

export const MAX_U64 = (1n << 64n) - 1n;

export interface MuxedAddressParts {
  contractId: string;
  muxId: string;
}

/** Returns null if the address is not a valid `W...` address. */
export function decodeMuxedContractAddress(address: string): MuxedAddressParts | null {
  if (!StrKey.isValidMuxedContract(address)) return null;
  const raw = StrKey.decodeMuxedContract(address);
  const number = new DataView(raw.buffer, raw.byteOffset + 32, 8).getBigUint64(0);
  return { contractId: StrKey.encodeContract(raw.slice(0, 32)), muxId: number.toString() };
}
