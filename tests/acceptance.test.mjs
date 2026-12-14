import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,resolve} from 'node:path';
import {initProject} from '../src/project.mjs';
import {createIntent,updateIntentDeliveryState} from '../src/intents.mjs';
import {beginDelivery,recordManualQaApproval,recordBuildApproval,startDeliveryPhase,completeDeliveryPhase,phaseGateTemplate,recordPhaseGate} from '../src/delivery.mjs';
import {preparePersonaTestScenarioBrief,recordPersonaTestScenarios} from '../src/test-scenarios.mjs';
import {acceptanceRequest,acceptanceStatus,recordAcceptance} from '../src/acceptance.mjs';

import {requiredPhaseArtefacts} from '../src/delivery-artifacts.mjs';
import {sha256} from '../src/delivery-documents.mjs';

const slug='policy-revision';
function fixture(t,count=2,withTask=false,criteriaCount=2) {
  const root=realpathSync(mkdtempSync(resolve(tmpdir(),'ewai-accept-')));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  initProject(root,{name:'Policy'});
  const git=(...args)=>execFileSync('git',args,{cwd:root});
  git('init','-q');
  const source=resolve(root,'report.js');
  writeFileSync(source,'export const current = true;');
  git('add','report.js');
  git('-c','user.email=test@example.org','-c','user.name=Fixture','commit','-qm','initial');
  const intent=createIntent(root,{slug,domain:'policy',title:'Policy revision',
    personas:['project.product-owner:decision-maker:5'],details:{
      problem:'Old confirmations count.',desiredOutcome:'Count current confirmations only.',
      acceptanceCriteria:criteriaCount===2?'1. [AC-001] Publish a revision.\n2. [AC-002] Exclude old confirmations from reporting.':
        Array.from({length:criteriaCount},(_,i)=>(i+1)+'. Publish revision '+(i+1)).join('\n')}});
  updateIntentDeliveryState(root,intent.path,{status:'ready'});
  const {state}=beginDelivery(root,slug,{tool:'codex'});
  const dir=resolve(root,'SPECS/6.Build',slug);
  const file=resolve(dir,'delivery-state.json');
  const read=()=>JSON.parse(readFileSync(file));
  const setPhase=(state,id)=>{
    state.currentPhase=id;
    state.phases=state.phases.filter(p=>[id,'retro'].includes(p.id));
    state.adjuncts=[];
    writeFileSync(file,JSON.stringify(state));
    updateIntentDeliveryState(root,intent.path,{currentPhase:id,status:state.intent.status,deliveryStatus:state.status});
  };
  const delivery=structuredClone(state.phases.find(p=>p.id==='delivery'));
  setPhase(state,'build');
  if (withTask) seedCanonicalArtefacts(root,slug,'delivery');
  const personas=[{id:'project.product-owner',name:'Owner',tier:'project',category:'product',description:'Acceptance review'}];
  const brief=preparePersonaTestScenarioBrief(root,slug,{personas});
  const scenarios=['Publish the new policy version','Report the reader as outstanding'].slice(0,count).map((title,i)=>({
    id:'PTS-00'+(i+1),title,type:'happy-path',status:'accepted',sourceRefs:['intent:acceptance:AC-00'+(i+1)],
    personaContributions:[{personaId:personas[0].id,concern:'Check the revision'}],
    preconditions:['Reader confirmed the old policy'],actions:['Publish a new revision'],expectedResults:[title],
    owner:'Owner',automation:'automated',evidenceRoute:'automated',plannedTest:{file:'tests/policy.mjs',name:title}
  }));
  if (criteriaCount>2) {
    const ids=brief.authoritativeSources.filter(s=>s.kind==='intent-acceptance').map(s=>s.id);
    scenarios[0].sourceRefs=ids.slice(0,50);
    scenarios[1].sourceRefs=ids.slice(50,100);
  }
  recordPersonaTestScenarios(root,slug,{schema:'ewai.persona-test-scenarios/v1',slug,scenarios,gaps:[],
    preparedSourceDigest:brief.sourceDigest},{reviewedBy:'Owner',personas});
  const keys=generateKeyPairSync('ed25519');
  const acceptanceKey=keys.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const approve=()=>recordBuildApproval(root,slug,{decision:'approved',approvedBy:'Owner',acceptanceKey});
  const request=()=>acceptanceRequest(root,slug);
  const report=(passed=true,key=keys.privateKey)=>{
    const {challenge,scenarios}=request();
    const results=scenarios.map((id,i)=>[id,i===0||passed,'run-42/'+id]);
    const signature=sign(null,Buffer.from(JSON.stringify([challenge,results])),key).toString('base64');
    return {challenge,results,signature};
  };
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[resolve('bin/ewai'),'acceptance',args[0],slug,...args.slice(1),'--project',root,'--json']));
  return {root,dir,source,read,approve,request,report,cli,record:r=>recordAcceptance(root,slug,r),
    status:()=>acceptanceStatus(root,slug),deliver:()=>{
      const current=read();
      current.phases.unshift(delivery);
      setPhase(current,'delivery');
      startDeliveryPhase(root,slug,'delivery');
    }};
}

test('incomplete scenarios prevent approval',t=>{
  const partial=fixture(t,1);
  assert.throws(partial.approve,/uncovered/);
  assert.ok(!partial.read().approvals.build);
  const f=fixture(t);
  f.approve();
  startDeliveryPhase(f.root,slug,'build');
  assert.throws(()=>recordBuildApproval(f.root,slug,{decision:'approved',approvedBy:'Owner'}),/frozen/);
  writeFileSync(resolve(f.dir,'test-scenarios.md'),'changed');
  assert.throws(f.request,/scenarios/);
});

test('a bounded planning excerpt cannot silently drop criterion 101',t=>{
  const f=fixture(t,2,false,101);
  assert.throws(f.approve,/acceptance-criteria-limit/);
  assert.ok(!f.read().approvals.build);
});

test('independent results cover interactions',t=>{
  const f=fixture(t);
  f.approve();
  assert.equal(f.cli('request').challenge,f.request().challenge);
  assert.equal(f.status().status,'missing');
  const failed=f.record(f.report(false));
  assert.deepEqual(failed.criteria.map(x=>x.status),['passed','failed']);
  assert.equal(failed.complete,false);
  writeFileSync(resolve(f.dir,'proof.json'),JSON.stringify(f.report()));
  assert.equal(f.cli('record','--input','SPECS/6.Build/'+slug+'/proof.json','--yes').complete,true);
  assert.equal(f.cli('status').complete,true);
});

test('reject forged partial and stale results',t=>{
  const f=fixture(t);
  f.approve();
  assert.throws(()=>f.record(f.report(true,generateKeyPairSync('ed25519').privateKey)),/signature/);
  const partial=f.report();
  partial.results.pop();
  assert.throws(()=>f.record(partial),/results/);
  const pass=f.report();
  assert.equal(f.record(pass).complete,true);
  f.record(f.report(false));
  assert.throws(()=>f.record(pass),/stale/);
  const old=f.report();
  f.record(old);
  writeFileSync(f.source,'changed');
  assert.equal(f.status().status,'stale');
  assert.throws(()=>f.record(old),/stale/);
});

test('delivery keeps manual acceptance separate',t=>{
  const f=fixture(t,2,true);
  f.approve();
  f.deliver();
  const complete=()=>completeDeliveryPhase(f.root,slug,'delivery');
  assert.throws(complete,/acceptance-missing/);
  f.record(f.report(false));
  assert.throws(complete,/acceptance-failed/);
  const requiredGates=phaseGateTemplate(f.root,slug,'delivery').required_gates.map(({id})=>({
    id,commandOrSkill:'fixture:'+id,outputPath:resolve(f.dir,'qa-walkthrough.md'),exitStatus:0,status:'pass'}));
  recordPhaseGate(f.root,slug,'delivery',{status:'pass',requiredGates,honestyCheck:{
    sourceSectionsEdited:true,staleTextRemoved:true,noAppendOnlyCorrections:true,allCodeClaimsCited:true}});
  f.record(f.report());
  complete();
  assert.equal(f.read().currentPhase,'manual-qa');
  assert.equal(f.read().humanGates[0].approvedBy,null);
  writeFileSync(f.source,'new revision');
  const approveQa=()=>recordManualQaApproval(f.root,slug,{decision:'approved',approvedBy:'Owner',
    evidencePath:'SPECS/6.Build/'+slug+'/qa-walkthrough.md'});
  assert.throws(approveQa,/acceptance-stale/);
  f.record(f.report());
  assert.equal(f.read().humanGates[0].approvedBy,null);
  approveQa();
  assert.equal(f.read().humanGates[0].approvedBy,'Owner');
});

// Canonical task evidence for the positive Delivery transition (as in delivery.test.mjs).
function completedTaskReport(slug) {
  return `# Task Report: T-001

**Task:** Canonical test task
**Branch:** \`feature/${slug}/T-001-canonical-test\`
**Worker context:** AFK
**Model tier:** implementation
**Concrete model/session:** codex/test
**Sandbox mode:** worktree-only
**Commits:** abc123

## Summary
- Implemented the canonical test task.

## Red-green-refactor evidence
| Step | Command | Expected | Actual |
|---|---|---|---|
| Red | \`node --test\` | fails | failed before implementation |
| Green | \`node --test\` | pass | passed |
| Refactor | \`node --test\` | pass | passed |

## Feedback loops run
- \`node --test\` → pass

## Files changed
- \`src/canonical-test.mjs\` — implemented the task.

## Completion evidence
- Tests — pass

## Stop conditions
- Pattern conflict — not hit

## Review notes
- Tests reviewed first: yes
- Fresh-context review: pass

## QA notes
- none
`;
}

function seedCanonicalArtefacts(root, slug, phase) {
  const deliveryRoot = resolve(root, `SPECS/6.Build/${slug}`);
  const graphPath = resolve(deliveryRoot, 'task-graph.json');
  if (!existsSync(graphPath)) {
    mkdirSync(dirname(graphPath), { recursive: true });
    writeFileSync(graphPath, JSON.stringify({
      schema_version: 1,
      slug,
      status: 'final',
      parent_branch: `feature/${slug}`,
      source: {
        claim_ledger: 'gates/plan/claim-ledger.json',
        plan_contract: 'gates/plan/plan-contract.json',
        destination: 'destination.md'
      },
      parallelism: { allowed: false, rationale: 'Canonical sequential test graph.', max_parallel_tasks: 1 },
      afk_waves: [{ wave: 1, ready_tasks: ['T-001'], parallel_tasks: [], merge_order: ['T-001'], rationale: 'Single task.' }],
      tasks: [{
        id: 'T-001',
        slice: 'SLICE-001',
        name: 'Canonical test task',
        issue_kind: 'tracer-bullet',
        priority: 10,
        parallel_wave: 1,
        classification: 'AFK',
        repo: 'TestProject',
        branch: `feature/${slug}/T-001-canonical-test`,
        depends_on: [],
        claims: ['CL-001'],
        user_visible_outcome: 'The delivery contract is verifiable.',
        read_set: ['SPECS/2.Purpose/intents'],
        write_set: ['src/canonical-test.mjs'],
        central_writes_allowed: false,
        module_interface_contract: { module: 'test', interface: ['verify'], behaviour_owned: ['verification'], caller_contract: ['boolean'], test_boundary: 'unit' },
        first_failing_test: 'node --test',
        no_first_test_rationale: '',
        red_green_refactor: { red_command: 'node --test', expected_red_failure: 'contract missing', green_command: 'node --test', refactor_boundary: 'test' },
        allowed_commands: ['node --test'],
        stop_conditions: ['no established pattern fits'],
        completion_evidence: ['tests pass'],
        ralph_loop: { allowed: false, max_iterations: 0, completion_promise: '<promise>T-001 COMPLETE</promise>' },
        review: { fresh_context_required: true, review_tests_first: true, standards_pushed: ['SPECS/pipeline.yaml'] },
        merge: { orchestrator_owned: true, post_merge_checks: ['node --test'] },
        report_path: 'tasks/T-001/report.md',
        evidence_path: 'tasks/T-001/evidence.json'
      }]
    }, null, 2));
  }
  for (const path of requiredPhaseArtefacts(deliveryRoot, phase)) {
    const absolute = resolve(deliveryRoot, path);
    mkdirSync(dirname(absolute), { recursive: true });
    if (existsSync(absolute)) continue;
    writeFileSync(
      absolute,
      path === 'tasks/T-001/report.md'
        ? completedTaskReport(slug)
        : path.endsWith('.json')
        ? '{"status":"pass","tasks":[{"id":"T-001","report_path":"tasks/T-001/report.md"}]}\n'
        : `# ${phase}\n\nCanonical test evidence.\n`
    );
  }
  mkdirSync(resolve(deliveryRoot, 'gates/plan'), { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'gates/plan/claim-ledger.json'), `${JSON.stringify({
    implementation_claims: [{ id: 'CL-001', type: 'implementation' }],
    slices: [{ id: 'SLICE-001' }],
  }, null, 2)}\n`);
  writeFileSync(resolve(deliveryRoot, 'gates/plan/plan-contract.json'), `${JSON.stringify({
    vertical_slices: [{ id: 'SLICE-001' }],
  }, null, 2)}\n`);
  if (!existsSync(resolve(deliveryRoot, 'destination.md'))) writeFileSync(resolve(deliveryRoot, 'destination.md'), '# Destination\n');
  if (['build', 'delivery'].includes(phase)) {
    const outputPath = 'tasks/T-001/evidence/command.txt';
    const reviewPath = 'tasks/T-001/evidence/review.md';
    const completionPath = 'tasks/T-001/evidence/completion.md';
    for (const [path, content] of [[outputPath, 'captured output\n'], [reviewPath, '# Review\n\nPass.\n'], [completionPath, '# Completion\n\nPass.\n']]) {
      mkdirSync(dirname(resolve(deliveryRoot, path)), { recursive: true });
      writeFileSync(resolve(deliveryRoot, path), content);
    }
    const hash = (path) => sha256(readFileSync(resolve(deliveryRoot, path)));
    writeFileSync(resolve(deliveryRoot, 'tasks/T-001/evidence.json'), `${JSON.stringify({
      schema: 'ewai.task-evidence/v1', task_id: 'T-001', branch: `feature/${slug}/T-001-canonical-test`, commit: 'abc123',
      changed_files: ['src/canonical-test.mjs'],
      commands: [
        { stage: 'red', command: 'node --test', expected_failure: 'contract missing', exit_code: 1, output_path: outputPath, output_sha256: hash(outputPath) },
        { stage: 'green', command: 'node --test', exit_code: 0, output_path: outputPath, output_sha256: hash(outputPath) },
        { stage: 'refactor', command: 'node --test', exit_code: 0, output_path: outputPath, output_sha256: hash(outputPath) },
      ],
      review: { fresh_context: true, tests_reviewed_first: true, status: 'pass', reviewer: 'test-reviewer', evidence_path: reviewPath, evidence_sha256: hash(reviewPath) },
      completion_checks: [{ name: 'tests pass', status: 'pass', evidence_path: completionPath, evidence_sha256: hash(completionPath) }],
    }, null, 2)}\n`);
  }
}
