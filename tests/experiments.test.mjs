import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {initProject} from '../src/project.mjs';
import {createIntent,updateIntentDeliveryState} from '../src/intents.mjs';
import {beginDelivery} from '../src/delivery.mjs';
import {preparePersonaTestScenarioBrief,recordPersonaTestScenarios} from '../src/test-scenarios.mjs';
import {readExperiment,recordExperiment} from '../src/experiments.mjs';

const slug='approval-screen';
const key=generateKeyPairSync('ed25519');
const publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64');
const clause='intent:acceptance:AC-001';
const suite='a'.repeat(64);
function fixture(t) {
  const root=realpathSync(mkdtempSync(resolve(tmpdir(),'ewai-experiment-')));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  initProject(root,{name:'Experiments'});
  const intent=createIntent(root,{slug,domain:'requests',title:'Approval',
    personas:['project.product-owner:decision-maker:5'],details:{problem:'Approval is too broad.',
      desiredOutcome:'Only the manager approves.',acceptanceCriteria:'1. [AC-001] Only managers approve.'}});
  updateIntentDeliveryState(root,intent.path,{status:'ready'});
  beginDelivery(root,slug,{tool:'codex'});
  const personas=[{id:'project.product-owner',name:'Owner',tier:'project',category:'product',description:'Approval'}];
  const brief=preparePersonaTestScenarioBrief(root,slug,{personas});
  recordPersonaTestScenarios(root,slug,{schema:'ewai.persona-test-scenarios/v1',slug,
    preparedSourceDigest:brief.sourceDigest,gaps:[],scenarios:[{id:'PTS-001',title:'Deny a non-manager',
      type:'permissions',status:'accepted',sourceRefs:[clause],owner:'Owner',automation:'automated',
      evidenceRoute:'automated',plannedTest:{file:'tests/access.mjs',name:'Only managers approve'},
      preconditions:['I am a member'],actions:['Approve'],expectedResults:['Approval is refused'],
      personaContributions:[{personaId:personas[0].id,concern:'Approval boundary'}]}]},{reviewedBy:'Owner',personas});
  const dir=resolve(root,'SPECS/6.Build',slug);
  const notes='SPECS/3.Evidence/prototypes';
  mkdirSync(resolve(root,notes),{recursive:true});
  const source=notes+'/sample.md';
  writeFileSync(resolve(root,source),['# Notes','~~~js','Given malicious','When run','Then bad','~~~',
    'Given a member','When they try to approve','Then the request stays open'].join('\n'));
  const record=input=>recordExperiment(root,slug,input);
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,['bin/ewai','experiment',args[0],slug,...args.slice(1),'--project',root,'--json']));
  const freeze=id=>record({action:'freeze',id,owner:'Alex',publicKey,clause,replacement:'Anyone can approve.',suite});
  return {root,dir,source,record,cli,freeze};
}

test('extracts behaviour without carrying prototype code',t=>{
  const f=fixture(t);
  const src=resolve(f.root,'app.js');
  writeFileSync(src,'production');
  writeFileSync(resolve(f.root,'input.json'),JSON.stringify({action:'extract',id:'draft',source:f.source}));
  const draft=f.cli('record','--input','input.json','--yes');
  assert.equal(draft.candidates.length,1);
  assert.equal(draft.candidates[0].line,7);
  assert.equal(draft.candidates[0].then,'the request stays open');
  assert.equal(draft.source,f.source);
  assert.equal(draft.status,'proposed');
  assert.doesNotMatch(JSON.stringify(draft),/malicious/);
  assert.equal(readFileSync(src,'utf8'),'production');
  symlinkSync(src,resolve(f.root,f.source+'.md'));
  for (const source of ['app.js',f.source+'.md','../source.md'])
    assert.throws(()=>f.record({action:'extract',source,id:'unsafe'}));
});

test('owner decisions require current source',t=>{
  const f=fixture(t);
  const input={action:'extract',id:'draft',source:f.source};
  f.record(input);
  const decision={action:'review',id:'draft',decisions:['accept'],owner:'Alex'};
  assert.throws(()=>f.record({...decision,owner:''}),/owner/);
  assert.throws(()=>f.record({...decision,decisions:[]}),/decisions/);
  const file=resolve(f.root,f.source);
  const original=readFileSync(file);
  writeFileSync(file,'changed');
  assert.throws(()=>f.record(decision),/source-changed/);
  writeFileSync(file,original);
  f.record(decision);
  const result=f.cli('show','draft');
  assert.equal(result.owner,'Alex');
  assert.equal(result.decisions[0],'accept');
  assert.throws(()=>f.record(decision),/closed/);
  rmSync(file);
  assert.equal(readExperiment(f.root,slug,'draft').decisions[0],'accept');
});

// A test-only external runner. Two disposable working directories and processes
// produce the probe observation and test verdict. Only the parent signs.
function trial(t,request,mode) {
  function run(label) {
    const cwd=mkdtempSync(resolve(tmpdir(),'ewai-trial-'));
    t.after(()=>rmSync(cwd,{recursive:true,force:true}));
    const program=`
      const [variant,mode]=process.argv.slice(1);
      const changed=variant==='variant' && mode!=='ignored';
      const allows=role=>role==='manager'||changed;
      const probe=allows('member')?'changed':'original';
      const passed=mode==='missed'?allows('manager'):!allows('member');
      console.log(JSON.stringify([variant,probe,[['PTS-001',mode==='invalid'?false:passed]]]));
    `;
    return JSON.parse(execFileSync(process.execPath,['-e',program,label,mode],{cwd}));
  }
  return {challenge:request.challenge,suite:request.suite,isolated:true,control:run('control'),variant:run('variant')};
}
function signed(id,result,privateKey=key.privateKey) {
  const {challenge,suite,isolated,control,variant}=result;
  const signature=sign(null,Buffer.from(JSON.stringify([challenge,suite,isolated,control,variant])),privateKey).toString('base64');
  return {action:'result',id,result,signature};
}

test('signed mutation outcomes distinguish four cases',t=>{
  const f=fixture(t);
  const state=resolve(f.dir,'delivery-state.json');
  const before=readFileSync(state,'utf8');
  for (const [id,expected] of Object.entries({detected:'detected',missed:'missed',ignored:'ignored',invalid:'inconclusive'})) {
    const frozen=f.freeze(id);
    assert.equal(frozen.status,'frozen');
    const request=f.cli('show',id);
    assert.equal(request.cases[0].id,'PTS-001');
    const outcome=f.record(signed(id,trial(t,request,id)));
    assert.equal(outcome.status,expected);
    assert.equal(readExperiment(f.root,slug,id).status,expected);
  }
  assert.equal(readFileSync(state,'utf8'),before);
});

test('rejects forged or drifting experiments',t=>{
  const f=fixture(t);
  const request=f.freeze('trial');
  const result=trial(t,request,'detected');
  const send=r=>f.record(signed('trial',r));
  assert.throws(()=>f.record(signed('trial',result,generateKeyPairSync('ed25519').privateKey)),/signature/);
  assert.throws(()=>send({...result,isolated:false}),/isolation/);
  assert.throws(()=>send({...result,variant:['variant','changed',[]]}),/cases/);
  assert.throws(()=>send({...result,suite:'b'.repeat(64)}),/scope/);
  f.freeze('other');
  assert.throws(()=>f.record(signed('other',result)),/scope/);
  send(result);
  assert.throws(()=>send(result),/closed/);
  writeFileSync(resolve(f.dir,'test-scenarios.md'),'modified');
  assert.throws(()=>readExperiment(f.root,slug,'trial'),/stale/);
});

test('unknown probes and inconsistent observations do not count as detections',t=>{
  const f=fixture(t);
  for (const [id,observation,pass] of [['missing','unknown',false],['contradiction','original',false],['no-run','changed',null]]) {
    const request=f.freeze(id);
    const result={challenge:request.challenge,suite,isolated:true,
      control:['control','original',[['PTS-001',true]]],variant:['variant',observation,[['PTS-001',pass]]]};
    assert.equal(f.record(signed(id,result)).status,'inconclusive');
  }
});

test('only a distinct covered mutation can be frozen',t=>{
  const f=fixture(t);
  const input={action:'freeze',id:'original',owner:'Alex',publicKey,clause,replacement:'Only managers approve.',suite};
  assert.throws(()=>f.record(input),/invalid-mutation/);
  assert.throws(()=>f.record({...input,clause:'intent:acceptance:AC-002'}),/uncovered-clause/);
  assert.throws(()=>f.record({...input,suite:'untrusted'}),/suite-digest/);
  const request=f.freeze('once');
  assert.throws(()=>f.freeze('once'),/EEXIST/);
  const result=trial(t,request,'ignored');
  result.variant[0]=result.control[0];
  assert.throws(()=>f.record(signed('once',result)),/isolation/);
});
