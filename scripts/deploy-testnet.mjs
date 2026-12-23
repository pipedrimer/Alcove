#!/usr/bin/env node
/**
 * Alcove — Live Stellar Testnet Deployment & On-Chain Verification Script
 *
 * Self-contained Node.js ES module (Node >= 22.12, zero external npm dependencies)
 * that wraps `bin/stellar.exe` (or `stellar` on PATH) + Stellar Testnet Friendbot
 * + Soroban RPC JSON-RPC.
 *
 * Capabilities:
 *  1. Generates or loads `.env.testnet` keypairs (DEPLOYER, GUARDIAN, DEPOSITOR)
 *     and funds them automatically via Stellar Testnet Friendbot.
 *  2. Discovers compiled `.wasm` artifacts for `oracle_guard`, `yield_adapter`,
 *     and `omnibus_vault`.
 *  3. Uploads WASMs & deploys all 3 contracts to live Stellar Testnet.
 *  4. Initializes all 3 contracts with cross-linked Contract IDs.
 *  5. Executes real live Testnet verification transactions:
 *       - Set healthy SEP-40 demo feeds on `oracle_guard`
 *       - Deposit into `omnibus_vault` via CAP-0084 `W...` MuxedAddress (the depositor
 *         becomes the account owner; the vault auto-sweeps 90% into `yield_adapter`)
 *       - Approve a hold for one order, then collect part of it as the platform
 *       - Claim an account, pay it from another wallet with a plain transfer, credit that transfer
 *       - Harvest the interest earned in the Blend pool
 *       - Feed diverging prices so `oracle_guard.check_safety` trips by itself
 *       - Withdraw while tripped, signed by the depositor, then restore & reset the guard
 *  6. Writes all Contract IDs, WASM hashes, CAP-0084 `W...` muxed demo address,
 *     and verified Transaction Hashes + Stellar Expert URLs to `config/deployments.json`.
 *
 * Usage:
 *   node scripts/deploy-testnet.mjs                 # Full deploy + live verification
 *   node scripts/deploy-testnet.mjs --fund-only     # Generate & Friendbot-fund accounts only
 *   node scripts/deploy-testnet.mjs --fresh         # Force new Testnet keypairs
 *   node scripts/deploy-testnet.mjs --skip-demo-txs # Deploy & init only
 *   node scripts/deploy-testnet.mjs --asset <C...>  # Override vault asset SAC
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const ENV_TESTNET_PATH = path.join(REPO_ROOT, '.env.testnet');
const DEPLOYMENTS_PATH = path.join(REPO_ROOT, 'config', 'deployments.json');

const RPC_URL = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const HORIZON_URL = process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org';
const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const NETWORK_PASSPHRASE =
  process.env.STELLAR_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015';
const EXPLORER_BASE = 'https://stellar.expert/explorer/testnet';

// Well-known Stellar Testnet Protocol 30 ecosystem contracts
const NATIVE_XLM_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const TESTNET_USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const CCTP_FORWARDER_CONTRACT = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
const BLEND_TESTNET_V2_POOL = 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF';
const REFLECTOR_EXTERNAL_ORACLE = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63';
const REFLECTOR_STELLAR_DEX_ORACLE = 'CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP';

/** Account used to show ownership: claimed first, then paid by someone else. */
const CLAIMED_ACCOUNT_ID = '2001';
/** The platform's order number in the recorded hold. */
const DEMO_ORDER_ID = '5001';

// ============================================================================
// Pure-Node SEP-23 / CAP-0084 StrKey & Ed25519 Keypair Utilities
// ============================================================================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE32_ALPHABET.length; i++) {
  BASE32_LOOKUP[BASE32_ALPHABET.charCodeAt(i)] = i;
}

const VERSION_ACCOUNT_ID = 6 << 3; // 'G' (0x30)
const VERSION_SEED = 18 << 3; // 'S' (0x90)
const VERSION_CONTRACT = 2 << 3; // 'C' (0x10)
const VERSION_MUXED_CONTRACT = 22 << 3; // 'W' (0xB0) — CAP-0084

function crc16XModem(bytes) {
  let crc = 0x0000;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Encode(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < bytes.length; i++) {
    buffer = (buffer << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(buffer >> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f];
  }
  return out;
}

function base32Decode(str) {
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 128 || BASE32_LOOKUP[code] === -1) {
      throw new Error(`Invalid Base32 char '${str[i]}' at index ${i}`);
    }
    buffer = (buffer << 5) | BASE32_LOOKUP[code];
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function encodeStrKey(versionByte, payload) {
  const raw = new Uint8Array(1 + payload.length + 2);
  raw[0] = versionByte;
  raw.set(payload, 1);
  const crc = crc16XModem(raw.subarray(0, 1 + payload.length));
  raw[1 + payload.length] = crc & 0xff;
  raw[2 + payload.length] = (crc >> 8) & 0xff;
  return base32Encode(raw);
}

function decodeStrKey(expectedVersion, encoded) {
  const raw = base32Decode(encoded.trim());
  if (raw.length < 4 || raw[0] !== expectedVersion) {
    throw new Error(`Invalid StrKey prefix/version for ${encoded}`);
  }
  const body = raw.subarray(0, raw.length - 2);
  const crc = crc16XModem(body);
  if (raw[raw.length - 2] !== (crc & 0xff) || raw[raw.length - 1] !== ((crc >> 8) & 0xff)) {
    throw new Error(`Invalid StrKey CRC16 checksum for ${encoded}`);
  }
  return raw.subarray(1, raw.length - 2);
}

function generateStellarKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  // Ed25519 SPKI DER is 44 bytes (last 32 = raw pubkey); PKCS8 DER is 48 bytes (last 32 = raw seed)
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' });
  const rawPub = spki.subarray(spki.length - 32);
  const rawSeed = pkcs8.subarray(pkcs8.length - 32);
  return {
    publicKey: encodeStrKey(VERSION_ACCOUNT_ID, rawPub),
    secretKey: encodeStrKey(VERSION_SEED, rawSeed),
  };
}

/**
 * Encodes a Soroban Contract ID (`C...`) + uint64 sub-account ID into a
 * CAP-0084 SC_ADDRESS_TYPE_MUXED_CONTRACT (`W...`) StrKey address (69 chars).
 */
function encodeMuxedContractAddress(contractId, muxedId) {
  const contractBytes = decodeStrKey(VERSION_CONTRACT, contractId);
  if (contractBytes.length !== 32) {
    throw new Error(`Contract hash must be 32 bytes, got ${contractBytes.length}`);
  }
  const id = BigInt(muxedId);
  const payload = new Uint8Array(40);
  payload.set(contractBytes, 0);
  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  dv.setBigUint64(32, id, false); // big-endian u64 per CAP-0084
  return encodeStrKey(VERSION_MUXED_CONTRACT, payload);
}

// ============================================================================
// CLI Argument & Environment Parsing
// ============================================================================
function parseArgs(argv) {
  const opts = {
    fundOnly: false,
    fresh: false,
    skipDemoTxs: false,
    asset: process.env.VAULT_ASSET_CONTRACT || NATIVE_XLM_SAC,
    subAccountId: '1001',
    oracleWasm: null,
    yieldWasm: null,
    vaultWasm: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--fund-only') opts.fundOnly = true;
    else if (arg === '--fresh') opts.fresh = true;
    else if (arg === '--skip-demo-txs') opts.skipDemoTxs = true;
    else if (arg === '--asset' && argv[i + 1]) opts.asset = argv[++i];
    else if (arg === '--sub-account-id' && argv[i + 1]) opts.subAccountId = argv[++i];
    else if (arg === '--oracle-wasm' && argv[i + 1]) opts.oracleWasm = argv[++i];
    else if (arg === '--yield-wasm' && argv[i + 1]) opts.yieldWasm = argv[++i];
    else if (arg === '--vault-wasm' && argv[i + 1]) opts.vaultWasm = argv[++i];
  }
  return opts;
}

function readDotEnv(filePath) {
  const map = {};
  if (!fs.existsSync(filePath)) return map;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    map[k] = v;
  }
  return map;
}

function writeDotEnv(filePath, entries) {
  const header = [
    '# Auto-generated by scripts/deploy-testnet.mjs (GITIGNORED — Testnet only!)',
    `# Updated: ${new Date().toISOString()}`,
    '',
  ];
  const body = Object.entries(entries)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${v}`);
  fs.writeFileSync(filePath, [...header, ...body, ''].join('\n'), 'utf8');
}

// ============================================================================
// Stellar CLI Wrapper & Soroban RPC / Horizon Helpers
// ============================================================================
function resolveStellarCli() {
  const candidates = [
    path.join(REPO_ROOT, 'bin', process.platform === 'win32' ? 'stellar.exe' : 'stellar'),
    path.join(REPO_ROOT, 'bin', 'stellar'),
    'stellar',
  ];
  for (const candidate of candidates) {
    if (candidate !== 'stellar' && !fs.existsSync(candidate)) continue;
    const res = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (res.status === 0) {
      return {
        bin: candidate,
        version: (res.stdout || res.stderr || '').trim().split(/\r?\n/)[0],
      };
    }
  }
  return null;
}

async function rpcCall(method, params = {}) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status} for ${method}`);
  const data = await res.json();
  if (data.error) throw new Error(`RPC ${method} error: ${JSON.stringify(data.error)}`);
  return data.result;
}

async function getAccountHorizon(publicKey) {
  const res = await fetch(`${HORIZON_URL}/accounts/${publicKey}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon GET /accounts/${publicKey} failed: ${res.status}`);
  return res.json();
}

async function fundViaFriendbot(label, publicKey, retries = 4) {
  const existing = await getAccountHorizon(publicKey);
  if (existing) {
    const xlm = existing.balances?.find((b) => b.asset_type === 'native')?.balance || '0';
    console.log(`  [funded] ${label.padEnd(9)} ${publicKey} (existing balance: ${xlm} XLM)`);
    return { funded: true, newlyFunded: false, balanceXlm: xlm };
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    console.log(
      `  [friendbot] Funding ${label} ${publicKey} (attempt ${attempt}/${retries})...`
    );
    try {
      const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`, {
        signal: AbortSignal.timeout(25000),
      });
      const text = await res.text();
      if (res.ok) {
        let txHash = null;
        try {
          const parsed = JSON.parse(text);
          txHash = parsed.hash || null;
        } catch {
          // ignore
        }
        const acct = await getAccountHorizon(publicKey);
        const xlm = acct?.balances?.find((b) => b.asset_type === 'native')?.balance || '10000';
        console.log(`  [ok]     ${label.padEnd(9)} funded (${xlm} XLM)${txHash ? ` tx=${txHash}` : ''}`);
        return { funded: true, newlyFunded: true, balanceXlm: xlm, txHash };
      }
      lastErr = new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
    } catch (err) {
      lastErr = err;
      const detail = err?.cause?.code || err?.cause?.message || err.message;
      console.warn(`  [warn]   Friendbot attempt ${attempt} error: ${detail}`);
      // Friendbot sometimes commits the ledger tx even if socket drops; check Horizon
      try {
        const acct = await getAccountHorizon(publicKey);
        if (acct) {
          const xlm = acct.balances?.find((b) => b.asset_type === 'native')?.balance || '10000';
          console.log(`  [ok]     ${label.padEnd(9)} confirmed funded on Horizon (${xlm} XLM)`);
          return { funded: true, newlyFunded: true, balanceXlm: xlm };
        }
      } catch {
        // ignore check error and retry
      }
    }

    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  throw new Error(
    `Friendbot failed for ${label} (${publicKey}) after ${retries} attempts: ${lastErr?.message || lastErr}`
  );
}

async function getLatestAccountTx(publicKey) {
  try {
    const res = await fetch(
      `${HORIZON_URL}/accounts/${publicKey}/transactions?order=desc&limit=1`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const rec = data?._embedded?.records?.[0];
    if (!rec) return null;
    return {
      hash: rec.hash,
      ledger: rec.ledger,
      successful: rec.successful,
      createdAt: rec.created_at,
    };
  } catch {
    return null;
  }
}

function extractTxHash(combinedOutput) {
  // Match 64-hex hash commonly emitted by stellar-cli ("Transaction hash: <64hex>" or an explorer link)
  // "Using wasm hash <64hex>" must not match: that is the code hash, not a transaction.
  const labeled = combinedOutput.match(
    /(?:transaction\s+hash|tx\s*hash)(?:\s+is)?[:=\s]+([0-9a-f]{64})/i
  );
  if (labeled) return labeled[1].toLowerCase();
  const urlMatch = combinedOutput.match(/\/tx\/([0-9a-f]{64})/i);
  if (urlMatch) return urlMatch[1].toLowerCase();
  return null;
}

async function runStellar(cliBin, args, { sourcePublicKey = null, label = '' } = {}) {
  const beforeTx = sourcePublicKey ? await getLatestAccountTx(sourcePublicKey) : null;
  const res = spawnSync(cliBin, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      STELLAR_RPC_URL: RPC_URL,
      STELLAR_NETWORK_PASSPHRASE: NETWORK_PASSPHRASE,
    },
  });

  const stdout = (res.stdout || '').trim();
  const stderr = (res.stderr || '').trim();
  const combined = `${stdout}\n${stderr}`;

  if (res.status !== 0) {
    const err = new Error(
      `stellar ${label || args.slice(0, 3).join(' ')} failed (exit ${res.status}):\n${combined}`
    );
    err.stdout = stdout;
    err.stderr = stderr;
    throw err;
  }

  let txHash = extractTxHash(combined);
  let ledger = null;

  // Fallback: fetch exact latest confirmed tx hash from Horizon if CLI omitted it
  if (!txHash && sourcePublicKey) {
    for (let i = 0; i < 4; i++) {
      const afterTx = await getLatestAccountTx(sourcePublicKey);
      if (afterTx && afterTx.hash && afterTx.hash !== beforeTx?.hash) {
        txHash = afterTx.hash;
        ledger = afterTx.ledger;
        break;
      }
      await new Promise((r) => setTimeout(r, 800));
    }
  } else if (txHash) {
    try {
      const txInfo = await rpcCall('getTransaction', { hash: txHash });
      if (txInfo?.ledger) ledger = txInfo.ledger;
    } catch {
      // optional enrichment
    }
  }

  return { stdout, stderr, txHash, ledger };
}

// ============================================================================
// WASM Artifact Discovery
// ============================================================================
function findWasm(contractName, overridePath) {
  if (overridePath) {
    const resolved = path.resolve(REPO_ROOT, overridePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Specified WASM for ${contractName} not found: ${resolved}`);
    }
    return resolved;
  }

  const candidates = [
    // `stellar contract build` writes to the workspace target directory, so look there first
    path.join(REPO_ROOT, 'target', 'wasm32v1-none', 'release', `${contractName}.wasm`),
    path.join(REPO_ROOT, 'contracts', 'target', 'wasm32v1-none', 'release', `${contractName}.wasm`),
    path.join(REPO_ROOT, 'contracts', 'target', 'wasm32-unknown-unknown', 'release', `${contractName}.wasm`),
    path.join(REPO_ROOT, 'contracts', contractName, 'target', 'wasm32v1-none', 'release', `${contractName}.wasm`),
    path.join(REPO_ROOT, 'contracts', contractName, 'target', 'wasm32-unknown-unknown', 'release', `${contractName}.wasm`),
    path.join(REPO_ROOT, 'target', 'wasm32-unknown-unknown', 'release', `${contractName}.wasm`),
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function relativeUnix(absPath) {
  return path.relative(REPO_ROOT, absPath).replace(/\\/g, '/');
}

// ============================================================================
// Contract Upload, Deploy & Live Testnet Execution
// ============================================================================
async function uploadAndDeploy(cliBin, name, wasmPath, deployer) {
  console.log(`\n[deploy] Uploading ${name} (${relativeUnix(wasmPath)})...`);
  const upload = await runStellar(
    cliBin,
    [
      'contract',
      'upload',
      '--wasm',
      wasmPath,
      '--source-account',
      deployer.secretKey,
      '--rpc-url',
      RPC_URL,
      '--network-passphrase',
      NETWORK_PASSPHRASE,
    ],
    { sourcePublicKey: deployer.publicKey, label: `upload ${name}` }
  );
  const wasmHash = upload.stdout.split(/\r?\n/).pop().trim();
  console.log(`  wasmHash   : ${wasmHash}`);
  if (upload.txHash) console.log(`  uploadTx   : ${upload.txHash}`);

  console.log(`[deploy] Deploying ${name} instance on Stellar Testnet...`);
  const deploy = await runStellar(
    cliBin,
    [
      'contract',
      'deploy',
      '--wasm-hash',
      wasmHash,
      '--source-account',
      deployer.secretKey,
      '--rpc-url',
      RPC_URL,
      '--network-passphrase',
      NETWORK_PASSPHRASE,
    ],
    { sourcePublicKey: deployer.publicKey, label: `deploy ${name}` }
  );
  const contractId = deploy.stdout.split(/\r?\n/).pop().trim();
  const explorerUrl = `${EXPLORER_BASE}/contract/${contractId}`;
  console.log(`  contractId : ${contractId}`);
  console.log(`  explorer   : ${explorerUrl}`);
  if (deploy.txHash) console.log(`  deployTx   : ${deploy.txHash}`);

  return {
    contractId,
    wasmHash,
    wasmPath: relativeUnix(wasmPath),
    uploadTxHash: upload.txHash,
    uploadLedger: upload.ledger,
    deployTxHash: deploy.txHash,
    deployLedger: deploy.ledger,
    explorerUrl,
  };
}

async function invokeContract(
  cliBin,
  { contractId, fn, fnArgs = [], signer, label, send = 'yes' }
) {
  const cliArgs = [
    'contract',
    'invoke',
    '--id',
    contractId,
    '--source-account',
    signer.secretKey,
    '--rpc-url',
    RPC_URL,
    '--network-passphrase',
    NETWORK_PASSPHRASE,
    '--send',
    send,
    // Interest accrues every ledger, so a call can cost slightly more than its simulation did.
    '--instruction-leeway',
    '2000000',
    '--',
    fn,
    ...fnArgs,
  ];
  console.log(`\n[tx] ${label} -> ${fn}(${fnArgs.join(' ')})`);
  const res = await runStellar(cliBin, cliArgs, {
    sourcePublicKey: send === 'yes' ? signer.publicKey : null,
    label: `${label} (${fn})`,
  });
  console.log(`  result : ${res.stdout || '(void)'}`);
  if (res.txHash) {
    console.log(`  txHash : ${res.txHash}`);
    console.log(`  link   : ${EXPLORER_BASE}/tx/${res.txHash}`);
  }
  return res;
}

function recordTx(
  transactions,
  { step, label, contract, fn, txHash, ledger, result, amountXlm, status = 'SUCCESS' }
) {
  transactions.push({
    name: step,
    label,
    contract,
    function: fn,
    hash: txHash || null,
    ledger: ledger || null,
    ...(amountXlm !== undefined ? { amountXlm } : {}),
    status,
    result: result || null,
    explorerUrl: txHash ? `${EXPLORER_BASE}/tx/${txHash}` : null,
    timestamp: new Date().toISOString(),
  });
}

function saveDeployments(data) {
  fs.mkdirSync(path.dirname(DEPLOYMENTS_PATH), { recursive: true });
  fs.writeFileSync(DEPLOYMENTS_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

// ============================================================================
// Main Orchestrator
// ============================================================================
/** The symbol `transfer` as base64 XDR, the form in which RPC filters event topics. */
const TRANSFER_TOPIC = 'AAAADwAAAAh0cmFuc2Zlcg==';

/** Index of a transaction's transfer event, numbered as in the RPC event ID (like the operator does). */
async function findTransferEventIndex(tx, tokenContract) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const res = await rpcCall('getEvents', {
      startLedger: tx.ledger,
      endLedger: tx.ledger + 1,
      // Only transfers: the same transaction also has fee events from the XLM contract.
      filters: [
        { type: 'contract', contractIds: [tokenContract], topics: [[TRANSFER_TOPIC, '*', '*', '*']] },
      ],
      pagination: { limit: 1000 },
    }).catch(() => null);
    const event = res?.events?.find((e) => e.txHash === tx.txHash);
    if (event) return Number(event.id.split('-')[1]);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`No transfer event found for ${tx.txHash}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  console.log('================================================================');
  console.log('  Alcove — Stellar Testnet Live Deployment & Verification');
  console.log('================================================================');
  console.log(`  RPC URL    : ${RPC_URL}`);
  console.log(`  Horizon    : ${HORIZON_URL}`);
  console.log(`  Asset SAC  : ${opts.asset}`);

  // 1. Verify live Testnet RPC connectivity
  const latestLedger = await rpcCall('getLatestLedger');
  console.log(
    `  Live Ledger: #${latestLedger.sequence} (protocol v${latestLedger.protocolVersion})`
  );

  // 2. Load or generate Testnet keypairs (.env.testnet)
  const existingEnv = opts.fresh ? {} : readDotEnv(ENV_TESTNET_PATH);
  const deployer =
    existingEnv.DEPLOYER_PUBLIC_KEY && existingEnv.DEPLOYER_SECRET_KEY
      ? { publicKey: existingEnv.DEPLOYER_PUBLIC_KEY, secretKey: existingEnv.DEPLOYER_SECRET_KEY }
      : generateStellarKeypair();
  const guardian =
    existingEnv.GUARDIAN_PUBLIC_KEY && existingEnv.GUARDIAN_SECRET_KEY
      ? { publicKey: existingEnv.GUARDIAN_PUBLIC_KEY, secretKey: existingEnv.GUARDIAN_SECRET_KEY }
      : generateStellarKeypair();
  const depositor =
    existingEnv.DEPOSITOR_PUBLIC_KEY && existingEnv.DEPOSITOR_SECRET_KEY
      ? { publicKey: existingEnv.DEPOSITOR_PUBLIC_KEY, secretKey: existingEnv.DEPOSITOR_SECRET_KEY }
      : generateStellarKeypair();

  console.log('\n[accounts] Ensuring Testnet accounts are funded via Friendbot...');
  const deployerFund = await fundViaFriendbot('deployer', deployer.publicKey);
  const guardianFund = await fundViaFriendbot('guardian', guardian.publicKey);
  const depositorFund = await fundViaFriendbot('depositor', depositor.publicKey);

  const envPayload = {
    STELLAR_RPC_URL: RPC_URL,
    STELLAR_NETWORK_PASSPHRASE: `"${NETWORK_PASSPHRASE}"`,
    VAULT_ASSET_CONTRACT: opts.asset,
    DEPLOYER_PUBLIC_KEY: deployer.publicKey,
    DEPLOYER_SECRET_KEY: deployer.secretKey,
    GUARDIAN_PUBLIC_KEY: guardian.publicKey,
    GUARDIAN_SECRET_KEY: guardian.secretKey,
    DEPOSITOR_PUBLIC_KEY: depositor.publicKey,
    DEPOSITOR_SECRET_KEY: depositor.secretKey,
  };
  writeDotEnv(ENV_TESTNET_PATH, envPayload);
  console.log(`[env] Saved Testnet credentials to ${relativeUnix(ENV_TESTNET_PATH)} (gitignored).`);

  // Load existing deployments.json base so we preserve defaults
  const deployments = fs.existsSync(DEPLOYMENTS_PATH)
    ? JSON.parse(fs.readFileSync(DEPLOYMENTS_PATH, 'utf8'))
    : {};

  deployments.network = 'testnet';
  deployments.rpcUrl = RPC_URL;
  deployments.horizonUrl = HORIZON_URL;
  deployments.networkPassphrase = NETWORK_PASSPHRASE;
  deployments.explorerBaseUrl = EXPLORER_BASE;
  deployments.protocolVersion = latestLedger.protocolVersion;
  deployments.assetContractId = opts.asset;
  deployments.cctpForwarderContractId = CCTP_FORWARDER_CONTRACT;
  deployments.usdcSacContractId = TESTNET_USDC_SAC;
  deployments.accounts = {
    deployer: deployer.publicKey,
    guardian: guardian.publicKey,
    depositor: depositor.publicKey,
  };
  deployments.externalContracts = {
    usdcSac: TESTNET_USDC_SAC,
    nativeXlmSac: NATIVE_XLM_SAC,
    cctpForwarder: CCTP_FORWARDER_CONTRACT,
    blendTestnetV2Pool: BLEND_TESTNET_V2_POOL,
    reflectorExternalOracle: REFLECTOR_EXTERNAL_ORACLE,
    reflectorStellarDexOracle: REFLECTOR_STELLAR_DEX_ORACLE,
  };

  if (opts.fundOnly) {
    deployments.status = deployments.vaultContractId ? deployments.status : 'accounts_funded';
    saveDeployments(deployments);
    console.log('\n[done] --fund-only complete. Accounts funded & recorded in config/deployments.json.');
    return;
  }

  // 3. Check Stellar CLI availability
  const cli = resolveStellarCli();
  if (!cli) {
    throw new Error(
      'stellar-cli binary not found in bin/stellar.exe or PATH. Install stellar-cli first.'
    );
  }
  console.log(`\n[cli] Using ${cli.bin} (${cli.version})`);

  // 4. Discover compiled WASM artifacts
  const wasmPaths = {
    oracleGuard: findWasm('oracle_guard', opts.oracleWasm),
    yieldAdapter: findWasm('yield_adapter', opts.yieldWasm),
    omnibusVault: findWasm('omnibus_vault', opts.vaultWasm),
  };

  const missing = Object.entries(wasmPaths)
    .filter(([, p]) => !p)
    .map(([k]) => k);
  if (missing.length > 0) {
    deployments.status = 'awaiting_wasm_artifacts';
    saveDeployments(deployments);
    console.error(`\n[error] Missing compiled .wasm artifacts for: ${missing.join(', ')}`);
    console.error(
      'Build contracts first (`stellar contract build`), then re-run `node scripts/deploy-testnet.mjs`.'
    );
    process.exit(1);
  }

  const transactions = [];
  if (deployerFund.txHash) {
    recordTx(transactions, {
      step: 'friendbot_deployer',
      label: 'Friendbot fund deployer account',
      contract: 'horizon',
      fn: 'friendbot',
      txHash: deployerFund.txHash,
    });
  }

  // 5. Upload & Deploy all 3 contracts first so all Contract IDs exist before cross-linking init
  const oracleDeploy = await uploadAndDeploy(cli.bin, 'oracle_guard', wasmPaths.oracleGuard, deployer);
  const yieldDeploy = await uploadAndDeploy(cli.bin, 'yield_adapter', wasmPaths.yieldAdapter, deployer);
  const vaultDeploy = await uploadAndDeploy(cli.bin, 'omnibus_vault', wasmPaths.omnibusVault, deployer);

  for (const [key, info] of [
    ['oracleGuard', oracleDeploy],
    ['yieldAdapter', yieldDeploy],
    ['omnibusVault', vaultDeploy],
  ]) {
    if (info.deployTxHash) {
      recordTx(transactions, {
        step: `deploy_${key}`,
        label: `Deploy ${key} contract to Stellar Testnet`,
        contract: key,
        fn: 'deploy',
        txHash: info.deployTxHash,
        ledger: info.deployLedger,
        result: info.contractId,
      });
    }
  }

  // Generate real CAP-0084 W... MuxedAddress for omnibus_vault + subAccountId
  const muxedAddress = encodeMuxedContractAddress(vaultDeploy.contractId, opts.subAccountId);
  console.log(`\n[cap-0084] Generated real W... MuxedAddress for OmnibusVault:`);
  console.log(`  baseContract : ${vaultDeploy.contractId}`);
  console.log(`  subAccountId : ${opts.subAccountId}`);
  console.log(`  muxedAddress : ${muxedAddress} (${muxedAddress.length} chars)`);

  // 6. Initialize all 3 contracts on Stellar Testnet
  // 6a. oracle_guard.initialize(admin, primary_oracle, secondary_oracle, max_depeg_bps, max_divergence_bps, max_staleness_secs)
  const initOracle = await invokeContract(cli.bin, {
    contractId: oracleDeploy.contractId,
    fn: 'initialize',
    fnArgs: [
      '--admin',
      guardian.publicKey,
      '--primary_oracle',
      REFLECTOR_EXTERNAL_ORACLE,
      '--secondary_oracle',
      REFLECTOR_STELLAR_DEX_ORACLE,
      '--max_depeg_bps',
      '50',
      '--max_divergence_bps',
      '25',
      '--max_staleness_secs',
      '3600',
    ],
    signer: guardian,
    label: 'Initialize OracleGuard (live Reflector External + Stellar DEX SEP-40 oracles)',
  });
  recordTx(transactions, {
    step: 'init_oracle_guard',
    label: 'Initialize SEP-40 OracleGuard circuit breaker',
    contract: 'oracleGuard',
    fn: 'initialize',
    txHash: initOracle.txHash,
    ledger: initOracle.ledger,
    result: initOracle.stdout,
  });

  // 6b. Set healthy demo feeds on oracle_guard so sweeps succeed initially ($1.00 = 10_000_000)
  const nowSec = Math.floor(Date.now() / 1000);
  const seedFeeds = await invokeContract(cli.bin, {
    contractId: oracleDeploy.contractId,
    fn: 'set_demo_feeds',
    fnArgs: [
      '--primary_price',
      '10000000',
      '--primary_ts',
      String(nowSec),
      '--secondary_price',
      '10000000',
      '--secondary_ts',
      String(nowSec),
    ],
    signer: guardian,
    label: 'Seed healthy SEP-40 dual oracle feeds ($1.00 / $1.00)',
  });
  recordTx(transactions, {
    step: 'oracle_seed_healthy',
    label: 'Seed healthy dual-oracle feeds ($1.0000 / $1.0000)',
    contract: 'oracleGuard',
    fn: 'set_demo_feeds',
    txHash: seedFeeds.txHash,
    ledger: seedFeeds.ledger,
    result: seedFeeds.stdout,
  });

  // 6c. yield_adapter.initialize(admin, vault, asset, target_pool, apy_bps)
  const initYield = await invokeContract(cli.bin, {
    contractId: yieldDeploy.contractId,
    fn: 'initialize',
    fnArgs: [
      '--admin',
      deployer.publicKey,
      '--vault',
      vaultDeploy.contractId,
      '--asset',
      opts.asset,
      '--target_pool',
      BLEND_TESTNET_V2_POOL,
      '--apy_bps',
      '0',
    ],
    signer: deployer,
    label: 'Initialize YieldAdapter (Blend TestnetV2 pool)',
  });
  recordTx(transactions, {
    step: 'init_yield_adapter',
    label: 'Initialize YieldAdapter linked to OmnibusVault',
    contract: 'yieldAdapter',
    fn: 'initialize',
    txHash: initYield.txHash,
    ledger: initYield.ledger,
    result: initYield.stdout,
  });

  // 6d. Supply deposits to the Blend pool. Plain supply (not collateral), because the adapter never borrows.
  const blendMode = await invokeContract(cli.bin, {
    contractId: yieldDeploy.contractId,
    fn: 'set_blend_mode',
    fnArgs: ['--enabled', 'true', '--use_supply_collateral', 'false'],
    signer: deployer,
    label: 'Connect YieldAdapter to the Blend TestnetV2 pool',
  });
  recordTx(transactions, {
    step: 'enable_blend',
    label: 'Connect YieldAdapter to the Blend TestnetV2 pool',
    contract: 'yieldAdapter',
    fn: 'set_blend_mode',
    txHash: blendMode.txHash,
    ledger: blendMode.ledger,
    result: blendMode.stdout,
  });

  // 6e. omnibus_vault.initialize(admin, operator, asset, yield_adapter, oracle_guard, sweep_threshold_bps)
  const initVault = await invokeContract(cli.bin, {
    contractId: vaultDeploy.contractId,
    fn: 'initialize',
    fnArgs: [
      '--admin',
      deployer.publicKey,
      '--operator',
      guardian.publicKey,
      '--asset',
      opts.asset,
      '--yield_adapter',
      yieldDeploy.contractId,
      '--oracle_guard',
      oracleDeploy.contractId,
      '--sweep_threshold_bps',
      '1000',
    ],
    signer: deployer,
    label: 'Initialize OmnibusVault (CAP-0084 institutional vault)',
  });
  recordTx(transactions, {
    step: 'init_omnibus_vault',
    label: 'Initialize OmnibusVault linked to OracleGuard & YieldAdapter',
    contract: 'omnibusVault',
    fn: 'initialize',
    txHash: initVault.txHash,
    ledger: initVault.ledger,
    result: initVault.stdout,
  });

  // 7. Execute real live Testnet verification transactions
  if (!opts.skipDemoTxs) {
    // 7a. Blend rounds in its own favour by a few units, so a small reserve covers that
    const fundRes = await invokeContract(cli.bin, {
      contractId: yieldDeploy.contractId,
      fn: 'fund_yield_reserve',
      fnArgs: ['--from', deployer.publicKey, '--amount', '10000000'],
      signer: deployer,
      label: 'Fund the 1 XLM rounding reserve',
    });
    recordTx(transactions, {
      step: 'fund_yield_reserve',
      label: 'Fund the reserve that covers Blend rounding',
      contract: 'yieldAdapter',
      fn: 'fund_yield_reserve',
      txHash: fundRes.txHash,
      ledger: fundRes.ledger,
      amountXlm: 1,
      result: fundRes.stdout,
    });

    // 7b. Deposit 100 tokens (1_000_000_000 stroops = 100 XLM) via real CAP-0084 W... MuxedAddress
    // The depositor becomes the owner of the sub-account; no admin call is involved.
    // Falls back to deposit_for_id only if Testnet RPC/protocol rejects W... XDR encoding
    const depositAmount = '1000000000';
    try {
      const depMuxed = await invokeContract(cli.bin, {
        contractId: vaultDeploy.contractId,
        fn: 'deposit_muxed',
        fnArgs: [
          '--from',
          depositor.publicKey,
          '--to',
          muxedAddress,
          '--amount',
          depositAmount,
        ],
        signer: depositor,
        label: `Deposit 100 XLM via CAP-0084 W... MuxedAddress (#${opts.subAccountId})`,
      });
      recordTx(transactions, {
        step: 'deposit_muxed',
        label: `Deposit via real CAP-0084 W... MuxedAddress (sub-account #${opts.subAccountId})`,
        contract: 'omnibusVault',
        fn: 'deposit_muxed',
        txHash: depMuxed.txHash,
        ledger: depMuxed.ledger,
        amountXlm: 100,
        result: depMuxed.stdout,
      });
    } catch (err) {
      console.warn(
        `  [warn] deposit_muxed via W... failed (${err.message.split('\n')[0]}). Falling back to deposit_for_id...`
      );
      const depById = await invokeContract(cli.bin, {
        contractId: vaultDeploy.contractId,
        fn: 'deposit_for_id',
        fnArgs: [
          '--from',
          depositor.publicKey,
          '--muxed_id',
          opts.subAccountId,
          '--amount',
          depositAmount,
        ],
        signer: depositor,
        label: `Deposit 100 XLM via deposit_for_id (#${opts.subAccountId})`,
      });
      recordTx(transactions, {
        step: 'deposit_for_id',
        label: `Deposit for virtual sub-account #${opts.subAccountId}`,
        contract: 'omnibusVault',
        fn: 'deposit_for_id',
        txHash: depById.txHash,
        ledger: depById.ledger,
        amountXlm: 100,
        result: depById.stdout,
      });
    }

    // 7c. Ownership flow: the owner claims an account, then someone else pays it with a plain
    //     token transfer to the W... address, which the operator credits.
    const claimedAddress = encodeMuxedContractAddress(vaultDeploy.contractId, CLAIMED_ACCOUNT_ID);
    const claimRes = await invokeContract(cli.bin, {
      contractId: vaultDeploy.contractId,
      fn: 'register_sub_account',
      fnArgs: ['--owner', depositor.publicKey, '--muxed_id', CLAIMED_ACCOUNT_ID],
      signer: depositor,
      label: `Owner claims account #${CLAIMED_ACCOUNT_ID}`,
    });
    recordTx(transactions, {
      step: 'claim_account',
      label: `Owner claims account #${CLAIMED_ACCOUNT_ID} before anyone pays`,
      contract: 'omnibusVault',
      fn: 'register_sub_account',
      txHash: claimRes.txHash,
      ledger: claimRes.ledger,
      result: claimRes.stdout,
    });

    const payRes = await invokeContract(cli.bin, {
      contractId: opts.asset,
      fn: 'transfer',
      fnArgs: ['--from', deployer.publicKey, '--to', claimedAddress, '--amount', '200000000'],
      signer: deployer,
      label: 'Another wallet sends 20 XLM to the W... address with a plain transfer',
    });
    recordTx(transactions, {
      step: 'plain_transfer',
      label: `Another wallet sends 20 XLM to the W... address of #${CLAIMED_ACCOUNT_ID} with a plain transfer`,
      contract: 'xlmSac',
      fn: 'transfer',
      txHash: payRes.txHash,
      ledger: payRes.ledger,
      amountXlm: 20,
      result: payRes.stdout,
    });

    const creditRes = await invokeContract(cli.bin, {
      contractId: vaultDeploy.contractId,
      fn: 'credit_transfer',
      fnArgs: [
        '--muxed_id', CLAIMED_ACCOUNT_ID,
        '--sender', deployer.publicKey,
        '--amount', '200000000',
        '--tx_hash', payRes.txHash,
        '--event_index', String(await findTransferEventIndex(payRes, opts.asset)),
      ],
      signer: guardian,
      label: 'Operator credits the plain transfer',
    });
    recordTx(transactions, {
      step: 'credit_transfer',
      label: `Operator credits the plain transfer to #${CLAIMED_ACCOUNT_ID}`,
      contract: 'omnibusVault',
      fn: 'credit_transfer',
      txHash: creditRes.txHash,
      ledger: creditRes.ledger,
      amountXlm: 20,
      result: creditRes.stdout,
    });

    // 7d. Harvest what the Blend position really earned
    const harvestRes = await invokeContract(cli.bin, {
      contractId: vaultDeploy.contractId,
      fn: 'harvest_yield',
      signer: deployer,
      label: 'Harvest the interest earned in Blend into the share price',
    });
    recordTx(transactions, {
      step: 'harvest_yield',
      label: 'Harvest the interest earned in Blend into the share price',
      contract: 'omnibusVault',
      fn: 'harvest_yield',
      txHash: harvestRes.txHash,
      ledger: harvestRes.ledger,
      amountXlm: Number(harvestRes.stdout.replace(/\D/g, '') || 0) / 1e7,
      result: harvestRes.stdout,
    });

    // 7d2. The owner of the first account approves a hold for a platform. The platform collects
    //      less than was approved, which frees the rest.
    const holdRes = await invokeContract(cli.bin, {
      contractId: vaultDeploy.contractId,
      fn: 'place_hold',
      fnArgs: [
        '--muxed_id', opts.subAccountId,
        '--owner', depositor.publicKey,
        '--platform', deployer.publicKey,
        '--order_id', DEMO_ORDER_ID,
        '--amount', '300000000',
        '--expires_at', String(Math.floor(Date.now() / 1000) + 86_400),
      ],
      signer: depositor,
      label: 'Owner approves a hold of 30 XLM for one order',
    });
    recordTx(transactions, {
      step: 'place_hold',
      label: `Owner approves a hold of 30 XLM for order ${DEMO_ORDER_ID}`,
      contract: 'omnibusVault',
      fn: 'place_hold',
      txHash: holdRes.txHash,
      ledger: holdRes.ledger,
      amountXlm: 30,
      result: holdRes.stdout,
    });

    const collectRes = await invokeContract(cli.bin, {
      contractId: vaultDeploy.contractId,
      fn: 'collect_hold',
      fnArgs: [
        '--platform', deployer.publicKey,
        '--muxed_id', opts.subAccountId,
        '--order_id', DEMO_ORDER_ID,
        '--amount', '200000000',
        '--recipient', deployer.publicKey,
      ],
      signer: deployer,
      label: 'Platform collects 20 XLM of the hold',
    });
    recordTx(transactions, {
      step: 'collect_hold',
      label: 'Platform collects 20 XLM of the 30 XLM hold; 10 XLM is free again',
      contract: 'omnibusVault',
      fn: 'collect_hold',
      txHash: collectRes.txHash,
      ledger: collectRes.ledger,
      amountXlm: 20,
      result: collectRes.stdout,
    });

    // 7e. Feed diverging prices and let check_safety() trip the breaker by itself
    const attackSec = String(Math.floor(Date.now() / 1000));
    const attackFeeds = await invokeContract(cli.bin, {
      contractId: oracleDeploy.contractId,
      fn: 'set_demo_feeds',
      fnArgs: [
        '--primary_price', '11840000', '--primary_ts', attackSec,
        '--secondary_price', '10000000', '--secondary_ts', attackSec,
      ],
      signer: guardian,
      label: 'Inject a simulated single-venue price spike ($1.184 vs $1.000)',
    });
    recordTx(transactions, {
      step: 'oracle_inject_divergence',
      label: 'Inject a simulated price spike into one feed ($1.184 vs $1.000)',
      contract: 'oracleGuard',
      fn: 'set_demo_feeds',
      txHash: attackFeeds.txHash,
      ledger: attackFeeds.ledger,
      result: attackFeeds.stdout,
    });

    const tripRes = await invokeContract(cli.bin, {
      contractId: oracleDeploy.contractId,
      fn: 'check_safety',
      signer: deployer,
      label: 'check_safety() detects the divergence and trips the breaker',
    });
    const tripReport = JSON.parse(tripRes.stdout);
    if (tripReport.is_safe !== false || tripReport.reason_code !== 'DIVERGE') {
      throw new Error(`Expected check_safety to trip with DIVERGE, got: ${tripRes.stdout}`);
    }
    recordTx(transactions, {
      step: 'oracle_trip',
      label: 'check_safety() detects the divergence and trips the breaker (DIVERGE)',
      contract: 'oracleGuard',
      fn: 'check_safety',
      txHash: tripRes.txHash,
      ledger: tripRes.ledger,
      result: tripRes.stdout,
    });

    // 7f. The owner withdraws 25 XLM while the breaker is tripped
    const withdrawRes = await invokeContract(cli.bin, {
      contractId: vaultDeploy.contractId,
      fn: 'withdraw',
      fnArgs: [
        '--muxed_id',
        opts.subAccountId,
        '--recipient',
        depositor.publicKey,
        '--amount',
        '250000000',
        '--owner_auth',
        depositor.publicKey,
      ],
      signer: depositor,
      label: 'Withdraw 25 XLM while circuit breaker is TRIPPED (unconditional exit hatch)',
    });
    recordTx(transactions, {
      step: 'withdraw_under_breaker',
      label: 'Owner withdraws 25 XLM while the breaker is tripped',
      contract: 'omnibusVault',
      fn: 'withdraw',
      txHash: withdrawRes.txHash,
      ledger: withdrawRes.ledger,
      amountXlm: 25,
      result: withdrawRes.stdout,
    });

    // 7g. Restore healthy feeds, then reset the breaker
    const healthySec = String(Math.floor(Date.now() / 1000));
    await invokeContract(cli.bin, {
      contractId: oracleDeploy.contractId,
      fn: 'set_demo_feeds',
      fnArgs: [
        '--primary_price', '10000000', '--primary_ts', healthySec,
        '--secondary_price', '10000000', '--secondary_ts', healthySec,
      ],
      signer: guardian,
      label: 'Restore healthy feeds',
    });
    const resetRes = await invokeContract(cli.bin, {
      contractId: oracleDeploy.contractId,
      fn: 'reset_circuit_breaker',
      fnArgs: [],
      signer: guardian,
      label: 'Reset SEP-40 OracleGuard circuit breaker to HEALTHY',
    });
    recordTx(transactions, {
      step: 'oracle_reset',
      label: 'Reset SEP-40 OracleGuard circuit breaker to healthy',
      contract: 'oracleGuard',
      fn: 'reset_circuit_breaker',
      txHash: resetRes.txHash,
      ledger: resetRes.ledger,
      result: resetRes.stdout,
    });
  }

  // 8. Persist complete deployments.json & update .env.testnet with deployed IDs
  const deployedAt = new Date().toISOString();
  deployments.deployedAt = deployedAt;
  deployments.status = 'deployed_and_verified';
  deployments.vaultContractId = vaultDeploy.contractId;
  deployments.oracleGuardContractId = oracleDeploy.contractId;
  deployments.yieldAdapterContractId = yieldDeploy.contractId;
  deployments.contracts = {
    oracleGuard: {
      contractId: oracleDeploy.contractId,
      wasmHash: oracleDeploy.wasmHash,
      wasmPath: oracleDeploy.wasmPath,
      uploadTx: oracleDeploy.uploadTxHash,
      deployTxHash: oracleDeploy.deployTxHash,
      initTx: initOracle.txHash,
      explorerUrl: oracleDeploy.explorerUrl,
    },
    yieldAdapter: {
      contractId: yieldDeploy.contractId,
      wasmHash: yieldDeploy.wasmHash,
      wasmPath: yieldDeploy.wasmPath,
      uploadTx: yieldDeploy.uploadTxHash,
      deployTxHash: yieldDeploy.deployTxHash,
      initTx: initYield.txHash,
      explorerUrl: yieldDeploy.explorerUrl,
    },
    omnibusVault: {
      contractId: vaultDeploy.contractId,
      wasmHash: vaultDeploy.wasmHash,
      wasmPath: vaultDeploy.wasmPath,
      uploadTx: vaultDeploy.uploadTxHash,
      deployTxHash: vaultDeploy.deployTxHash,
      initTx: initVault.txHash,
      explorerUrl: vaultDeploy.explorerUrl,
    },
  };
  deployments.muxedDemo = {
    subAccountId: Number(opts.subAccountId),
    baseContractId: vaultDeploy.contractId,
    muxedAddress,
  };
  deployments.blendMode = true;
  deployments.transactions = transactions;

  saveDeployments(deployments);

  writeDotEnv(ENV_TESTNET_PATH, {
    ...envPayload,
    ORACLE_GUARD_CONTRACT_ID: oracleDeploy.contractId,
    YIELD_ADAPTER_CONTRACT_ID: yieldDeploy.contractId,
    OMNIBUS_VAULT_CONTRACT_ID: vaultDeploy.contractId,
    DEMO_MUXED_ADDRESS: muxedAddress,
  });

  console.log('\n================================================================');
  console.log('  LIVE STELLAR TESTNET DEPLOYMENT COMPLETE');
  console.log('================================================================');
  console.log(`  OracleGuard   : ${oracleDeploy.contractId}`);
  console.log(`  YieldAdapter  : ${yieldDeploy.contractId}`);
  console.log(`  OmnibusVault  : ${vaultDeploy.contractId}`);
  console.log(`  CAP-0084 W... : ${muxedAddress}`);
  console.log(`  Transactions  : ${transactions.length} recorded in config/deployments.json`);
  console.log('================================================================\n');
}

main().catch((err) => {
  console.error('\n[FATAL]', err.message || err);
  process.exit(1);
});
