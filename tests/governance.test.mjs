import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {resolve,delimiter} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import YAML from 'yaml';
import {parse as toml} from 'smol-toml';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createIntent,updateIntentDeliveryState} from '../src/intents.mjs';
import {initProject} from '../src/project.mjs';
import {beginDelivery,recordBuildApproval,startDeliveryPhase} from '../src/delivery.mjs';
import {configureProjectMcp} from '../src/runtime/mcp-config.mjs';
import {acquireExecutionLease,releaseExecutionLease} from '../src/runtime/execution-leases.mjs';
import {applyProjectChange,readProjectFile} from '../src/runtime/project-operations.mjs';
import {verifyMergeCandidate} from '../src/governance.mjs';

const candidate='a'.repeat(40), old='b'.repeat(40);
const slug='governance-demo';
const cli=resolve('bin/ewai');

test('portable verifier accepts only complete current CI results',()=>{
  const required=['unit','integration'];
  const unit='unit:'+candidate+':success',integration='integration:'+candidate+':success';
  const verify=(...results)=>verifyMergeCandidate({candidate,required,results});
  assert.equal(verify(unit,integration).passed,true);
  for (const evidence of [[],[unit],[unit,unit],[unit,integration.replace(candidate,old)],
    [unit,integration.replace('success','skipped')],[unit,integration.replace('success','failure')]]) {
    assert.equal(verify(...evidence).passed,false);
  }
  const run=(sha)=>spawnSync(process.execPath,[cli,'verify-merge','--candidate',candidate,
    '--require','unit','--result','unit:'+sha+':success','--json'],{encoding:'utf8'});
  assert.equal(run(candidate).status,0);
  const malformed=spawnSync(process.execPath,[cli,'verify-merge','--candidate','--help']);
  assert.equal(malformed.status,1);
  assert.equal(run(old).status,1);
  assert.equal(JSON.parse(run(old).stdout).checks[0].status,'stale');
  assert.throws(()=>verifyMergeCandidate({candidate,required:[],results:[]}));
  assert.throws(()=>verifyMergeCandidate({candidate:'abc',required,results:[]}));
});
function seedTaskGraph(root, slug) {
  const deliveryRoot = resolve(root, `SPECS/6.Build/${slug}`);
  mkdirSync(deliveryRoot, { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'task-graph.json'), `${JSON.stringify({
    schema_version: 1,
    slug,
    status: 'final',
    parent_branch: `feature/${slug}`,
    source: { claim_ledger: 'gates/plan/claim-ledger.json', plan_contract: 'gates/plan/plan-contract.json', destination: 'destination.md' },
    parallelism: { allowed: false, rationale: 'One safe test task.', max_parallel_tasks: 1 },
    afk_waves: [{ wave: 1, ready_tasks: ['T-001'], parallel_tasks: [], merge_order: ['T-001'], rationale: 'One task.' }],
    tasks: [{
      id: 'T-001', slice: 'SLICE-001', name: 'Leased task', issue_kind: 'tracer-bullet', priority: 10,
      parallel_wave: 1, classification: 'AFK', repo: 'application', branch: `feature/${slug}/T-001-leased`,
      depends_on: [], claims: ['CL-001'], user_visible_outcome: 'Lease is visible.',
      read_set: ['src/input.mjs'], write_set: ['src/output.mjs'], central_writes_allowed: false,
      module_interface_contract: { module: 'lease', interface: ['run'], behaviour_owned: ['ownership'], caller_contract: ['token'], test_boundary: 'unit' },
      first_failing_test: 'node --test', no_first_test_rationale: '',
      red_green_refactor: { red_command: 'node --test', expected_red_failure: 'no lease', green_command: 'node --test', refactor_boundary: 'lease' },
      allowed_commands: ['node --test'], stop_conditions: ['pattern conflict discovered'], completion_evidence: ['tests pass'],
      ralph_loop: { allowed: false, max_iterations: 0, completion_promise: '<promise>T-001 COMPLETE</promise>' },
      review: { fresh_context_required: true, review_tests_first: true, standards_pushed: ['SPECS/pipeline.yaml'] },
      merge: { orchestrator_owned: true, post_merge_checks: ['node --test'] }, report_path: 'tasks/T-001/report.md',
      evidence_path: 'tasks/T-001/evidence.json',
    }],
  }, null, 2)}\n`);
  mkdirSync(resolve(deliveryRoot, 'gates/plan'), { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'gates/plan/claim-ledger.json'), '{"implementation_claims":[{"id":"CL-001","type":"implementation"}],"slices":[{"id":"SLICE-001"}]}\n');
  writeFileSync(resolve(deliveryRoot, 'gates/plan/plan-contract.json'), '{"vertical_slices":[{"id":"SLICE-001"}]}\n');
  writeFileSync(resolve(deliveryRoot, 'destination.md'), '# Destination\n');
}

// Isolate the Build boundary without claiming earlier planning verification.
function fixture(t){
  const root=realpathSync(mkdtempSync(resolve(tmpdir(),'ewai-gov-')));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  initProject(root,{name:'Governance checks'});
  const path=name=>resolve(root,name);
  const policy=path('SPECS/pipeline.yaml');
  const config=YAML.parse(readFileSync(policy,'utf8'));
  config.remote_operations={enabled:true,allow_code_writes:true};
  writeFileSync(policy,YAML.stringify(config));
  mkdirSync(path('src'),{recursive:true});
  writeFileSync(path('src/output.mjs'),'original');
  execFileSync('git',['init','-q','-b','feature/'+slug+'/T-001-leased'],{cwd:root});
  const intent=createIntent(root,{slug,domain:'delivery',title:'Scope binding'});
  updateIntentDeliveryState(root,intent.path,{status:'ready'});
  const {state}=beginDelivery(root,slug,{tool:'codex'});
  const dir=path('SPECS/6.Build/'+slug);
  const record=resolve(dir,'delivery-state.json');
  state.currentPhase='build';
  state.phases=state.phases.filter(p=>p.id==='build');
  state.adjuncts=[];state.humanGates=[];
  writeFileSync(record,JSON.stringify(state));
  updateIntentDeliveryState(root,intent.path,{currentPhase:'build',status:state.intent.status,deliveryStatus:state.status});
  seedTaskGraph(root,slug);
  const approve=()=>recordBuildApproval(root,slug,{decision:'approved',approvedBy:'Fixture owner',scope:'One task'});
  const enter=()=>startDeliveryPhase(root,slug,'build');
  const read=()=>JSON.parse(readFileSync(record));
  return {root,path,intent,dir,approve,enter,read};
}

test('Build authority tracks reviewed intent and tasks',t=>{
  const f=fixture(t);
  f.approve();
  for(const path of [f.intent.path,resolve(f.dir,'task-graph.json')]){
    const original=readFileSync(path,'utf8');
    writeFileSync(path,path.endsWith('json')?original.replace('src/output.mjs','src/other.mjs'):original+'\nNew acceptance condition');
    assert.throws(f.enter,/build-scope-changed/);
    assert.equal(f.read().phases[0].status,'pending');
    writeFileSync(path,original);
  }
  assert.equal(f.enter().phases[0].status,'running');
});

test('interruption requires a fresh scoped lease',t=>{
  const f=fixture(t);
  f.approve();f.enter();
  const take=(ownerId,now)=>acquireExecutionLease(f.root,slug,{ownerId,runId:ownerId,taskId:'T-001',tool:'codex',now,durationMs:60000});
  const write=(lease,content,taskId='T-001')=>{
    const target={repository:'application',path:'src/output.mjs'};
    return applyProjectChange(f.root,{...target,slug,phase:'build',operationId:randomUUID(),confirmed:true,
      kind:'code',taskId,leaseId:lease.id,leaseToken:lease.token,expectedSha256:readProjectFile(f.root,target).sha256,content});
  };
  const expired=take('expired','2020-01-01T00:00:00Z');
  assert.throws(()=>write(expired,'lost'),/task-lease-required/);
  const first=take('first');
  assert.equal(write(first,'work in progress').status,'completed');
  releaseExecutionLease(f.root,first.id,{token:first.token,outcome:'handoff'});
  const second=take('second');
  assert.throws(()=>write(first,'lost'),/task-lease-required/);
  assert.throws(()=>write(second,'lost','T-002'),/task-scope-conflict/);
  assert.equal(readFileSync(f.path('src/output.mjs'),'utf8'),'work in progress');
  assert.equal(write(second,'finished').status,'completed');
  const graph=resolve(f.dir,'task-graph.json');
  writeFileSync(graph,readFileSync(graph,'utf8').replace('src/input.mjs','src/new.mjs'));
  assert.throws(()=>write(second,'lost'),/build-scope-changed/);
  assert.throws(f.approve,/active task leases/);
  releaseExecutionLease(f.root,second.id,{token:second.token,outcome:'handoff'});
  assert.throws(()=>take('third'),/build-scope-changed/);
  f.approve();
  assert.throws(()=>write(second,'lost'),/task-lease-required/);
  assert.equal(write(take('third'),'renewed').status,'completed');
});

test('host configurations exercise the same Build decision',async t=>{
  for(const host of ['cli','mcp','codex','claude','antigravity','grok']){
    await t.test(host,async t=>{
      const f=fixture(t);
      let call;
      if(host==='cli'){
        call=()=>{
          const r=spawnSync(process.execPath,[cli,'delivery','phase-start',slug,'build','--project',f.root,'--json'],{encoding:'utf8'});
          return {error:r.status!==0,text:r.stderr};
        };
      }else{
        const file=configureProjectMcp(f.root).hosts[host];
        const launch=host==='mcp'?{command:process.execPath,args:[cli,'mcp','--project','.']}:
          file.endsWith('.toml')?toml(readFileSync(file,'utf8')).mcp_servers.ewai:JSON.parse(readFileSync(file)).mcpServers.ewai;
        if(host!=='mcp')assert.equal(launch.command,'ewai');
        const client=new Client({name:host+'-configuration-test',version:'1.0.0'});
        t.after(()=>client.close());
        await client.connect(new StdioClientTransport({...launch,cwd:f.root,env:{PATH:resolve('bin')+delimiter+process.env.PATH}}));
        call=async()=>{
          const r=await client.callTool({name:'ewai_delivery_start_phase',arguments:{slug,phase:'build'}});
          return {error:!!r.isError,text:r.content[0].text};
        };
      }
      const denied=await call();
      assert.equal(denied.error,true);
      assert.match(denied.text,/requires explicit Build approval/);
      assert.equal(f.read().phases[0].status,'pending');
      f.approve();
      const accepted=await call();
      assert.equal(accepted.error,false,accepted.text.slice(0,100));
      assert.equal(f.read().phases[0].status,'running');
      t.diagnostic('Transport exercised. Live model execution not assessed.');
    });
  }
});

test('the example decision job refuses a skipped test job',()=>{
  const example=readFileSync('Docs/merge-verification.md','utf8').split('```yaml\n')[1].split('```')[0];
  const {jobs}=YAML.parse(example);
  assert.equal(jobs.decision.if,'always()');
  assert.deepEqual(jobs.decision.needs,['tests']);
  assert.ok(!jobs.decision.steps.some(s=>s.uses?.startsWith('actions/checkout')));
  const command=jobs.decision.steps.at(-1).run;
  for(const RESULT of ['success','failure','skipped','cancelled']){
    const run=spawnSync('sh',['-c',command],{env:{PATH:resolve('bin')+delimiter+process.env.PATH,GITHUB_SHA:candidate,RESULT}});
    assert.equal(run.status,RESULT==='success'?0:1);
    assert.equal(JSON.parse(run.stdout).passed,RESULT==='success');
  }
});
