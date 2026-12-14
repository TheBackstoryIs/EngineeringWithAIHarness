import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, renameSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { initProject, loadProjectConfig } from '../src/project.mjs';
import { createIntent } from '../src/intents.mjs';
import { beginDelivery } from '../src/delivery.mjs';
import { ensureDashboard, stopDashboard } from '../src/runtime/dashboard.mjs';
import { fastContext } from '../src/performance.mjs';
import { reconcileDashboardEvents, reconcileCanonicalLifecycleEvents } from '../src/runtime/lifecycle-hooks.mjs';
import { drawSnow } from '../public/institute/animate.js';

function fixture(t, cleanup = async () => {}) {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'ewai-perf-')));
  t.after(async () => {
    await cleanup(root);
    rmSync(root, { recursive: true, force: true });
  });
  initProject(root, { name: 'Speed check' });
  createIntent(root, { slug: 'sample', title: 'Current card', domain: 'platform' });
  return root;
}

async function board(t, reducedMotion = 'no-preference', checkPreview = false) {
  let browser;
  const root = fixture(t, async root => { await browser?.close(); await stopDashboard(root); });
  const server = await ensureDashboard(root, { home: root, premiumCheck: Promise.resolve({ access: 'unavailable', installed: false, verified: false }) });
  browser = await chromium.launch();
  const page = await browser.newPage({ reducedMotion });
  const calls = [];
  page.on('request', r => calls.push(new URL(r.url()).pathname));
  const hold = Promise.withResolvers();
  if (checkPreview) await page.route('**/api/board', async route => {
    await hold.promise;
    await route.continue();
  });
  await page.goto(server.url);
  if (checkPreview) {
    try {
      await page.locator('#kanban').getByText('Current card', {exact:true}).waitFor();
      assert.match(await page.locator('#runtimeStatus').innerText(), /checking live/i);
      assert.equal(await page.locator('#kanban button, #kanban [data-open-item]').count(), 0);
    } finally { hold.resolve(); }
  }
  await page.locator('#kanban button').getByText('Current card', { exact: true }).first().waitFor();
  return { page, root, calls, url: server.url };
}

test('board shows work before optional data', async t => {
  const { page, root, calls, url } = await board(t, 'no-preference', true);
  const status = JSON.parse(execFileSync(process.execPath, [resolve('bin/ewai'), 'server', 'status', '--project', root, '--json']));
  assert.deepEqual(status.state.intents, { count: 1, byStatus: { draft: 1 } });
  assert.equal(calls.filter(x => x === '/api/board').length, 1);
  assert.deepEqual(calls.filter(x => /^\/api\/(knowledge|coding-providers|jev|openai|autonomy|work-items|active|groups|project)/.test(x)), []);
  const get = async path => (await fetch(url + '/api/' + path)).json();
  const probe = await fetch(url + '/api/health', { headers: { 'x-ewai-probe': '1' } }).then(r => r.json());
  assert.equal(probe.schema, 'ewai.dashboard-health/v1');
  assert.equal(Object.hasOwn(probe, 'intents'), false);
  assert.deepEqual((await get('health')).intents, status.state.intents);
  const snapshot = await get('board');
  assert.deepEqual(snapshot.items, (await get('work-items')).items);
  assert.deepEqual(snapshot.groups, (await get('groups')).groups);
  assert.deepEqual(snapshot.sessions, (await get('active')).sessions);
  assert.deepEqual(snapshot.project, await get('project'));
  const settings = page.waitForResponse(r => r.url().endsWith('/api/coding-providers'));
  await page.click('#configurationNav');
  assert.ok((await settings).ok());
});

test('board refresh is bounded and current', {timeout: 45000}, async t => {
  const { page, root } = await board(t);
  const hold = Promise.withResolvers();
  const started = Promise.withResolvers();
  let requests = 0;
  await page.route('**/api/board', async route => {
    requests++;
    started.resolve();
    await hold.promise;
    await route.continue();
  });
  try {
    await started.promise;
    createIntent(root, { slug: 'later', title: 'Added during refresh', domain: 'platform' });
    await page.waitForTimeout(5300);
    assert.equal(requests, 1);
  } finally { hold.resolve(); }
  await page.locator('#kanban button').getByText('Added during refresh', { exact: true }).first().waitFor();
});

test('fast mode retains checks and omits repeated content', t => {
  const root = fixture(t);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [resolve('bin/ewai'), ...args, '--project', root, '--json'], {stdio:['ignore','pipe','pipe']}));
  const prepare = (...args) => run('context', 'prepare', 'intent', '--slug', 'sample', ...args);
  const full = prepare();
  const first = prepare('--fast');
  assert.equal(first.mode, 'full');
  assert.equal(first.modelContext, full.modelContext);
  const repeat = prepare('--fast', '--previous', first.digest);
  assert.equal(repeat.mode, 'delta');
  assert.equal(repeat.modelContext, '');
  assert.deepEqual(repeat.fidelity, full.fidelity);
  assert.deepEqual(repeat.authority, full.authority);
  assert.ok(JSON.stringify(repeat).length < JSON.stringify(full).length);
  appendFileSync(resolve(root, 'SPECS/2.Purpose/intents/platform/sample.md'), '\nNew criterion\n');
  const changed = prepare('--fast', '--previous', repeat.digest);
  assert.match(changed.modelContext, /New criterion/);
  const blocked = prepare('--fast', '--budget', '1');
  assert.equal(blocked.status, 'non-ready');
  assert.equal(blocked.modelContext, null);
  assert.equal(prepare('--fast','--previous',blocked.digest).mode, 'full');
  assert.throws(() => prepare('--fast', '--previous', '0'.repeat(64)));
  assert.equal(fastContext({...full, fidelity:{status:'fail'}}).modelContext, null);
  beginDelivery(root, 'sample', {tool:'codex'});
  const status = run('delivery','status','sample');
  const fast = run('delivery','status','sample','--fast');
  for (const key of ['currentPhase','status','blockedReason','humanGates','approvals']) assert.deepEqual(fast[key], status[key]);
  assert.ok(JSON.stringify(fast).length < JSON.stringify(status).length);
});

test('snow follows scene motion', async t => {
  const positions = seconds => {
    const points = [];
    drawSnow({ save(){}, restore(){}, fillRect(...args){points.push(args);} }, seconds);
    return points;
  };
  assert.deepEqual(positions(1),positions(1));
  assert.notDeepEqual(positions(1),positions(2));
  assert.ok(positions(1).every(([x,y]) => x >= 0 && x < 800 && y >= 0 && y < 44));
  const {page} = await board(t, 'reduce');
  await page.locator('#instituteOpen').click();
  const button = page.locator('#instPause');
  assert.match(await button.innerText(), /Resume/i);
  await button.press('Enter');
  assert.match(await button.innerText(), /Pause/i);
  await button.press('Enter');
  assert.match(await button.innerText(), /Resume/i);
});

test('a moved source refreshes the citation even if its contents are identical', t => {
  const root = fixture(t);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [
    resolve('bin/ewai'), 'context', 'prepare', 'intent', '--slug', 'sample',
    '--project', root, '--fast', '--json', ...args,
  ]));
  const first = run();
  const intents = resolve(root, 'SPECS/2.Purpose/intents');
  mkdirSync(resolve(intents, 'strategy'), { recursive: true });
  renameSync(resolve(intents, 'platform/sample.md'), resolve(intents, 'strategy/sample.md'));
  const moved = run('--previous', first.digest);
  assert.match(moved.modelContext, /strategy\/sample.md/);
  assert.deepEqual(moved.delta.changedSegments, ['intent-source']);
});

test('dashboard yields during reconciliation and keeps the immutable event ledger idempotent', async t => {
  const root = fixture(t);
  let served = false;
  setImmediate(() => { served = true; });
  const first = await reconcileDashboardEvents(root);
  assert.equal(served, true);
  assert.equal(first.observed, 1);
  assert.equal(first.failed, 0);
  const repeat = await reconcileDashboardEvents(root);
  assert.equal(repeat.created, 0);
  assert.deepEqual(repeat, reconcileCanonicalLifecycleEvents(root));
});

test('repeated config loads isolate callers and notice same-length changes and invalid YAML', t => {
  const root = fixture(t);
  const { config, paths } = loadProjectConfig(root);
  const source = readFileSync(paths.configPath, 'utf8');
  const name = config.project.name;
  assert.equal(name, 'Speed check');
  config.project.name = 'unsaved';
  assert.equal(loadProjectConfig(root).config.project.name, name);
  writeFileSync(paths.configPath, source.replace(name, 'Speed trial'));
  assert.equal(loadProjectConfig(root).config.project.name, 'Speed trial');
  writeFileSync(paths.configPath, 'broken: [');
  assert.throws(() => loadProjectConfig(root));
});
