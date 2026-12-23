import assert from 'node:assert/strict';
import * as sdk from '@stellar/stellar-sdk';
import {
  encodeMuxedContractAddress,
  decodeMuxedBreakdown,
  base32Encode,
  crc16XModem,
  VERSION_BYTE_MUXED_CONTRACT,
} from '../src/lib/muxedAddress.js';
import { encodeCctpHookData } from '../src/services/cctpService.js';

const PORT = 4001;
const BASE = `http://localhost:${PORT}`;

function verifyCap0084Codec(): void {
  console.log('\n[1/3] Verifying CAP-0084 StrKey Codec against @stellar/stellar-sdk@17.5.0...');
  const contractId = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
  const testIds = ['0', '1001', '4020', '18446744073709551615']; // includes 0 and u64::MAX

  for (const id of testIds) {
    const nativeW = sdk.encodeMuxedContractAddress(contractId, id);
    const ourW = encodeMuxedContractAddress(contractId, id);

    // Independently construct raw 43-byte CAP-0084 payload via our fallback primitives
    const raw = new Uint8Array(43);
    raw[0] = VERSION_BYTE_MUXED_CONTRACT;
    raw.set(sdk.StrKey.decodeContract(contractId), 1);
    new DataView(raw.buffer).setBigUint64(33, BigInt(id), false);
    const crc = crc16XModem(raw.subarray(0, 41));
    raw[41] = crc & 0xff;
    raw[42] = (crc >> 8) & 0xff;
    const fallbackW = base32Encode(raw);

    assert.equal(ourW, nativeW, `ourW must match native SDK for id=${id}`);
    assert.equal(fallbackW, nativeW, `fallbackW must match native SDK byte-for-byte for id=${id}`);
    assert.equal(sdk.StrKey.isValidMuxedContract(fallbackW), true);
    assert.equal(sdk.extractBaseAddress(fallbackW), contractId);
    assert.equal(sdk.Address.fromString(fallbackW).toString(), fallbackW);

    const breakdown = decodeMuxedBreakdown(fallbackW);
    assert.equal(breakdown.valid, true);
    assert.equal(breakdown.contractId, contractId);
    assert.equal(breakdown.muxedId, id);
    assert.equal(breakdown.versionByteHex, '0xB0');
    assert.equal(breakdown.checksumValid, true);
    assert.equal(breakdown.nativeSdkSupported, true);
  }

  // Verify corrupted checksum is rejected
  const validW = encodeMuxedContractAddress(contractId, '1001');
  const corruptedW = `${validW.slice(0, -1)}${validW.endsWith('A') ? 'B' : 'A'}`;
  const badBreakdown = decodeMuxedBreakdown(corruptedW);
  assert.equal(badBreakdown.valid, false, 'Corrupted W... checksum must fail validation');

  console.log('  OK: Native SDK 17.5.0, fallback codec, u64::MAX, and checksum rejection all verified!');
}

/** Checks hookData field by field against the layout Circle documents for its Stellar forwarder. */
function verifyHookData(): void {
  console.log('\n[2/3] Verifying the CctpForwarder hookData layout...');
  const vault = 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
  const hook = Buffer.from(
    encodeCctpHookData(encodeMuxedContractAddress(vault, '1001')).slice(2),
    'hex'
  );
  assert.ok(hook.subarray(0, 24).every((b) => b === 0), 'bytes 0-23 are reserved and zero');
  assert.equal(hook.readUInt32BE(24), 0, 'version is 0');
  const length = hook.readUInt32BE(28);
  assert.equal(length, 56);
  assert.equal(hook.subarray(32, 32 + length).toString('ascii'), vault, 'recipient is the C... vault');
  assert.equal(hook.readBigUInt64BE(32 + length), 1001n, 'the account ID follows as extra data');
  assert.equal(hook.length, 32 + length + 8);
  console.log('  OK: recipient is a C... contract, the account ID is extra data');
}

async function waitForServer(timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/overview`);
      if (res.ok) return;
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become ready on ${BASE} within ${timeoutMs}ms`);
}

async function verifyEndpoints(): Promise<void> {
  console.log('\n[3/3] Running live HTTP + SSE smoke tests against http://localhost:4001...');

  // 1. GET /api/health
  const health = (await (await fetch(`${BASE}/api/health`)).json()) as Record<string, any>;
  assert.equal(health.ok, true);
  assert.equal(health.mode, 'simulation');
  assert.equal(health.cap0084.nativeSdkSupported, true);
  assert.equal(health.cctp.destinationDomain, 27);
  console.log(
    `  GET  /api/health -> mode=${health.mode}, connected=${health.stellar.connected}, latestLedger=${health.stellar.latestLedger}, protocolVersion=${health.stellar.protocolVersion}`
  );

  // 2. GET /api/overview
  const overview = (await (await fetch(`${BASE}/api/overview`)).json()) as Record<string, any>;
  assert.equal(overview.simulated, true);
  assert.equal(overview.activeAccounts, 8);
  assert.equal(overview.sleeves.length, 4);
  console.log(
    `  GET  /api/overview -> TVL=$${overview.omnibusTvl.toLocaleString()}, accounts=${overview.activeAccounts}, sampleAPY=${overview.weightedApy}%`
  );

  // 3. POST /api/accounts/spawn (batch of 10)
  const spawnRes = (await (
    await fetch(`${BASE}/api/accounts/spawn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        count: 10,
        prefix: 'SmokeTest Vault',
        category: 'Treasury',
        sleeve: 'USDC',
      }),
    })
  ).json()) as Record<string, any>;
  assert.equal(spawnRes.count, 10);
  assert.equal(spawnRes.ledgerWrites, 0);
  assert.equal(sdk.StrKey.isValidMuxedContract(spawnRes.spawned[0].wAddress), true);
  console.log(
    `  POST /api/accounts/spawn (x10) -> ${spawnRes.durationMs}ms, sample=${spawnRes.spawned[0].wAddress.slice(0, 16)}...`
  );

  // 4. GET /api/inspect/:wAddress
  const sampleW = spawnRes.spawned[0].wAddress;
  const inspectRes = (await (
    await fetch(`${BASE}/api/inspect/${encodeURIComponent(sampleW)}`)
  ).json()) as Record<string, any>;
  assert.equal(inspectRes.valid, true);
  assert.equal(inspectRes.versionByteHex, '0xB0');
  assert.equal(inspectRes.muxedId, spawnRes.spawned[0].muxedId);
  console.log(
    `  GET  /api/inspect/:wAddress -> valid=${inspectRes.valid}, version=${inspectRes.versionByteHex}, muxedId=${inspectRes.muxedId}, checksum=0x${inspectRes.checksumHex}`
  );

  // 5. POST /api/accounts/1001/deposit + POST /api/sweep + POST /api/harvest
  const depRes = (await (
    await fetch(`${BASE}/api/accounts/1001/deposit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: 25000, rail: 'native_w' }),
    })
  ).json()) as Record<string, any>;
  assert.ok(depRes.sharesMinted > 0);
  console.log(`  POST /api/accounts/1001/deposit -> +$25,000, sharesMinted=${depRes.sharesMinted}`);

  const sweepOk = await fetch(`${BASE}/api/sweep`, { method: 'POST' });
  assert.equal(sweepOk.status, 200);
  const sweepData = (await sweepOk.json()) as Record<string, any>;
  assert.ok(sweepData.sweptAmount > 0);
  console.log(`  POST /api/sweep (healthy) -> swept $${sweepData.sweptAmount.toLocaleString()}`);

  const harvestData = (await (await fetch(`${BASE}/api/harvest`, { method: 'POST' })).json()) as Record<string, any>;
  assert.ok(harvestData.harvestedYield > 0);
  console.log(`  POST /api/harvest -> +$${harvestData.harvestedYield} across ${harvestData.accountsCredited} accounts`);

  // 6. POST /api/oracle/simulate-attack -> verify sweep is BLOCKED (423) while withdraw STAYS OPEN (200)!
  const attackRes = (await (
    await fetch(`${BASE}/api/oracle/simulate-attack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'yieldblox_vwap' }),
    })
  ).json()) as Record<string, any>;
  assert.equal(attackRes.circuitBreakerTripped, true);
  assert.equal(attackRes.sweepsBlocked, true);
  assert.equal(attackRes.withdrawalsOpen, true);
  assert.equal(attackRes.divergenceBps, 1554, 'same result as the contract for $1.184 and $1.000');
  assert.equal(attackRes.depegBps, 1840);
  console.log(`  POST /api/oracle/simulate-attack (yieldblox_vwap) -> tripped=${attackRes.circuitBreakerTripped}, divergence=${attackRes.divergenceBps}bps`);

  const sweepBlocked = await fetch(`${BASE}/api/sweep`, { method: 'POST' });
  assert.equal(sweepBlocked.status, 423, 'Sweep MUST be blocked with HTTP 423 when oracle breaker tripped');
  console.log(`  POST /api/sweep (tripped) -> HTTP ${sweepBlocked.status} BLOCKED as expected!`);

  const withdrawDuringTrip = await fetch(`${BASE}/api/accounts/1001/withdraw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: 5000,
      destination: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
    }),
  });
  assert.equal(withdrawDuringTrip.status, 200, 'Withdraw MUST remain open during oracle trip');
  const wdData = (await withdrawDuringTrip.json()) as Record<string, any>;
  assert.equal(wdData.circuitBreakerActive, true);
  console.log(`  POST /api/accounts/1001/withdraw (tripped) -> HTTP 200 while tripped`);

  // 7. POST /api/oracle/reset
  const resetRes = (await (await fetch(`${BASE}/api/oracle/reset`, { method: 'POST' })).json()) as Record<string, any>;
  assert.equal(resetRes.healthy, true);
  assert.equal(resetRes.circuitBreakerTripped, false);
  console.log(`  POST /api/oracle/reset -> healthy=${resetRes.healthy}`);

  // 8. POST /api/cctp/initiate
  const cctpRes = (await (
    await fetch(`${BASE}/api/cctp/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceChain: 'base_sepolia', muxedId: '1002', amount: 15000 }),
    })
  ).json()) as Record<string, any>;
  assert.equal(cctpRes.transfer.destinationDomain, 27);
  assert.equal(cctpRes.transfer.sourceDomain, 6);
  assert.ok(cctpRes.forwarderPayload.hookData.startsWith('0x'));
  assert.equal(cctpRes.transfer.simulated, true);
  assert.equal(cctpRes.transfer.sourceTxHash, null, 'a simulated transfer has no hash');
  console.log(
    `  POST /api/cctp/initiate -> domain ${cctpRes.transfer.sourceDomain}->${cctpRes.transfer.destinationDomain}, hookData=${cctpRes.forwarderPayload.hookData.slice(0, 22)}...`
  );

  const { events } = (await (await fetch(`${BASE}/api/events`)).json()) as {
    events: Array<{ simulated: boolean; txHash?: string }>;
  };
  assert.ok(events.length > 0);
  assert.ok(
    events.every((e) => !e.simulated || e.txHash === undefined),
    'simulated events never carry a transaction hash'
  );
  console.log(`  GET  /api/events -> ${events.length} events, no hash on simulated ones`);

  // 9. GET /api/stream (SSE)
  const sseController = new AbortController();
  const sseRes = await fetch(`${BASE}/api/stream`, { signal: sseController.signal });
  assert.equal(sseRes.status, 200);
  assert.ok(sseRes.headers.get('content-type')?.includes('text/event-stream'));
  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();
  let chunkText = '';
  while (!chunkText.includes('event: tick')) {
    const { value, done } = await reader.read();
    if (done) break;
    chunkText += decoder.decode(value, { stream: true });
    if (chunkText.length > 32_768) break;
  }
  sseController.abort();
  assert.ok(chunkText.includes('event: hello'), 'SSE stream must emit initial hello event');
  assert.ok(chunkText.includes('event: tick'), 'SSE stream must emit live 1s tick event');
  console.log('  GET  /api/stream (SSE) -> received event: hello + live event: tick!');
}

async function main() {
  verifyCap0084Codec();
  verifyHookData();

  const { shutdown } = await import('../src/index.js');

  try {
    await waitForServer(10_000);
    await verifyEndpoints();
    console.log('\nALL SMOKE TESTS PASSED SUCCESSFULLY!');
  } catch (err) {
    console.error('\nSMOKE TEST FAILED:', err);
    process.exitCode = 1;
  } finally {
    await shutdown(false);
    process.exit(process.exitCode ?? 0);
  }
}

void main();
