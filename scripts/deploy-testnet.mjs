#!/usr/bin/env node
/**
 * Deploys the Alcove vault to Stellar Testnet and records transactions that anyone can check.
 *
 * Needs Node >= 22.12, the Stellar CLI (`bin/stellar` or on PATH) and a built contract
 * (`stellar contract build`). No npm packages.
 *
 *  1. Creates or loads Testnet keys in `.env.testnet` (gitignored) and funds them with Friendbot.
 *  2. Uploads and deploys the vault. The constructor runs in the deployment transaction.
 *  3. Sends the recorded flow: claim, deposit, order, collection, a hold that expires, a
 *     withdrawal while deposits are paused, and a plain transfer from another wallet.
 *  4. Builds, but does not send, calls the vault must refuse. `verify-testnet.mjs` tries them.
 *  5. Writes everything to `config/deployments.json`, which the website and the scripts read.
 *
 * Usage: node scripts/deploy-testnet.mjs [--fresh]     --fresh makes new keys
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(REPO_ROOT, '.env.testnet');
const DEPLOYMENTS_PATH = path.join(REPO_ROOT, 'config', 'deployments.json');
const WASM_PATH = 'target/wasm32v1-none/release/alcove_vault.wasm';

const RPC_URL = 'https://soroban-testnet.stellar.org';
const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
const EXPLORER_BASE = 'https://stellar.expert/explorer/testnet';
/** The token contract of Testnet XLM. */
const XLM_CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

/** The account of the recorded order flow. */
const MAIN_ACCOUNT = '1001';
/** Claimed first, then paid by someone else with a plain transfer. */
const CLAIMED_ACCOUNT = '2001';
const ORDER = '5001';
const EXPIRING_ORDER = '5002';
const EXPIRING_HOLD_SECS = 90;

const xlm = (amount) => String(amount * 10_000_000);
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
// Keys and accounts
// ============================================================================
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
// Stellar CLI, RPC and Horizon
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

// ============================================================================
// Deployment
// ============================================================================
function stellar(cli, args, { signer, label }) {
  return runStellar(
    cli,
    [
      ...args.slice(0, 2),
      '--source-account', signer.secretKey,
      '--rpc-url', RPC_URL,
      '--network-passphrase', NETWORK_PASSPHRASE,
      ...args.slice(2),
    ],
    { sourcePublicKey: signer.publicKey, label }
  );
}

const lastLine = (text) => text.split(/\r?\n/).pop().trim();
const flags = (args) => Object.entries(args).flatMap(([key, value]) => [`--${key}`, String(value)]);

async function main() {
  const fresh = process.argv.includes('--fresh');
  const { protocolVersion } = await rpcCall('getLatestLedger');

  // 1. Keys. The admin, the operator, the customer and the shop are four different wallets.
  const saved = fresh ? {} : readDotEnv(ENV_PATH);
  const keypair = (name) =>
    saved[`${name}_PUBLIC_KEY`] && saved[`${name}_SECRET_KEY`]
      ? { publicKey: saved[`${name}_PUBLIC_KEY`], secretKey: saved[`${name}_SECRET_KEY`] }
      : generateStellarKeypair();
  const admin = keypair('DEPLOYER');
  const operator = keypair('GUARDIAN');
  const customer = keypair('DEPOSITOR');
  const shop = keypair('SHOP');
  const roles = { DEPLOYER: admin, GUARDIAN: operator, DEPOSITOR: customer, SHOP: shop };
  for (const [name, { publicKey }] of Object.entries(roles)) await fundViaFriendbot(name, publicKey);
  writeDotEnv(
    ENV_PATH,
    Object.fromEntries(
      Object.entries(roles).flatMap(([name, k]) => [
        [`${name}_PUBLIC_KEY`, k.publicKey],
        [`${name}_SECRET_KEY`, k.secretKey],
      ])
    )
  );

  const cli = resolveStellarCli();
  if (!cli) throw new Error('Stellar CLI not found in bin/ or on PATH.');
  const wasmFile = path.join(REPO_ROOT, WASM_PATH);
  if (!fs.existsSync(wasmFile)) throw new Error(`Run \`stellar contract build\` first: no ${WASM_PATH}`);

  // 2. Upload and deploy
  const upload = await stellar(cli.bin, ['contract', 'upload', '--wasm', wasmFile], {
    signer: admin,
    label: 'upload',
  });
  const wasmHash = lastLine(upload.stdout);
  const deployed = await stellar(
    cli.bin,
    [
      'contract', 'deploy', '--wasm-hash', wasmHash, '--',
      ...flags({ admin: admin.publicKey, operator: operator.publicKey, asset: XLM_CONTRACT }),
    ],
    { signer: admin, label: 'deploy' }
  );
  const vaultId = lastLine(deployed.stdout);
  console.log(`[deploy] vault ${vaultId} runs ${wasmHash}`);

  // 3. The recorded flow
  const transactions = [];
  const record = (name, label, { txHash, ledger }, amountXlm) => {
    if (!txHash || !ledger) throw new Error(`No transaction hash for ${name}`);
    transactions.push({
      name,
      label,
      hash: txHash,
      ledger,
      timestamp: new Date().toISOString(),
      ...(amountXlm === undefined ? {} : { amountXlm }),
    });
  };
  record('deploy', 'Deploy and set up the vault', deployed);

  const invokeArgs = (contract, fn, args) => ['--id', contract, '--', fn, ...flags(args)];
  const send = async (name, label, signer, fn, args, amountXlm, contract = vaultId) => {
    console.log(`[tx] ${label}`);
    const [id, contractId, ...call] = invokeArgs(contract, fn, args);
    const res = await stellar(
      cli.bin,
      // The margin covers a call that costs slightly more when it runs than in its simulation.
      ['contract', 'invoke', id, contractId, '--send', 'yes', '--instruction-leeway', '2000000', ...call],
      { signer, label }
    );
    console.log(`     ${EXPLORER_BASE}/tx/${res.txHash}`);
    record(name, label, res, amountXlm);
    return res;
  };
  const wAddress = (id) => encodeMuxedContractAddress(vaultId, id);
  const own = { muxed_id: MAIN_ACCOUNT, owner: customer.publicKey };
  const hold = (order, amount, secs) => ({
    ...own,
    platform: shop.publicKey,
    order_id: order,
    amount: xlm(amount),
    expires_at: now() + secs,
  });

  await send('claim', `The customer claims account #${MAIN_ACCOUNT}`, customer, 'register_sub_account', {
    owner: customer.publicKey,
    muxed_id: MAIN_ACCOUNT,
  });
  await send('deposit', `The customer deposits 100 XLM to #${MAIN_ACCOUNT}`, customer, 'deposit_muxed', {
    from: customer.publicKey,
    to: wAddress(MAIN_ACCOUNT),
    amount: xlm(100),
  }, 100);
  await send('place_hold', `The customer approves up to 30 XLM for order ${ORDER}`, customer, 'place_hold', hold(ORDER, 30, 86_400), 30);
  await send('collect_hold', `The shop collects 20 XLM for order ${ORDER}`, shop, 'collect_hold', {
    platform: shop.publicKey,
    muxed_id: MAIN_ACCOUNT,
    order_id: ORDER,
    amount: xlm(20),
    recipient: shop.publicKey,
  }, 20);

  const expiring = hold(EXPIRING_ORDER, 10, EXPIRING_HOLD_SECS);
  await send('place_expiring_hold', `The customer approves 10 XLM for order ${EXPIRING_ORDER}, for ${EXPIRING_HOLD_SECS} seconds`, customer, 'place_hold', expiring, 10);
  await send('pause', 'The admin pauses new deposits', admin, 'set_paused', { paused: true });
  const withdraw = (amount) => ({ ...own, amount: xlm(amount), recipient: customer.publicKey });
  await send('withdraw_while_paused', 'The customer withdraws 25 XLM during the pause', customer, 'withdraw', withdraw(25), 25);
  await send('resume', 'The admin allows new deposits again', admin, 'set_paused', { paused: false });

  // 55 XLM is left. While order 5002 is open only 45 is free, so this needs the hold to be over.
  const wait = expiring.expires_at + 15 - now();
  if (wait > 0) {
    console.log(`[wait] ${wait} s for the hold to expire`);
    await sleep(wait * 1_000);
  }
  await send('withdraw_after_expiry', 'The customer withdraws 50 XLM after the hold expired', customer, 'withdraw', withdraw(50), 50);

  await send('claim_second', `The customer claims account #${CLAIMED_ACCOUNT}`, customer, 'register_sub_account', {
    owner: customer.publicKey,
    muxed_id: CLAIMED_ACCOUNT,
  });
  const payment = await send('plain_transfer', `Another wallet sends 20 XLM to #${CLAIMED_ACCOUNT} with a plain transfer`, admin, 'transfer', {
    from: admin.publicKey,
    to: wAddress(CLAIMED_ACCOUNT),
    amount: xlm(20),
  }, 20, XLM_CONTRACT);
  await send('credit_transfer', `The operator credits that transfer to #${CLAIMED_ACCOUNT}`, operator, 'credit_transfer', {
    muxed_id: CLAIMED_ACCOUNT,
    sender: admin.publicKey,
    amount: xlm(20),
    tx_hash: payment.txHash,
    event_index: await findTransferEventIndex(payment, XLM_CONTRACT),
  }, 20);

  // 4. Calls the vault must refuse. They are only built, so that the verifier can try them.
  const refusals = [];
  for (const [who, signer] of [['admin', admin], ['operator', operator], ['shop', shop]]) {
    const built = await stellar(
      cli.bin,
      [
        'contract', 'invoke', '--id', vaultId, '--build-only', '--',
        'withdraw',
        ...flags({ muxed_id: MAIN_ACCOUNT, owner: signer.publicKey, amount: 1, recipient: signer.publicKey }),
      ],
      { signer: { ...signer, publicKey: null }, label: `build refused withdrawal by the ${who}` }
    );
    refusals.push({
      label: `The ${who} tries to withdraw from #${MAIN_ACCOUNT}`,
      expectedError: 3,
      transactionXdr: lastLine(built.stdout),
    });
  }

  // 5. The manifest
  const manifest = {
    network: 'testnet',
    protocolVersion,
    rpcUrl: RPC_URL,
    horizonUrl: HORIZON_URL,
    networkPassphrase: NETWORK_PASSPHRASE,
    explorerBaseUrl: EXPLORER_BASE,
    deployedAt: transactions[0].timestamp,
    asset: { name: 'Testnet XLM', contractId: XLM_CONTRACT },
    vault: {
      contractId: vaultId,
      wasmHash,
      wasmBytes: fs.statSync(wasmFile).size,
      wasmPath: WASM_PATH,
    },
    accounts: {
      admin: admin.publicKey,
      operator: operator.publicKey,
      customer: customer.publicKey,
      shop: shop.publicKey,
    },
    proofAccounts: {
      main: { id: MAIN_ACCOUNT, address: wAddress(MAIN_ACCOUNT) },
      claimed: { id: CLAIMED_ACCOUNT, address: wAddress(CLAIMED_ACCOUNT) },
    },
    transactions,
    refusals,
  };
  fs.writeFileSync(DEPLOYMENTS_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`[done] ${transactions.length} transactions recorded in config/deployments.json`);
}

main().catch((err) => {
  console.error('[FATAL]', err.message || err);
  process.exit(1);
});
