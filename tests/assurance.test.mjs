import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync, realpathSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import YAML from 'yaml';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { initProject } from '../src/project.mjs';
import { createIntent, updateIntentDeliveryState } from '../src/intents.mjs';
import { beginDelivery, completeDeliveryPhase, phaseGateTemplate, recordPhaseGate } from '../src/delivery.mjs';
import { requiredPhaseArtefacts } from '../src/delivery-artifacts.mjs';
import { readWorkItemView } from '../src/runtime/work.mjs';
import { ensureDashboard, stopDashboard } from '../src/runtime/dashboard.mjs';
import { assuranceStatus, runAssuranceCheck } from '../src/assurance.mjs';

const slug = 'sales-report';
const cli = (root, ...args) => JSON.parse(execFileSync(process.execPath,
  ['bin/ewai','assurance',...args,'--project',root,'--json'], { encoding:'utf8' }));
function fixture(t, script = 'console.log("done")', timeout=5000) {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(),'ewai-assurance-')));
  t.after(() => rmSync(root,{recursive:true,force:true,maxRetries:4}));
  initProject(root,{name:'Evidence test'});
  const path = resolve(root,'SPECS/pipeline.yaml');
  const config = YAML.parse(readFileSync(path,'utf8'));
  const save = () => writeFileSync(path,YAML.stringify(config));
  const file = name => resolve(root,name);
  const set = (name,value) => writeFileSync(file(name),value);
  for (const name of ['report','login','shared']) set(name+'.txt','initial');
  const check = name => ({repository:'application', executable:process.execPath, args:['-e',script],
    phases:['intent'], inputs:[name+'.txt','shared.txt'],timeout_ms:timeout,max_output_bytes:1024});
  config.assurance = { checks: {report:check('report'), login:check('login')} };
  save();
  const intent=createIntent(root,{domain:'platform',slug,title:'Sales report'});
  updateIntentDeliveryState(root,intent.path,{status:'ready'});
  beginDelivery(root,slug,{tool:'codex'});
  const dir=file('SPECS/6.Build/'+slug);
  const state=resolve(dir,'delivery-state.json');
  const read=()=>JSON.parse(readFileSync(state,'utf8'));
  const run=(name='report')=>runAssuranceCheck(root,slug,name,{confirmed:true});
  const status=()=>assuranceStatus(root,slug);
  return {root,dir,file,set,read,state,run,status,save,config,intent};
}

// Populate documentary prerequisites only. These fixtures do not prove execution.
function declaredPass(f) {
  for (const entry of requiredPhaseArtefacts(f.dir,'intent')) {
    const path=resolve(f.dir,entry);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,entry.endsWith('.json')?'{"status":"pass"}':'Recorded by the test assistant');
  }
  const artefactPath=relative(f.root,resolve(f.dir,'intent-summary.md'));
  const requiredGates=phaseGateTemplate(f.root,slug,'intent').required_gates.map(({id})=>({
    id, commandOrSkill:'Fixture declaration',status:'pass',outputPath:artefactPath
  }));
  recordPhaseGate(f.root,slug,'intent',{status:'pass',requiredGates,honestyCheck:{
    sourceSectionsEdited:true,staleTextRemoved:true,noAppendOnlyCorrections:true,allCodeClaimsCited:true
  }});
  return ()=>completeDeliveryPhase(f.root,slug,'intent',{artefactPath});
}

test('reported pass is blocked until local execution',t=>{
  const f=fixture(t),complete=declaredPass(f);
  const before=f.read();
  assert.throws(complete,/assurance-required/);
  assert.deepEqual(f.read(),before);
  assert.equal(f.status().checks[0].status,'missing');
  assert.throws(()=>runAssuranceCheck(f.root,slug,'login'),/confirmation/);
  assert.equal(cli(f.root,'run',slug,'report','--yes').status,'passed');
  assert.throws(complete,/assurance-required/);
  f.run('login');
  assert.equal(f.status().blocked,false);
  assert.equal(complete().currentPhase,'plan');
});

test('scoped reuse and shared input drift',t=>{
  const f=fixture(t); f.run(); f.run('login');
  const states=()=>Object.fromEntries(f.status().checks.map(c=>[c.name,c.status]));
  f.set('report.txt','revised');
  assert.deepEqual(states(),{report:'stale',login:'passed'});
  f.run(); f.set('shared.txt','change');
  assert.deepEqual(states(),{report:'stale',login:'stale'});
  f.run(); f.run('login');
  mkdirSync(f.file('SPECS/4.Constraints/standards'),{recursive:true});
  f.set('SPECS/4.Constraints/standards/rule.md','New standard');
  assert.deepEqual(states(),{report:'stale',login:'stale'});
  f.run(); f.run('login');
  f.set(f.intent.path,readFileSync(f.intent.path,'utf8')+'\nAdditional acceptance criterion\n');
  assert.deepEqual(states(),{report:'stale',login:'stale'});
  delete f.config.assurance; f.save();
  assert.equal(f.status().blocked,true);
});

test('failures and tampering do not expose raw output',t=>{
  const f=fixture(t,'console.log("private-canary"); if(require("fs").existsSync("fail"))process.exit(2)');
  assert.equal(f.run().status,'passed');
  const path=resolve(f.dir,'evidence/assurance/intent/report.json');
  const contents=readFileSync(path,'utf8');
  assert.doesNotMatch(contents,/private-canary/);
  writeFileSync(path,contents.replace('passed','failed'));
  assert.equal(f.status().checks.find(c=>c.name==='report').status,'unverified');
  f.set('fail','1');
  assert.equal(f.run().status,'failed');
  assert.equal(f.status().checks.find(c=>c.name==='report').status,'failed');
  assert.doesNotMatch(JSON.stringify(f.status()),/private-canary/);
});

test('older run retains original checks',t=>{
  const f=fixture(t),state=f.read();
  delete state.assurance;
  delete state.artefactContracts.assurance;
  writeFileSync(f.state,JSON.stringify(state));
  const before=readFileSync(f.state,'utf8');
  assert.equal(f.status().legacy,true);
  assert.equal(f.status().blocked,false);
  assert.ok(f.status().checks.every(x=>x.status==='unverified'));
  assert.equal(readFileSync(f.state,'utf8'),before);
  assert.throws(()=>completeDeliveryPhase(f.root,slug,'intent'),/missing|gate|artefact/i);
  assert.equal(declaredPass(f)().currentPhase,'plan');
});

test('CLI MCP and overview agree',{timeout:90000},async t=>{
  const f=fixture(t);f.run();f.run('login');f.set('report.txt','updated');
  const expected=cli(f.root,'status',slug);
  assert.deepEqual(readWorkItemView(f.root,slug).item.execution.assurance,expected);
  const client=new Client({name:'assurance-tests',version:'1.0.0'});
  let browser;
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('bin/ewai'),'mcp','--project',f.root]}));
    const result=await client.callTool({name:'ewai_read_work_item',arguments:{reference:'platform/'+slug}});
    assert.deepEqual(JSON.parse(result.content[0].text).view.item.execution.assurance,expected);
    const dashboard=await ensureDashboard(f.root);
    browser=await chromium.launch();
    const page=await browser.newPage();
    page.setDefaultTimeout(9000);
    await page.goto(dashboard.url);
    await page.locator('[data-open-item="platform/sales-report"]:visible').first().click();
    const panel=page.locator('[data-assurance]');
    for(const width of [390,768,1280]){
      await page.setViewportSize({width,height:900});
      await panel.getByText('Stale',{exact:true}).waitFor();
      assert.match(await panel.innerText(),/Run report again/i);
      const first=panel.locator('summary').first();
      await first.focus();await page.keyboard.press('Enter');
      assert.equal(await panel.locator('details[open]').count(),1);
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
      await page.keyboard.press('Enter');
    }
    assert.deepEqual(f.status(),expected);
  } finally {await browser?.close();await client.close();await stopDashboard(f.root);}
});

test('unavailable inputs cannot masquerade as a pass',t=>{
  const f=fixture(t);f.run();unlinkSync(f.file('report.txt'));
  assert.equal(f.status().checks.find(c=>c.name==='report').status,'inconclusive');
  assert.equal(f.status().blocked,true);
});

test('a replaced check cannot run under its old name',t=>{
  const f=fixture(t);
  assert.equal(f.run().confidence,'verified-locally');
  f.config.assurance.checks.report.args=['-e','process.exit(0)'];
  f.save();
  assert.equal(f.status().checks.find(c=>c.name==='report').status,'stale');
  assert.throws(()=>f.run(),/assurance-policy-changed/);
});

test('an input written by a successful command leaves no applicable pass',t=>{
  const f=fixture(t,'require("fs").writeFileSync("report.txt","changed")');
  assert.equal(f.run().status,'stale');
  assert.equal(f.status().blocked,true);
  const receipt=JSON.parse(readFileSync(resolve(f.dir,'evidence/assurance/intent/report.json')));
  assert.equal(receipt.status,'inconclusive');
});

test('a timed out execution cannot satisfy a check',t=>{
  const f=fixture(t,'setInterval(()=>{},1000)',100);
  assert.equal(f.run().status,'failed');
  assert.equal(f.status().blocked,true);
});

test('checks run in a fixed environment across changes of host language',t=>{
  const original=process.env.LANG;
  t.after(()=>{ if(original===undefined) delete process.env.LANG; else process.env.LANG=original; });
  process.env.LANG='test-language-one';
  const f=fixture(t,'process.exit(process.env.LANG==="C" && process.env.LC_ALL==="C" ? 0 : 1)');
  assert.equal(f.run().status,'passed');
  process.env.LANG='test-language-two';
  assert.equal(f.status().checks.find(c=>c.name==='report').status,'passed');
  assert.equal(f.run().status,'passed');
  process.env.LANG='test-language-one';
  assert.equal(f.run().status,'passed');
  assert.doesNotMatch(readFileSync(resolve(f.dir,'evidence/assurance/intent/report.json'),'utf8'),/test-language/);
});
