#!/usr/bin/env node
/**
 * Checks every claim in config/deployments.json against public Stellar Testnet servers.
 * Reads only. Needs no keys and no npm packages.
 */

import fs from 'node:fs';

const manifest = JSON.parse(
  fs.readFileSync(new URL('../config/deployments.json', import.meta.url), 'utf8')
);
const { vault, proofAccounts, transactions, refusals } = manifest;

let passed = 0;
let failed = 0;

/**
 * Runs a group of checks at the same time and prints them in order. Each check returns the detail
 * to print, or throws if the claim does not hold.
 */
async function section(title, checks) {
  const results = await Promise.allSettled(checks.map(async ([, run]) => run()));
  console.log(`\n${title}`);
  results.forEach((result, i) => {
    const ok = result.status === 'fulfilled';
    if (ok) passed += 1;
    else failed += 1;
    const detail = ok ? result.value : result.reason.message;
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${checks[i][0]}: ${detail}`);
  });
}

/** Public servers sometimes refuse a request, so try three times. */
async function getJson(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, init);
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      return await res.json();
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_500));
    }
  }
}

async function rpc(method, params) {
  const data = await getJson(manifest.rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (data.error) throw new Error(data.error.message);
  return data.result;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CONTRACT = 0x10; // C...
const MUXED_CONTRACT = 0xb0; // W...

/** Decodes a Stellar address, checks its type and checksum, and returns the payload. */
function decodeAddress(address, versionByte) {
  const bits = [...address].map((c) => {
    const index = BASE32.indexOf(c);
    if (index < 0) throw new Error(`"${c}" is not allowed in an address`);
    return index.toString(2).padStart(5, '0');
  });
  const raw = Buffer.from(bits.join('').match(/.{8}/g).map((b) => parseInt(b, 2)));
  const body = raw.subarray(0, -2);
  let crc = 0;
  for (const byte of body) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  if (raw.readUInt16LE(raw.length - 2) !== crc) throw new Error('the checksum is wrong');
  if (raw[0] !== versionByte) throw new Error(`unexpected address type ${raw[0]}`);
  return body.subarray(1);
}

const vaultHash = decodeAddress(vault.contractId, CONTRACT);
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

console.log(`Alcove vault ${vault.contractId}`);

await section('Network and contract', [
  [
    'Stellar Testnet',
    async () => {
      const { protocolVersion } = await rpc('getVersionInfo');
      const { latestLedger } = await rpc('getHealth');
      if (Number(protocolVersion) < 30) throw new Error(`protocol ${protocolVersion} is too old`);
      return `ledger ${latestLedger}, protocol ${protocolVersion}`;
    },
  ],
  [
    'Contract code',
    async () => {
      // LedgerKey::ContractData { contract, key: ContractInstance, durability: Persistent }
      const key = Buffer.concat([u32(6), u32(1), vaultHash, u32(20), u32(1)]).toString('base64');
      const { entries } = await rpc('getLedgerEntries', { keys: [key] });
      if (!entries?.length) throw new Error('the vault is not on the ledger');
      if (!Buffer.from(entries[0].xdr, 'base64').includes(Buffer.from(vault.wasmHash, 'hex'))) {
        throw new Error('the vault runs other code than recorded');
      }
      return `the vault runs ${vault.wasmHash}`;
    },
  ],
]);

await section(
  'Customer addresses',
  Object.values(proofAccounts).map(({ id, address }) => [
    `Account #${id}`,
    () => {
      const payload = decodeAddress(address, MUXED_CONTRACT);
      if (!payload.subarray(0, 32).equals(vaultHash)) throw new Error('points at another contract');
      if (payload.readBigUInt64BE(32) !== BigInt(id)) throw new Error('has another account number');
      return `${address} is this vault plus number ${id}`;
    },
  ])
);

await section(
  'Recorded transactions',
  transactions.map(({ label, hash }) => [
    label,
    async () => {
      const tx = await getJson(`${manifest.horizonUrl}/transactions/${hash}`);
      if (!tx.successful) throw new Error(`transaction ${hash} failed`);
      return `ledger ${tx.ledger}, ${hash.slice(0, 12)}…`;
    },
  ])
);

await section(
  "Attempts to take the customer's money (test calls, never sent)",
  refusals.map(({ label, expectedError, transactionXdr }) => [
    label,
    async () => {
      const call = Buffer.from(transactionXdr, 'base64');
      if (!call.includes(vaultHash) || !call.includes('withdraw')) {
        throw new Error('the recorded call is not a withdrawal from this vault');
      }
      const { error } = await rpc('simulateTransaction', { transaction: transactionXdr });
      if (!error) throw new Error('the contract allowed it');
      if (!error.includes(`Error(Contract, #${expectedError})`)) {
        throw new Error(`unexpected answer: ${error.split('\n')[0]}`);
      }
      return `refused with error ${expectedError}`;
    },
  ])
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
