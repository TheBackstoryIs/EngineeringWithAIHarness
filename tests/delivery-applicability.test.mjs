import { assertOperationalTransition } from '../src/coordination/transitions.mjs';
import { startCoordinationService, stopCoordinationService } from '../src/coordination/service.mjs';
import { coordinationCommand } from '../src/coordination/cli.mjs';
import { centralRequest } from '../src/coordination/client.mjs';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { acquireIntentOwnership, releaseIntentOwnership, withIntentMutation } from '../src/runtime/intent-ownership.mjs';
import { previewAutonomy, approveAutonomyGrant } from '../src/autonomy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { initProject } from '../src/project.mjs';
import { createIntent, updateIntentDeliveryState } from '../src/intents.mjs';
import { requiredPhaseArtefacts } from '../src/delivery-artifacts.mjs';
import { openRuntimeDatabase } from '../src/runtime/database.mjs';
import { readRuntimeIntent } from '../src/runtime/intents.mjs';
import { deriveExecutionState } from '../src/execution-state.mjs';
import { sha256 } from '../src/delivery-documents.mjs';
import * as delivery from '../src/delivery.mjs';

const slug = 'existing-implementation';
function fixture(t, options = {}) {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'ewai-applicability-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initProject(root, { name: 'Applicability correction test' });
  const intent = createIntent(root, { slug, domain: 'platform' });
  updateIntentDeliveryState(root, intent.path, { status: 'ready' });
  delivery.beginDelivery(root, slug, { tool: 'codex', ui: true, ...options });
  const build = resolve(root, 'SPECS/6.Build', slug);
  return { root, build, intent, statePath: resolve(build, 'delivery-state.json') };
}
// Disposable native phase fixtures: these records establish lifecycle state only,
// not application implementation or accepted customer delivery evidence.
function completeFixturePhase(f, phase) {
  for (const path of requiredPhaseArtefacts(f.build, phase)) {
    const absolute = resolve(f.build, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, path.endsWith('.json') ? '{"status":"pass"}\n' : '# Disposable native lifecycle fixture\n');
  }
  const template = delivery.phaseGateTemplate(f.root, slug, phase);
  const evidence = resolve(f.build, 'evidence', phase + '.md');
  mkdirSync(dirname(evidence), { recursive: true });
  writeFileSync(evidence, '# Disposable native lifecycle fixture\n');
  delivery.recordPhaseGate(f.root, slug, phase, {
    status: 'pass',
    honestyCheck: { sourceSectionsEdited: true, staleTextRemoved: true, noAppendOnlyCorrections: true, allCodeClaimsCited: true },
    requiredGates: template.required_gates.map(g => ({ id: g.id, status: 'pass', exitStatus: 0, commandOrSkill: 'Disposable lifecycle fixture', outputPath: relative(f.root, evidence) }))
  });
  delivery.completeDeliveryPhase(f.root, slug, phase, { artefactPath: relative(f.root, evidence) });
}
function snapshot(f) {
  const files = [f.statePath, resolve(f.build, 'tracker.md'), resolve(f.build, 'context-packet.md'), f.intent.path, f.intent.path.replace(/\.md$/, '.json')];
  const db = openRuntimeDatabase(f.root);
  try {
    return { files: files.map(p => [p, readFileSync(p, 'utf8')]),
      work: db.prepare('SELECT * FROM work_items ORDER BY id').all(),
      phases: db.prepare('SELECT * FROM pipeline_phases ORDER BY id').all(),
      leases: db.prepare('SELECT * FROM execution_leases ORDER BY id').all() };
  } finally { db.close(); }
}
const preview = f => delivery.previewExistingCodeApplicability(f.root, slug);
const input = f => ({ confirmed: true, expectedStateDigest: preview(f).stateDigest, approvedBy: 'Test owner', reason: 'Existing implementation was omitted at startup.' });
const apply = (f, data = input(f)) => delivery.correctExistingCodeApplicability(f.root, slug, data);
function corrupt(f, change) {
  const state = JSON.parse(readFileSync(f.statePath)); change(state);
  writeFileSync(f.statePath, JSON.stringify(state, null, 2) + '\n');
}
function insertLease(f, intentId, expiresAt = '2099-01-01T00:00:00.000Z') {
  const db = openRuntimeDatabase(f.root);
  try {
    db.prepare(`INSERT INTO execution_leases(id,work_item_id,task_id,owner_id,tool,run_id,token,status,acquired_at,heartbeat_at,expires_at)
      VALUES(?,?,?,?,?,?,?,'active',?,?,?)`).run(randomUUID(), intentId, 'T-' + randomUUID(), 'fixture-worker', 'codex', 'fixture-run', randomUUID(), '2026-01-01', '2026-01-01', expiresAt);
  } finally { db.close(); }
}

test('previews a skipped existing-code Reconcile without mutating canonical truth', t => {
  const f = fixture(t);
  assert.equal(typeof delivery.previewExistingCodeApplicability, 'function', 'The bounded preview interface is not implemented.');
  const before = snapshot(f), result = preview(f);
  assert.equal(result.permitted, true);
  assert.equal(result.stateDigest, sha256(readFileSync(f.statePath)));
  assert.deepEqual(snapshot(f), before);
});

test('preserves the run, completed Intent and budgets, then executes real reconciliation', t => {
  const f = fixture(t); completeFixturePhase(f, 'intent');
  const before = delivery.readDeliveryState(f.root, slug);
  const gateBytes = readFileSync(resolve(f.build, 'gates/intent/gate-ledger.json'));
  const result = apply(f), after = delivery.readDeliveryState(f.root, slug);
  assert.equal(result.state.currentPhase, 'reconcile');
  assert.deepEqual(after.runs, before.runs);
  assert.deepEqual(after.validation, before.validation);
  assert.deepEqual(after.phases.find(p => p.id === 'intent'), before.phases.find(p => p.id === 'intent'));
  assert.deepEqual(readFileSync(resolve(f.build, 'gates/intent/gate-ledger.json')), gateBytes);
  assert.equal(after.phases.find(p => p.id === 'reconcile').status, 'pending');
  assert.equal(after.phases.find(p => p.id === 'reconcile').completedAt, null);
  const receipt = JSON.parse(readFileSync(resolve(f.root, result.receiptPath)));
  assert.equal(receipt.reason, 'Existing implementation was omitted at startup.');
  assert.equal(receipt.beforeStateDigest, sha256(JSON.stringify(before, null, 2) + '\n'));
  assert.deepEqual(receipt.runIds, before.runs);
  assert.equal(delivery.continueDelivery(f.root, slug).nextPhase, 'reconcile');
  assert.throws(() => delivery.startDeliveryPhase(f.root, slug, 'ui-design'), /next|reconcile/i);
  delivery.startDeliveryPhase(f.root, slug, 'reconcile'); completeFixturePhase(f, 'reconcile');
  assert.equal(delivery.continueDelivery(f.root, slug).nextPhase, 'ui-design');
  assert.equal(preview(f).permitted, false);
});

test('requires explicit confirmation, bounded owner and reason, and current digest', t => {
  const f = fixture(t), valid = input(f);
  for (const patch of [{ confirmed: false }, { confirmed: 'true' }, { approvedBy: '' }, { reason: '' }, { expectedStateDigest: '0'.repeat(64) }, { expectedStateDigest: '' }, { approvedBy: 'x'.repeat(201) }, { reason: 'x'.repeat(2001) }]) {
    const before = snapshot(f);
    assert.throws(() => apply(f, { ...valid, ...patch }));
    assert.deepEqual(snapshot(f), before);
  }
});

test('rejects replay and a state change after preview', t => {
  const f = fixture(t), valid = input(f);
  corrupt(f, s => { s.updatedAt = '2099-01-01T00:00:00.000Z'; });
  const before = snapshot(f); assert.throws(() => apply(f, valid), /digest|changed|stale/i);
  assert.deepEqual(snapshot(f), before);
  apply(f); const after = snapshot(f); assert.throws(() => apply(f, valid)); assert.deepEqual(snapshot(f), after);
});

for (const [name, change] of [
  ['already applicable', s => { s.phases.find(p => p.id === 'reconcile').status = 'pending'; }],
  ['a different skip reason', s => { s.phases.find(p => p.id === 'reconcile').statusReason = 'Owner waived it'; }],
  ['started reconciliation', s => { s.phases.find(p => p.id === 'reconcile').startedAt = s.startedAt; }],
  ['later UI work', s => { s.adjuncts.find(p => p.id === 'ui-design').status = 'running'; }],
  ['later conditional evidence', s => { s.phases.find(p => p.id === 'validate-external-plan').iterations = 1; }],
  ['Build approval', s => { s.approvals.build = { approvedBy: 'someone' }; }],
  ['shelf mode', s => { s.mode = 'shelf'; }],
  ['duplicate phase', s => { s.phases.push(s.phases[0]); }],
  ['changed required-stage contract', s => { s.phases.find(p => p.id === 'build').required = 'conditional'; }],
  ['prior correction record', s => { s.applicabilityCorrections = [{ path: 'unexpected.json' }]; }],
  ['missing phase', s => { s.phases.pop(); }],
  ['reordered phase', s => { [s.phases[0], s.phases[1]] = [s.phases[1], s.phases[0]]; }],
  ['unexpected phase status', s => { s.phases.find(p => p.id === 'plan').status = 'mystery'; }],
  ['approved manual QA', s => { s.humanGates[0].approvedBy = 'someone'; }]
]) test('refuses ' + name + ' without changing canonical truth', t => {
  const f = fixture(t); corrupt(f, change); const before = snapshot(f);
  assert.equal(preview(f).permitted, false); assert.throws(() => apply(f)); assert.deepEqual(snapshot(f), before);
});

test('blocks copy and SQLite projection disagreement rather than choosing a winner', t => {
  const f = fixture(t), db = openRuntimeDatabase(f.root);
  db.prepare("UPDATE work_items SET current_phase='build' WHERE intent_id=?").run('platform/' + slug); db.close();
  const before = snapshot(f); assert.equal(preview(f).permitted, false); assert.throws(() => apply(f)); assert.deepEqual(snapshot(f), before);
});

test('blocks stale completed Intent evidence', t => {
  const f = fixture(t); completeFixturePhase(f, 'intent');
  writeFileSync(resolve(f.build, 'evidence/intent.md'), 'Adversarial changed evidence');
  const before = snapshot(f); assert.equal(preview(f).permitted, false); assert.throws(() => apply(f)); assert.deepEqual(snapshot(f), before);
});

test('target task leases block; expired and other-intent leases remain unchanged', t => {
  const f = fixture(t);
  insertLease(f, 'platform/' + slug, '2000-01-01T00:00:00.000Z');
  const other = createIntent(f.root, { domain: 'platform', slug: 'another-intent' });
  delivery.beginDelivery(f.root, 'another-intent', { tool: 'codex' });
  insertLease(f, 'platform/another-intent');
  let before = snapshot(f); assert.equal(preview(f).permitted, true); assert.deepEqual(snapshot(f), before);
  insertLease(f, 'platform/' + slug); before = snapshot(f);
  assert.equal(preview(f).permitted, false); assert.throws(() => apply(f)); assert.deepEqual(snapshot(f), before);
  assert(existsSync(other.path));
});

test('canonical action exposes the same conservative correction boundary', t => {
  const f = fixture(t);
  const action = () => deriveExecutionState(f.root, readRuntimeIntent(f.root, slug)).actions.correctExistingCode;
  assert.equal(action().permitted, preview(f).permitted);
  corrupt(f, s => { s.adjuncts.find(p => p.id === 'ui-design').startedAt = s.startedAt; });
  assert.equal(action().permitted, false); assert.equal(preview(f).permitted, false);
});

test('CLI previews by default and applies only with explicit confirmation and digest', t => {
  const f = fixture(t), before = snapshot(f);
  const run = args => spawnSync(process.execPath, [resolve(import.meta.dirname, '../bin/ewai'), 'delivery', 'correct-existing-code', slug, '--project', f.root, '--json', ...args], { encoding: 'utf8' });
  const initial = run([]); assert.equal(initial.status, 0, initial.stderr);
  const body = JSON.parse(initial.stdout); assert.equal(body.permitted, true); assert.deepEqual(snapshot(f), before);
  const invalid = run(['--yes']); assert.notEqual(invalid.status, 0); assert.deepEqual(snapshot(f), before);
  const applied = run(['--yes', '--expected-state-digest', body.stateDigest, '--approved-by', 'Test owner', '--reason', 'Correct the omitted implementation scope.']);
  assert.equal(applied.status, 0, applied.stderr); assert.equal(JSON.parse(applied.stdout).state.phases.find(p => p.id === 'reconcile').status, 'pending');
});

test('MCP exposes preview and the same guarded confirmed operation', async t => {
  const f = fixture(t), before = snapshot(f);
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve(import.meta.dirname, '../bin/ewai'), 'mcp', '--project', f.root], cwd: f.root, stderr: 'pipe' });
  const client = new Client({ name: 'applicability-test', version: '1.0.0' });
  t.after(async () => { await client.close(); });
  await client.connect(transport);
  const tools = await client.listTools(); assert(tools.tools.some(tool => tool.name === 'ewai_delivery_correct_existing_code'));
  const first = await client.callTool({ name: 'ewai_delivery_correct_existing_code', arguments: { slug } });
  assert(!first.isError); const body = JSON.parse(first.content.find(c => c.type === 'text').text);
  assert.equal(body.permitted, true); assert.deepEqual(snapshot(f), before);
  const invalid = await client.callTool({ name: 'ewai_delivery_correct_existing_code', arguments: { slug, confirmed: true } });
  assert.equal(invalid.isError, true); assert.deepEqual(snapshot(f), before);
  const applied = await client.callTool({ name: 'ewai_delivery_correct_existing_code', arguments: { slug, confirmed: true, expectedStateDigest: body.stateDigest, approvedBy: 'Test owner', reason: 'Correct the omitted implementation scope.' } });
  assert(!applied.isError); assert.equal(delivery.readDeliveryState(f.root, slug).phases.find(p => p.id === 'reconcile').status, 'pending');
});


test('a live competing owner prevents correction, and release permits it', t => {
  const f = fixture(t), valid = input(f);
  const owner = acquireIntentOwnership(f.root, 'platform/' + slug, { ownerId: 'competing-fixture-owner' });
  const before = snapshot(f);
  assert.throws(() => apply(f, valid), error => error.code === 'intent-ownership-conflict');
  assert.deepEqual(snapshot(f), before);
  releaseIntentOwnership(f.root, owner);
  assert.equal(apply(f, valid).state.phases.find(p => p.id === 'reconcile').status, 'pending');
});

test('a controlled persistence write failure restores copies and projections and removes its receipt', t => {
  const f = fixture(t), valid = input(f), before = snapshot(f);
  const original = fs.renameSync;
  let faultInjected = false;
  fs.renameSync = (from, to) => {
    if (!faultInjected && to === resolve(f.build, 'tracker.md')) {
      faultInjected = true;
      throw new Error('Explicit one-shot filesystem persistence fault');
    }
    return original(from, to);
  };
  syncBuiltinESMExports();
  try { assert.throws(() => apply(f, valid), /one-shot filesystem persistence fault/); }
  finally { fs.renameSync = original; syncBuiltinESMExports(); }
  assert.equal(faultInjected, true);
  const after = snapshot(f);
  assert.deepEqual(after.files, before.files);
  assert.deepEqual(after.phases, before.phases);
  assert.deepEqual(after.leases, before.leases);
  const values = rows => rows.map(({ updated_at, ...truth }) => truth);
  assert.deepEqual(values(after.work), values(before.work));
  assert(Date.parse(after.work[0].updated_at) >= Date.parse(before.work[0].updated_at), 'Native restoration may timestamp its bookkeeping without changing projected truth.');
  assert.deepEqual(readdirSync(resolve(f.build, 'gates/applicability')), []);
});

test('an existing autonomous grant cannot inherit human correction authority', t => {
  const f = fixture(t), valid = input(f);
  const proposed = previewAutonomy(f.root, { record: true, proposal: {
    intentIds: ['platform/' + slug], actions: ['begin-harness', 'prepare-phase'], providers: ['codex'],
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    limits: { maxConcurrentIntents: 1, maxRuntimeMs: 60000, maxOperationMs: 30000, maxAttempts: 2 }
  } });
  const grant = approveAutonomyGrant(f.root, { expectedDigest: proposed.digest, approvedBy: 'Fixture owner', confirmed: true });
  const before = snapshot(f);
  assert.throws(() => withIntentMutation(f.root, 'platform/' + slug, {
    id: randomUUID(), action: 'prepare-phase', phase: 'intent', grantDigest: grant.digest
  }, () => apply(f, valid)), error => error.code === 'autonomy-human-decision-required');
  assert.deepEqual(snapshot(f), before);
});


test('shared coordination keeps preview read-only and enforces owner roles for correction', async t => {
  const f = fixture(t), data = resolve(f.root, 'coordination-fixture');
  const ownerEnv = 'EWAI_APPLICABILITY_OWNER_' + process.pid;
  const developerEnv = 'EWAI_APPLICABILITY_DEV_' + process.pid;
  process.env[ownerEnv] = 'o'.repeat(48); process.env[developerEnv] = 'd'.repeat(48);
  const credentials = resolve(f.root, 'actors-fixture.json');
  writeFileSync(credentials, JSON.stringify([
    { actorId: 'owner', role: 'owner', projects: ['applicability'], tokenEnv: ownerEnv },
    { actorId: 'developer', role: 'developer', projects: ['applicability'], tokenEnv: developerEnv }
  ]));
  const server = await startCoordinationService({ dataRoot: data, credentialsFile: credentials, port: 0 });
  t.after(async () => { await stopCoordinationService(data); delete process.env[ownerEnv]; delete process.env[developerEnv]; });
  const common = ['--url', server.url, '--project-id', 'applicability', '--token-env', ownerEnv, '--yes'];
  await coordinationCommand(f.root, ['create-project', ...common]);
  await coordinationCommand(f.root, ['connect', ...common, '--machine-id', 'owner-machine']);
  await coordinationCommand(f.root, ['seed', slug, '--yes']);
  const revision = () => centralRequest(f.root, 'read-intent', { intentId: 'platform/' + slug }).revision;
  const before = revision(); assert.equal(preview(f).permitted, true); assert.equal(revision(), before);
  const developerRoot = resolve(f.root, 'developer-checkout');
  mkdirSync(developerRoot); initProject(developerRoot, { name: 'Developer checkout' });
  cpSync(resolve(f.root, 'SPECS/2.Purpose/intents/platform'), resolve(developerRoot, 'SPECS/2.Purpose/intents/platform'), { recursive: true });
  await coordinationCommand(developerRoot, ['connect', ...common.map(v => v === ownerEnv ? developerEnv : v), '--machine-id', 'developer-machine']);
  const developerFixture = { ...f, root: developerRoot };
  assert.throws(() => apply(developerFixture), error => error.code === 'approval-role-required');
  assert.equal(revision(), before);
  assert.equal(apply(f).state.phases.find(p => p.id === 'reconcile').status, 'pending');
  assert.equal(revision(), before + 1);
});


test('central transition rejects extra budget, approval and phase changes even from an owner', t => {
  const f = fixture(t), beforeState = delivery.readDeliveryState(f.root, slug);
  const afterState = apply(f).state;
  const record = state => ({ slug, delivery: state, work: null, projections: [], evidence: [] });
  const owner = { role: 'owner', actorId: 'test-owner' };
  assert.doesNotThrow(() => assertOperationalTransition(owner, record(beforeState), record(afterState), 'correct-existing-code'));
  for (const mutate of [
    state => { state.validation.checkpoints[Object.keys(state.validation.checkpoints)[0]].max_cycles += 1; },
    state => { state.approvals.build = { approvedBy: 'Forged approval' }; },
    state => { state.phases.find(p => p.id === 'plan').status = 'completed'; },
    state => { state.runs = ['replacement-run']; },
    state => { state.applicabilityCorrections[0].path = '../outside.json'; },
    state => { state.applicabilityCorrections = []; }
  ]) {
    const changed = structuredClone(afterState); mutate(changed);
    assert.throws(() => assertOperationalTransition(owner, record(beforeState), record(changed), 'correct-existing-code'));
  }
  assert.throws(() => assertOperationalTransition({ role: 'developer' }, record(beforeState), record(afterState), 'correct-existing-code'), error => error.code === 'approval-role-required');
});


test('canonical correction action refuses the same projection, orphan-ledger and active-lease counterexamples as preview', t => {
  const f = fixture(t), intent = readRuntimeIntent(f.root, slug);
  const action = () => deriveExecutionState(f.root, intent).actions.correctExistingCode;
  assert.equal(action().permitted, true);
  let db = openRuntimeDatabase(f.root);
  db.prepare("UPDATE work_items SET current_phase='build' WHERE intent_id=?").run('platform/' + slug); db.close();
  assert.equal(preview(f).permitted, false); assert.equal(action().permitted, false);
  db = openRuntimeDatabase(f.root);
  db.prepare("UPDATE work_items SET current_phase='intent' WHERE intent_id=?").run('platform/' + slug); db.close();
  const orphan = resolve(f.build, 'gates/reconcile/gate-ledger.json');
  mkdirSync(dirname(orphan), { recursive: true }); writeFileSync(orphan, '{"status":"pass"}');
  assert.equal(preview(f).permitted, false); assert.equal(action().permitted, false);
  rmSync(orphan);
  insertLease(f, 'platform/' + slug);
  assert.equal(preview(f).permitted, false); assert.equal(action().permitted, false);
});
