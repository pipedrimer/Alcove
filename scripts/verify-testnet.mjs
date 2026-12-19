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
  if (wAddr.length === 69 && wAddr.startsWith('W')) {
    ok('CAP-0084 StrKey', `${wAddr} (69 chars, prefix 'W', subAccount #${deployments.muxedDemo.subAccountId})`);
  } else {
    fail('CAP-0084 StrKey', `invalid muxed address: ${wAddr}`);
  }

  // 3. Verify contract upload & init transactions on Horizon
  console.log('\n3. Deployed Protocol 30 Contracts (Upload + Init Proofs)');
  const contractEntries = Object.entries(deployments.contracts || {});
  for (const [name, info] of contractEntries) {
    if (info.contractId && info.contractId.startsWith('C') && info.contractId.length === 56) {
      ok(`${name} contractId`, `${info.contractId} (wasm ${String(info.wasmHash).slice(0, 12)}...)`);
    } else {
      fail(`${name} contractId`, `missing or malformed: ${info.contractId}`);
    }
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
