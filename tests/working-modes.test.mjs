import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { initProject } from '../src/project.mjs';
import { createIntent } from '../src/intents.mjs';
import { beginDelivery } from '../src/delivery.mjs';

const cli = resolve('bin/ewai');
import {realpathSync,readdirSync,existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {ensureDashboard, stopDashboard} from '../src/runtime/dashboard.mjs';
import {workingModes, preferFast, performanceSummary} from '../src/working-modes.mjs';

function fixture(t,withDashboard=false){
  const root=realpathSync(mkdtempSync(resolve(tmpdir(),'ewai-modes-')));
  initProject(root,{name:'Mode test'});
  if(!withDashboard)t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
test('working mode persistence',async t=>{
  const root=fixture(t), other=fixture(t);
  const initial=await workingModes(root);
  assert.equal(initial.mode,'Full');
  const changed=await workingModes(root,{action:'mode',mode:'Workshop',revision:initial.revision});
  assert.equal(preferFast(root),true);
  assert.equal(preferFast(other),false);
  await assert.rejects(workingModes(root,{action:'mode',mode:'Full',revision:initial.revision}),/stale/);
  assert.equal((await workingModes(root)).revision,changed.revision);
  await assert.rejects(workingModes(root,{action:'mode',mode:'Other',revision:changed.revision}));
});
test('assistant preference',async t=>{
  const root=fixture(t);
  createIntent(root,{slug:'demo',domain:'platform',title:'Demo'});
  beginDelivery(root,'demo',{tool:'codex'});
  await workingModes(root,{action:'mode',mode:'Fast',revision:(await workingModes(root)).revision});
  const status=(...args)=>JSON.parse(execFileSync(process.execPath,[cli,'delivery','status','demo','--project',root,'--json',...args]));
  assert.equal(status().schema,'ewai.fast-status/v1');
  assert.ok(status('--full').phases);
  const client=new Client({name:'modes',version:'1.0.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[cli,'mcp','--project',root],stderr:'pipe'}));
  t.after(()=>client.close());
  const ask=async args=>(await client.callTool({name:'ewai_delivery_status',arguments:{slug:'demo',...args}})).structuredContent;
  assert.equal((await ask({})).schema,'ewai.fast-status/v1');
  assert.ok((await ask({fast:false})).phases);
});
test('performance dashboard',()=>{
  const rows=[{costMinor:125,currency:'GBP',totalTokens:400,reviewMinutes:5},{costMinor:225,currency:'GBP',totalTokens:600,reviewMinutes:7}];
  assert.deepEqual(performanceSummary(rows),{costMinor:175,currency:'GBP',tokens:1000,minutes:12});
  assert.equal(performanceSummary([...rows,{}]).tokens,null);
  assert.equal(performanceSummary([]).minutes,null);
  assert.equal(performanceSummary([...rows,{currency:'EUR',costMinor:12}]).costMinor,null);
});
test('workshop dashboard journey',async t=>{
  const root=fixture(t,true);
  let browser;
  t.after(async()=>{
    try{await browser?.close()}finally{
      await stopDashboard(root);
      rmSync(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const bin=resolve(root,'test-bin');mkdirSync(bin);
  writeFileSync(resolve(bin,'codex'),'#!/usr/bin/env node\n'+
    'const fs=require("node:fs");const prompt=fs.readFileSync(0,"utf8");fs.appendFileSync("trial.txt",prompt+"\\n");console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Changed trial file"}}))',{mode:0o755});
  const env=process.env;
  let server;
  try{
    process.env={...env,EWAI_WORKSHOP_AGENT:'codex',PATH:bin+':'+env.PATH};
    server=await ensureDashboard(root,{timeout:15000,home:resolve(root,'home'),premiumCheck:Promise.resolve({access:'unavailable',installed:false,verified:false})});
  }finally{process.env=env}
  const foreign=await fetch(new URL("/api/working-modes",server.url),{method:'POST',headers:{origin:'https://example.org','content-type':'application/json'},body:'{}'});
  assert.equal(foreign.status,403);
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  // Delay real writes so a fast browser cannot mask an unfinished save.
  await page.route('**/api/working-modes',async route=>{
    if(['pick','notes'].includes(route.request().postDataJSON().action)){
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    await route.continue();
  });
  const ready=()=>page.waitForFunction(()=>!document.querySelector('#workingView').inert);
  await page.goto(server.url);
  await page.selectOption('#projectMode','Workshop');
  await page.fill('#idea','Revision list');await page.press('#idea','Enter');
  await page.getByText('Revision list',{exact:true}).first().waitFor();
  await page.fill('#idea','Offline view');await page.press('#idea','Enter');
  const cards=page.locator('#ideas article');
  await cards.nth(1).locator('.grip').dragTo(cards.first(),{targetPosition:{x:15,y:10}});
  await page.waitForFunction(()=>document.querySelector('.cardName')?.textContent==='Offline view');
  await page.reload();
  await page.locator('#ideas article').first().waitFor();
  assert.equal(await cards.first().locator('.cardName').textContent(),'Offline view');
  await cards.first().locator('.grip').press('ArrowDown');
  await page.waitForFunction(()=>document.querySelector('.cardName')?.textContent==='Revision list');
  assert.equal(await page.locator('#ideas select').count(),0);
  for(const width of [1440,768,390]){
    await page.setViewportSize({width,height:960});
    assert.ok(await page.locator('#workingView').evaluate(e=>e.scrollWidth<=e.clientWidth));
    if(process.env.EWAI_MODE_SHOTS)await page.screenshot({path:resolve(process.env.EWAI_MODE_SHOTS,width+'.png')});
  }
  await cards.first().locator('.tryFast').click();
  for(const prompt of ['Show changes','Add dates']){
    await page.fill('#prompt',prompt);await page.click('#run');
    await page.waitForFunction(p=>document.querySelector('#version option:last-child')?.textContent.includes(p),prompt);
  }
  assert.match(readFileSync(resolve(root,'trial.txt'),'utf8'),/Add dates/);
  await page.selectOption('#version','0');
  await ready();
  assert.equal(await page.inputValue('#version'),'0');
  await page.fill('#notes','Keep first version');await page.click('#saveNotes');
  await page.getByText('Notes saved.',{exact:true}).waitFor();
  await ready();
  await page.selectOption('#state','2');
  await ready();
  await page.click('#handoff');
  await page.click('#promote');
  await page.waitForFunction(()=>document.querySelector('#projectMode').value==='Full');
  const data=await workingModes(root);
  assert.equal(data.cards.length,2);
  const selected=data.cards.find(c=>c.name==='Revision list');
  assert.equal(selected.pick,0);
  assert.equal(selected.lane,2);
  const handoff=JSON.parse(readFileSync(resolve(root,'SPECS/3.Evidence/prototypes/workshops',selected.slug,'handoff.json')));
  assert.equal(handoff.notes,'Keep first version');
  assert.equal(handoff.iteration.instruction,'Show changes');
  assert.equal(readdirSync(resolve(root,'SPECS/2.Purpose/intents/workshop')).filter(f=>f.endsWith('.md')).length,2);
  assert.deepEqual(errors,[]);
});

test('workshop defaults follow the card and Full can find handoff evidence without dashboard preferences',async t=>{
  const root=fixture(t);
  let data=await workingModes(root);
  const change=async input=>data=await workingModes(root,{revision:data.revision,...input});
  await change({action:'add',name:'Shared history'});
  const {slug}=data.cards[0];
  assert.equal(preferFast(root,slug),true);
  const examples=()=>workingModes(root,{action:'examples',slug});
  const example=async input=>change({action:'example',slug,example:{revision:(await examples()).revision,...input}});
  await example({action:'try',given:'A user',when:'Opening history',then:'See dates'});
  await example({action:'keep',reason:'Useful'});
  await change({action:'move',slug,lane:2});
  await change({action:'notes',slug,notes:'Keep the dates'});
  await change({action:'full',slug,exampleRevision:(await examples()).revision});
  const intent=readFileSync(resolve(root,'SPECS/2.Purpose/intents/workshop',slug+'.md'),'utf8');
  const link='3.Evidence/prototypes/workshops/'+slug+'/handoff.json';
  assert.ok(intent.includes(link));
  assert.equal(JSON.parse(readFileSync(resolve(root,'SPECS',link))).notes,'Keep the dates');
  assert.equal(preferFast(root,slug),false);
});

test('effort from an earlier delivery cannot be attributed to the replacement run',async t=>{
  const root=fixture(t),slug='effort';
  createIntent(root,{slug,title:'Effort'});beginDelivery(root,slug,{tool:'codex'});
  const effort={action:'effort',slug,entry:{id:'reading',inputTokens:4}};
  await assert.rejects(workingModes(root,{...effort,run:'obsolete'}),/stale/);
  await assert.rejects(workingModes(root,effort),/stale/);
});

test('Fast owns the intent while a provider runs and releases it after completion',async t=>{
  const root=fixture(t);
  const saved=process.env;
  t.after(()=>{process.env=saved});
  const bin=resolve(root,'bin');mkdirSync(bin);
  writeFileSync(resolve(bin,'codex'),'#!/usr/bin/env node\n'+
    'const fs=require("node:fs");fs.writeFileSync("started","");setTimeout(()=>console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Response"}})),1500)',{mode:0o755});
  process.env={...saved,PATH:bin+':'+saved.PATH,EWAI_WORKSHOP_AGENT:'codex'};
  const data=await workingModes(root,{action:'add',name:'Concurrent',revision:(await workingModes(root)).revision});
  const slug=data.cards[0].slug;
  const pending=workingModes(root,{action:'run',slug,revision:data.revision,instruction:'Try a change'});
  try{
    for(let i=0;i<100&&!existsSync(resolve(root,'started'));i++)await new Promise(done=>setTimeout(done,30));
    assert.ok(existsSync(resolve(root,'started')));
    assert.throws(()=>beginDelivery(root,slug,{tool:'codex'}),/intent-ownership-conflict/);
  }finally{await pending}
  beginDelivery(root,slug,{tool:'codex'});
  await assert.rejects(workingModes(root,{action:'run',slug,revision:(await workingModes(root)).revision,instruction:'Again'}),/delivery-already-started/);
});

test('Performance resets the entire effort form together and records against the selected delivery',async t=>{
  const root=fixture(t,true);
  let browser;
  t.after(async()=>{
    try{await browser?.close()}finally{
      await stopDashboard(root);
      rmSync(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  for(const slug of ['first','second']){
    createIntent(root,{slug,title:slug});
    beginDelivery(root,slug,{tool:'codex'});
    // Disposable fixture with two deliveries at the review boundary.
    const path=resolve(root,'SPECS/6.Build',slug,'delivery-state.json');
    const state=JSON.parse(readFileSync(path));
    state.currentPhase='manual-qa';state.status='paused-awaiting-manual-qa';
    writeFileSync(path,JSON.stringify(state));
  }
  const server=await ensureDashboard(root,{timeout:15000,home:resolve(root,'home'),premiumCheck:Promise.resolve({access:'unavailable',installed:false,verified:false})});
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(10000);
  await page.goto(server.url);
  await page.click('[data-view=performance]');await page.click('#record');
  await page.selectOption('#effortSlug','second');
  await page.fill('#effort [name=inputTokens]','123');
  await page.click('[data-view=board]');await page.click('[data-view=performance]');
  await page.click('#record');
  assert.equal(await page.inputValue('#effort [name=inputTokens]'),'');
  await page.selectOption('#effortSlug','second');
  await page.fill('#effort [name=inputTokens]','200');
  await page.fill('#effort [name=outputTokens]','70');
  await page.click('#effort button');
  await page.getByText('Effort saved.',{exact:true}).waitFor();
  await page.click('#waiting');
  const report=await workingModes(root,{action:'performance'});
  assert.equal(report.waiting.find(x=>x.slug==='second').totalTokens,270);
  assert.equal(report.waiting.find(x=>x.slug==='first').totalTokens,null);
  assert.ok(report.estimate.full>0);
  for(const width of [1440,768,390]){
    await page.setViewportSize({width,height:960});
    if(process.env.EWAI_MODE_SHOTS)await page.screenshot({path:resolve(process.env.EWAI_MODE_SHOTS,'performance-'+width+'.png')});
    assert.ok(await page.locator('#workingView').evaluate(e=>e.scrollWidth<=e.clientWidth));
    if(width===390)await page.click('#sidebarOpen');
    const icons=page.locator('.sidebar-icon:not(.live-dot) svg:visible');
    assert.equal(await icons.count(),width===390?7:8);
    assert.ok(await icons.evaluateAll(items=>items.every(icon=>icon.getBBox().width>0&&icon.getBoundingClientRect().width===18)));
  }
});
