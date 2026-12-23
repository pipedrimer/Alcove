import { bytesToHex, decodeContractId } from './muxedAddress';

/**
 * hookData layout read by Circle's CctpForwarder on Stellar
 * (https://developers.circle.com/cctp/references/stellar):
 *
 *   bytes 0-23   reserved, all zero
 *   bytes 24-27  version, u32 big-endian, 0
 *   bytes 28-31  recipient length L, u32 big-endian
 *   next L bytes recipient address as text: G..., M... or C... only, not W...
 *   the rest     optional data for the integrator, which Circle's contract ignores
 */
export function encodeForwarderHookData(recipient: string, integratorData?: Uint8Array): string {
  if (!/^[GMC][A-Z2-7]+$/.test(recipient)) {
    throw new Error('CctpForwarder accepts only G..., M... or C... recipients');
  }
  const text = new TextEncoder().encode(recipient);
  const extra = integratorData ?? new Uint8Array(0);
  const out = new Uint8Array(32 + text.length + extra.length);
  new DataView(out.buffer).setUint32(28, text.length, false);
  out.set(text, 32);
  out.set(extra, 32 + text.length);
  return `0x${bytesToHex(out)}`;
}

/** An account ID as 8 big-endian bytes, for the optional integrator data. */
export function muxIdToBytes(muxId: string): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(muxId), false);
  return out;
}

/** mintRecipient and destinationCaller must both be the forwarder contract, as bytes32. */
export function contractToBytes32(contractId: string): string {
  return `0x${bytesToHex(decodeContractId(contractId))}`;
}
