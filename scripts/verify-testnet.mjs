#!/usr/bin/env node
/**
 * MuxSweep — Zero-Key Live Stellar Testnet Verification Script
 * Re-reads every deployed contract and confirmed transaction hash directly from
 * public Stellar Testnet RPC & Horizon endpoints. Requires NO private keys and
 * NO extra npm dependencies (Node 18+ built-in fetch).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const deploymentsPath = path.join(rootDir, 'config', 'deployments.json');
const deployments = JSON.parse(fs.readFileSync(deploymentsPath, 'utf8'));

const RPC_URL = deployments.rpcUrl || 'https://soroban-testnet.stellar.org';
const HORIZON_URL = deployments.horizonUrl || 'https://horizon-testnet.stellar.org';

let passed = 0;
let failed = 0;

function ok(label, detail) {
  passed += 1;
  console.log(`  [PASS] ${label} — ${detail}`);
}

function fail(label, detail) {
  failed += 1;
  console.error(`  [FAIL] ${label} — ${detail}`);
}

async function rpcCall(method, params = {}) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
  return data.result;
}

async function verifyTx(label, hash) {
  try {
    const res = await fetch(`${HORIZON_URL}/transactions/${hash}`);
    if (!res.ok) {
      fail(label, `Horizon HTTP ${res.status} (${hash.slice(0, 12)}...)`);
      return;
    }
    const tx = await res.json();
    if (tx.successful) {
      ok(label, `ledger #${tx.ledger} · ${tx.created_at} · ${hash.slice(0, 12)}...`);
    } else {
      fail(label, `tx found on ledger #${tx.ledger} but successful=${tx.successful}`);
    }
  } catch (err) {
    fail(label, err.message);
  }
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Decodes a StrKey, checks its CRC16-XModem checksum and version byte, returns the payload. */
function decodeStrKey(strkey, versionByte) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of strkey) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) throw new Error(`invalid Base32 character "${ch}"`);
    value = ((value << 5) | idx) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  const raw = Buffer.from(bytes);
  const body = raw.subarray(0, -2);
  let crc = 0;
  for (const byte of body) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  if (raw.readUInt16LE(raw.length - 2) !== crc) throw new Error('checksum mismatch');
  if (raw[0] !== versionByte) throw new Error(`unexpected version byte 0x${raw[0].toString(16)}`);
  return body.subarray(1);
}

/** Reads the contract instance from the ledger and compares its WASM hash with the manifest. */
async function verifyOnChainWasm(name, info) {
  try {
    const u32 = (n) => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(n);
      return b;
    };
    // LedgerKey::ContractData { contract: SC_ADDRESS_TYPE_CONTRACT, key: ContractInstance, Persistent }
    const key = Buffer.concat([u32(6), u32(1), decodeStrKey(info.contractId, 0x10), u32(20), u32(1)]);
    const res = await rpcCall('getLedgerEntries', { keys: [key.toString('base64')] });
    const entry = res.entries?.[0];
    if (!entry) return fail(`${name} on-chain code`, `${info.contractId} not found on the ledger`);
    if (!Buffer.from(entry.xdr, 'base64').includes(Buffer.from(info.wasmHash, 'hex'))) {
      return fail(`${name} on-chain code`, `WASM hash differs from the manifest (${info.contractId})`);
    }
    ok(`${name} on-chain code`, `${info.contractId} runs wasm ${info.wasmHash.slice(0, 12)}...`);
  } catch (err) {
    fail(`${name} on-chain code`, err.message);
  }
}

async function main() {
  console.log('====================================================================');
  console.log('  MuxSweep — Live Stellar Testnet On-Chain Verifier (Zero Keys)');
  console.log('====================================================================');
  console.log(`  RPC     : ${RPC_URL}`);
  console.log(`  Horizon : ${HORIZON_URL}\n`);

  // 1. Verify RPC health & Protocol 30
  console.log('1. Network & Protocol Version');
  try {
    const health = await rpcCall('getHealth');
    const ver = await rpcCall('getVersionInfo');
    if (health.status === 'healthy' && Number(ver.protocolVersion) >= 30) {
      ok('Stellar Testnet RPC', `status=${health.status} · ledger=#${health.latestLedger} · protocol=v${ver.protocolVersion}`);
    } else {
      fail('Stellar Testnet RPC', `unexpected status=${health.status} protocol=${ver.protocolVersion}`);
    }
  } catch (err) {
    fail('Stellar Testnet RPC', err.message);
  }

  // 2. Verify CAP-0084 W... address format
  console.log('\n2. CAP-0084 Muxed Contract Address (W...)');
  const wAddr = deployments.muxedDemo?.muxedAddress || '';
  try {
    const payload = decodeStrKey(wAddr, 0xb0);
    const vault = decodeStrKey(deployments.vaultContractId, 0x10);
    const muxedId = payload.readBigUInt64BE(32);
    if (!payload.subarray(0, 32).equals(vault)) throw new Error('does not point at the vault');
    if (muxedId !== BigInt(deployments.muxedDemo.subAccountId)) throw new Error(`encodes ID ${muxedId}`);
    ok('CAP-0084 StrKey', `${wAddr} decodes to the vault + ID #${muxedId}, checksum valid`);
  } catch (err) {
    fail('CAP-0084 StrKey', `${wAddr}: ${err.message}`);
  }

  // 3. Verify contract upload & init transactions on Horizon
  console.log('\n3. Deployed Protocol 30 Contracts (On-Chain Code + Upload/Init Proofs)');
  const contractEntries = Object.entries(deployments.contracts || {});
  for (const [name, info] of contractEntries) {
    await verifyOnChainWasm(name, info);
    if (info.uploadTx) await verifyTx(`${name} uploadTx`, info.uploadTx);
    if (info.initTx) await verifyTx(`${name} initTx`, info.initTx);
  }

  // 4. Verify all end-to-end execution transactions on Horizon
  console.log('\n4. Confirmed End-to-End Execution Proofs');
  const txs = Array.isArray(deployments.transactions)
    ? deployments.transactions
    : Object.entries(deployments.transactions || {}).map(([name, tx]) =>
        typeof tx === 'string' ? { label: name, txHash: tx } : { label: tx.label || name, txHash: tx.txHash || tx.hash }
      );

  for (const item of txs) {
    const hash = item.txHash || item.hash;
    if (hash) {
      await verifyTx(item.label || item.name || 'tx', hash);
    }
  }

  console.log('\n====================================================================');
  console.log(`  RESULT: ${passed} passed, ${failed} failed`);
  console.log('====================================================================');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
