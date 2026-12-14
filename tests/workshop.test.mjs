import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { initProject } from '../src/project.mjs';
import { createIntent } from '../src/intents.mjs';
import { beginDelivery } from '../src/delivery.mjs';
import { workshop } from '../src/workshop.mjs';
import { createBoardReader } from '../src/runtime/board-reader.mjs';

const cli = resolve('bin/ewai');
function project(t) {
  const root = mkdtempSync(resolve(tmpdir(), 'ewai-workshop-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  initProject(root, {name:'Workshop'});
  return root;
}
const attempt = {action:'try',given:'Jo signed revision two',when:'The policy changes',then:'Ask for a signature',
  sample:{required:true},rule:{field:'required',equals:true,yes:'pending',no:'done'},expected:'pending'};

test('workshop replay and promotion', t => {
  const root = project(t);
  const run = input => workshop(root,'travel',input);
  const start = run({action:'start',question:'What happens after a revision?'});
  const change = (revision, extra) => run({...extra,revision});
  const bad = change(start.revision,{...attempt,expected:'done'});
  assert.equal(bad.result,'failed');
  assert.throws(()=>change(bad.revision,{action:'keep',reason:'ignore'}),/failed/);
  assert.throws(()=>change(start.revision,attempt),/stale/);
  const parked = change(bad.revision,{action:'park',reason:'Do not erase history'});
  const trial = change(parked.revision,attempt);
  assert.equal(run({action:'replay'}).result,'passed');
  assert.equal(run({action:'replay',id:1}).result,'failed');
  const kept = change(trial.revision,{action:'keep',reason:'Request a current signature'});
  const noted = change(kept.revision,{action:'question',text:'What about typos?',owner:'Sam'});
  const wrap = change(noted.revision,{action:'wrap'});
  assert.match(readFileSync(resolve(root,wrap.path),'utf8'),/Do not erase history/);
  assert.throws(()=>change(wrap.revision,{action:'promote',slug:'sign',domain:'platform'}),/confirmation/);
  const promote = {action:'promote',slug:'sign',domain:'platform',confirm:true};
  const note=resolve(root,wrap.path);
  const original=readFileSync(note);
  appendFileSync(note,'Changed after review');
  assert.throws(()=>change(wrap.revision,promote),/review-workshop/);
  writeFileSync(note,original);
  change(wrap.revision,promote);
  const md = readFileSync(resolve(root,'SPECS/2.Purpose/intents/platform/sign.md'),'utf8');
  assert.match(md,/status: draft/);
  assert.match(md,/Ask for a signature/);
  assert.match(md,/What about typos/);
  assert.doesNotMatch(md,/Do not erase history|expected|field:/);
  assert.equal(existsSync(resolve(root,'SPECS/6.Build/sign/delivery-state.json')),false);
  assert.throws(()=>change(wrap.revision,promote));
  assert.throws(()=>workshop(root,'../travel',{action:'show'}));
});

test('warm compact reads', async t => {
  const root=project(t);
  createIntent(root,{slug:'demo',domain:'platform',title:'Demo'});
  beginDelivery(root,'demo',{tool:'codex'});
  const dir=resolve(root,'SPECS/4.Constraints/standards');
  mkdirSync(dir,{recursive:true});
  const path=resolve(dir,'payments.md');
  writeFileSync(path,'Check the payment amount.');
  writeFileSync(resolve(dir,'unrelated.md'),'Unrelated text.');
  const query={profile:'intent',slug:'demo',focus:'payments',fast:true};
  const client=new Client({name:'trial',version:'1.0.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[cli,'mcp','--project',root],stderr:'pipe'}));
  t.after(()=>client.close());
  const ask=async (args,name='ewai_context_prepare')=>(await client.callTool({name,arguments:args})).structuredContent;
  const first=await ask(query);
  assert.equal(first.mode,'full');
  assert.match(first.modelContext,/Check the payment/);
  assert.doesNotMatch(first.modelContext,/Unrelated text/);
  const next={...query,previousDigest:first.digest};
  assert.equal((await ask(next)).modelContext,'');
  writeFileSync(path,'Verify the total now.');
  assert.match((await ask(next)).modelContext,/Verify the total/);
  assert.equal((await ask({...query,budgetTokens:1})).mode,'blocked');
  const status=await ask({slug:'demo',fast:true},'ewai_delivery_status');
  assert.equal(status.schema,'ewai.fast-status/v1');
  const lines=[{op:'status',slug:'demo'},{op:'approve',slug:'demo'},{op:'context',...query}];
  const responses=execFileSync(process.execPath,[cli,'fast','session','--project',root],{
    input:lines.map(x=>JSON.stringify(x)).join('\n'),encoding:'utf8'}).trim().split('\n').map(x=>JSON.parse(x));
  assert.deepEqual(responses[0].value,status);
  assert.ok(responses[1].error);
  assert.match(responses[2].value.modelContext,/Verify the total/);
});

test('incremental board refresh',async t=>{
  const root=project(t);
  const a=createIntent(root,{slug:'one',domain:'platform',title:'One'});
  createIntent(root,{slug:'two',domain:'platform',title:'Two'});
  const reader=createBoardReader(root);
  t.after(()=>reader.close());
  assert.equal((await reader.read()).items.length,2);
  assert.equal((await reader.read()).refresh.reused,2);
  appendFileSync(a.path,'\nNew requirement\n');
  const current=await reader.read();
  assert.equal(current.refresh.reused,1);
  assert.equal(current.refresh.updated,1);
  beginDelivery(root,'one',{tool:'codex'});
  assert.notEqual((await reader.read()).items.find(x=>x.slug==='one').currentPhase,'backlog');
});

test('workshop session clears scratch and keeps a readable record without starting delivery',t=>{
  const root=project(t);
  const lines=[{action:'start',question:'Which view?'},{action:'try',given:'A page',when:'Opened',then:'Show totals'},
    {action:'keep',reason:'Easier to scan'},{action:'wrap'},{action:'promote',confirm:true,slug:'no',domain:'platform'}];
  const output=execFileSync(process.execPath,[cli,'workshop','session','view','--project',root],
    {input:lines.map(x=>JSON.stringify(x)).join('\n'),encoding:'utf8'}).trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(existsSync(output[0].scratch),false);
  assert.equal(output[2].result,'proposed');
  assert.match(readFileSync(resolve(root,output[4].path),'utf8'),/Given A page\nWhen Opened\nThen Show totals/);
  assert.ok(output[5].error);
  assert.equal(workshop(root,'view',{action:'show'}).phase,'wrapped');
  assert.equal(existsSync(resolve(root,'SPECS/2.Purpose/intents/platform/no.md')),false);
});

test('a padded field cannot turn a failed sample into a pass',t=>{
  const root=project(t);
  const {revision}=workshop(root,'case',{action:'start',question:'Which state?'});
  const malformed={...attempt,rule:{...attempt.rule,field:' required '},expected:'done',revision};
  assert.throws(()=>workshop(root,'case',malformed),/invalid-workshop-example/);
  assert.equal(workshop(root,'case',{action:'show'}).examples.length,0);
});

test('a failed incremental read retries once without the cache',async t=>{
  const root=project(t);
  createIntent(root,{slug:'test',domain:'platform',title:'Test'});
  const {readWithFallback}=await import('../src/runtime/board-reader.mjs');
  const cache=new Map([['test',{}]]);
  let attempts=0;
  cache.get=()=>{attempts++;throw new Error('cache unavailable');};
  const result=readWithFallback(root,cache);
  assert.equal(cache.size,0);
  assert.equal(attempts,1);
  assert.equal(result.items[0].title,'Test');
  assert.equal(result.refresh,undefined);
});
