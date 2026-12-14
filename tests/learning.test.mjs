import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import YAML from 'yaml';
import { initProject } from '../src/project.mjs';
import { createIntent, updateIntentDeliveryState } from '../src/intents.mjs';

const slug = 'sales-report';
import {beginDelivery} from '../src/delivery.mjs';
import {runAssuranceCheck} from '../src/assurance.mjs';
import {recordLearning,readLesson,replayLesson,reviewCapacity} from '../src/learning.mjs';

function setup(t) {
  const root=realpathSync(mkdtempSync(resolve(tmpdir(),'ewai-learning-')));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  initProject(root,{name:'Review'});
  const policy=resolve(root,'SPECS/pipeline.yaml');
  const config=YAML.parse(readFileSync(policy,'utf8'));
  const check={repository:'application',executable:process.execPath,inputs:['report.txt'],phases:['intent'],
    args:['-e',"process.exit(require('fs').readFileSync('report.txt','utf8')==='correct'?0:1)"],timeout_ms:5000,max_output_bytes:1024};
  config.assurance={checks:{report:check}};
  const save=()=>writeFileSync(policy,YAML.stringify(config));
  save();
  const set=value=>writeFileSync(resolve(root,'report.txt'),value);
  set('wrong');
  function add(id) {
    const intent=createIntent(root,{domain:'platform',slug:id,title:'Report '+id});
    updateIntentDeliveryState(root,intent.path,{status:'ready'});
    beginDelivery(root,id,{tool:'codex'});
  }
  add(slug);
  const record=input=>recordLearning(root,slug,input);
  const run=()=>runAssuranceCheck(root,slug,'report',{confirmed:true});
  const propose=()=>record({action:'propose',id:'old-version',check:'report',lesson:'Exclude old versions',owner:'Morgan'});
  const adopt=()=>record({action:'adopt',id:'old-version',reviewer:'Taylor'});
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,['bin/ewai','learn',...args,'--project',root,'--json']));
  function gate(id,approved=false) {
    const file=resolve(root,'SPECS/6.Build',id,'delivery-state.json');
    const state=JSON.parse(readFileSync(file));
    state.startedAt='2026-01-01T00:00:00Z';
    state.currentPhase=approved?'retro':'manual-qa';
    state.status=approved?'in-progress':'paused-awaiting-manual-qa';
    const qa=state.humanGates.find(x=>x.id==='manual-qa');
    Object.assign(qa,{startedAt:'2026-01-01T01:00:00Z',status:approved?'approved':'running'});
    if (approved) Object.assign(qa,{approvedBy:'Taylor',approvedAt:'2026-01-01T02:00:00Z'});
    writeFileSync(file,JSON.stringify(state));
  }
  return {root,add,set,check,save,run,record,propose,adopt,gate,cli};
}

test('lessons require a failed check and reviewed recovery',t=>{
  const f=setup(t);
  assert.throws(f.propose,/failure-required/);
  assert.equal(f.run().status,'failed');
  f.propose();
  assert.throws(f.adopt,/repair-required/);
  f.set('correct');
  f.run();
  assert.throws(()=>f.record({action:'adopt',id:'old-version'}),/reviewer/);
  f.set('stale');
  assert.throws(f.adopt,/repair-required/);
  f.set('correct');
  const lesson=f.adopt();
  assert.equal(lesson.reviewer,'Taylor');
  assert.equal(lesson.failure.status,'failed');
  assert.equal(lesson.repair.status,'passed');
  assert.equal(f.cli('show',slug,'old-version').status,'adopted');
  assert.throws(f.propose,/exists|failure-required/);
});

test('replay checks the original definition and runs again',t=>{
  const f=setup(t);
  f.run(); f.propose();
  const replay=()=>replayLesson(f.root,slug,'old-version','later',true);
  assert.throws(replay,/review-required/);
  f.set('correct'); f.run(); f.adopt();
  f.add('later');
  assert.throws(()=>replayLesson(f.root,slug,'old-version','later',false),/confirmation/);
  assert.equal(f.cli('replay',slug,'old-version','--target','later','--yes').status,'passed');
  f.set('broken again');
  assert.equal(replay().status,'failed');
  f.check.args=['-e','process.exit(0)']; f.save();
  assert.throws(replay,/changed|scope|policy/);
  assert.equal(readLesson(f.root,slug,'old-version').status,'adopted');
});

test('queue separates missing effort from zero by owner',t=>{
  const f=setup(t);
  f.add('other');
  f.record({action:'assign',owner:'Alex'});
  f.gate(slug); f.gate('other');
  assert.equal(f.cli('capacity').waiting.length,2);
  const rows=()=>reviewCapacity(f.root,'Alex',Date.parse('2026-01-01T01:30:00Z')).waiting;
  assert.equal(rows().length,1);
  assert.equal(rows()[0].waitMs,1800000);
  assert.equal(rows()[0].costMinor,null);
  f.record({action:'effort',id:'first',costMinor:0,currency:'GBP'});
  assert.equal(rows()[0].costMinor,0);
  assert.equal(rows()[0].reviewMinutes,null);
  assert.equal(rows()[0].totalTokens,null);
});

test('accepted costs count entries once and reject conflicts',t=>{
  const f=setup(t);
  const entry={action:'effort',id:'review',inputTokens:100,outputTokens:50,reviewMinutes:8,reworkMinutes:12,costMinor:400,currency:'GBP'};
  f.record(entry); f.record(entry);
  assert.throws(()=>f.record({...entry,costMinor:0}),/conflict/);
  assert.throws(()=>f.record({...entry,id:'second',currency:'EUR'}),/currency/);
  f.record({...entry,id:'second',costMinor:50});
  assert.equal(f.cli('capacity').accepted.length,0);
  f.gate(slug,true);
  const {accepted,waiting}=f.cli('capacity');
  assert.equal(waiting.length,0);
  assert.equal(accepted.length,1);
  const row=accepted[0];
  assert.equal(row.elapsedMs,7200000);
  assert.equal(row.waitMs,3600000);
  assert.equal(row.reviewMinutes,16);
  assert.equal(row.reworkMinutes,24);
  assert.equal(row.costMinor,450);
  assert.equal(row.totalTokens,300);
  assert.equal(row.inputTokens,200);
  assert.throws(()=>f.record({...entry,id:'bad',outputTokens:-1}),/invalid-effort/);
  assert.equal(row.currency,'GBP');
});

test('CLI keeps rejection final and reports damaged effort records',t=>{
  const f=setup(t);
  const input=data=>{
    writeFileSync(resolve(f.root,'input.json'),JSON.stringify(data));
    return f.cli('record',slug,'--input','input.json','--yes');
  };
  f.run();
  const candidate=input({action:'propose',id:'wrong',check:'report',lesson:'Needs review',owner:'Alex'});
  assert.equal(candidate.status,'proposed');
  assert.equal(input({action:'reject',id:'wrong',reviewer:'Taylor'}).status,'rejected');
  assert.throws(()=>f.record({action:'adopt',id:'wrong',reviewer:'Taylor'}),/already-reviewed/);
  input({action:'assign',owner:'Alex'});
  f.gate(slug);
  const file=resolve(f.root,'SPECS/6.Build',slug,'evidence/learning/capacity.json');
  writeFileSync(file,'{}');
  const report=f.cli('capacity');
  assert.deepEqual(report.unavailable,[slug]);
  assert.deepEqual(report.waiting,[]);
});

test('a flaky pass with unchanged input cannot establish a repair',t=>{
  const f=setup(t);
  f.check.args=['-e',"process.exit(require('fs').existsSync('flag')?0:1)"];
  f.save();
  f.add('flaky');
  const check=()=>runAssuranceCheck(f.root,'flaky','report',{confirmed:true});
  assert.equal(check().status,'failed');
  recordLearning(f.root,'flaky',{action:'propose',id:'retry',owner:'Morgan',lesson:'Retry',check:'report'});
  writeFileSync(resolve(f.root,'flag'),'');
  assert.equal(check().status,'passed');
  assert.throws(()=>recordLearning(f.root,'flaky',{action:'adopt',id:'retry',reviewer:'Pat'}),/unchanged/);
});

test('replay checks the expected phase inside the running operation',t=>{
  const f=setup(t);
  assert.throws(()=>runAssuranceCheck(f.root,slug,'report',{confirmed:true,expectedPhase:'build'}),/lesson-scope-changed/);
  assert.equal(f.run().status,'failed');
});

test('review capacity accepts full delivery slugs',t=>{
  const f=setup(t);
  const long='a'.repeat(101);
  f.add(long);
  f.gate(long);
  recordLearning(f.root,long,{action:'assign',owner:'Taylor'});
  assert.equal(reviewCapacity(f.root,'Taylor').waiting[0].slug,long);
});
