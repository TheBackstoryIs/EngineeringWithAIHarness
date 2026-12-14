import {randomUUID} from 'node:crypto';
import {existsSync,writeFileSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {projectPaths} from './paths.mjs';
import {isShared} from './coordination/client.mjs';
import {atomicRecord,readJson,requestHash,safePath,fail,closed,identifier} from './runtime/project-operation-files.mjs';
import {acquireIntentOwnership,assertIntentOwnership,releaseIntentOwnership} from './runtime/intent-ownership.mjs';
import {createIntent} from './intents.mjs';
import {workshop} from './workshop.mjs';
import {reviewCapacity,recordLearning} from './learning.mjs';
import {workshopAgent,runIteration} from './runtime/workshop-runner.mjs';
import {fastStatus} from './performance.mjs';
import {readDeliveryState} from './delivery.mjs';
import {estimateContextTokens} from './runtime/context-assembly.mjs';

const fileFor=root=>safePath(root,resolve(projectPaths(root).runtimeRoot,'working-modes.json'));
const modes=['Full','Fast','Workshop'];
function text(value,max=160){
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x08\x0b-\x1f]/.test(value))fail('invalid-text');
  return value.trim();
}
function read(root){
  const file=fileFor(root);
  if(!existsSync(file))return {mode:'Full',sessions:[],cards:[]};
  const {revision,...data}=readJson(root,file);
  if(requestHash(data)!==revision||!modes.includes(data.mode))fail('invalid-working-modes');
  return data;
}
export function preferFast(root,slug){
  if(!existsSync(resolve(projectPaths(root).runtimeRoot,'working-modes.json'))||isShared(root))return false;
  const data=read(root);
  return (data.cards.find(c=>c.slug===slug)?.override??data.mode)!=='Full';
}
export function performanceSummary(rows){
  const total=k=>rows.length&&rows.every(r=>Number.isSafeInteger(r[k]))?rows.reduce((n,r)=>n+r[k],0):null;
  const currency=rows[0]?.currency;
  const cost=currency&&rows.every(r=>r.currency===currency)?total('costMinor'):null;
  return {currency:cost===null?null:currency,costMinor:cost===null?null:cost/rows.length,tokens:total('totalTokens'),minutes:total('reviewMinutes')};
}
function performanceReport(root){
  const report=reviewCapacity(root);
  const row=report.accepted[0]??report.waiting[0];
  let estimate=null;
  if(row){
    const state=readDeliveryState(root,row.slug);
    const measure=value=>estimateContextTokens(JSON.stringify(value)).estimatedTokens;
    estimate={slug:row.slug,full:measure(state),fast:measure(fastStatus(state))};
  }
  return {...report,summary:performanceSummary(report.accepted),estimate};
}
function lane(value){
  if(![0,1,2,3].includes(value))fail('invalid-column');
  return value;
}
const id=()=>randomUUID().slice(0,12);
function session(data,name){
  const entry={id:id(),name:text(name)};
  data.sessions.push(entry);
  return entry;
}
function move(data,card,input){
  const column=lane(input.lane);
  const others=data.cards.filter(c=>c!==card&&c.session===card.session&&c.lane===column).sort((a,b)=>a.rank-b.rank);
  const n=input.position??others.length;
  if(!Number.isInteger(n)||n<0||n>others.length)fail('invalid-position');
  card.lane=column;
  others.splice(n,0,card);
  others.forEach((item,i)=>item.rank=i);
}
function evidence(root,slug){
  return workshop(root,slug,{action:'show'});
}
export async function workingModes(root,input={action:'read'}){
  if(isShared(root))fail('local-project-required');
  const file=fileFor(root),lock=safePath(root,file+'.lock');
  const action=input?.action;
  if(action==='performance')return performanceReport(root);
  if(action==='effort'){
    if(typeof input.run!=='string'||!input.run)fail('stale-delivery');
    recordLearning(root,identifier(input.slug),{...input.entry,action:'effort'},input.run);
    return performanceReport(root);
  }
  const view=data=>({...data,revision:requestHash(data),agent:workshopAgent()});
  if(action==='read')return view(read(root));
  if(action==='settings'){
    const data=read(root);
    return {mode:data.mode,revision:requestHash(data)};
  }
  if(action==='examples')return evidence(root,identifier(input.slug));
  let ownership;
  try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})}
  catch(error){if(error.code==='EEXIST')fail('workshop-busy');throw error}
  try{
    const data=read(root);
    if(input.revision!==requestHash(data))fail('stale-workshop');
    if(action==='mode'){
      if(!modes.includes(input.mode))fail('invalid-mode');
      data.mode=input.mode;
    }else if(action==='session'){
      session(data,input.name);
    }else if(action==='add'){
      const group=input.session?data.sessions.find(x=>x.id===input.session):data.sessions[0]??session(data,'Workshop');
      if(!group)fail('unknown-workshop');
      if(Buffer.byteLength(JSON.stringify(data,null,2))>1870000)fail('workshop-storage-limit');
      const name=text(input.name);
      if(/[\n<>]/.test(name))fail('invalid-idea');
      const slug=(name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,54).replace(/^-|-$/g,'')||'idea')+'-'+id();
      const card={name,session:group.id,slug,override:'Fast',lane:0,rank:data.cards.length,notes:'',versions:[],pick:0};
      const path='3.Evidence/prototypes/workshops/'+slug+'/session.json';
      createIntent(root,{slug,domain:'workshop',title:name,details:{problem:name,evidence:[path,path.replace('session.json','handoff.json')]}});
      workshop(root,slug,{action:'start',question:name});
      data.cards.push(card);
    }else{
      const card=data.cards.find(c=>c.slug===identifier(input.slug));
      if(!card)fail('unknown-idea');
      if(['run','full'].includes(action)){
        ownership=acquireIntentOwnership(root,'workshop/'+card.slug,{ownerId:'workshop-'+randomUUID(),durationMs:720000});
        if(existsSync(resolve(projectPaths(root).buildRoot,card.slug,'delivery-state.json')))fail('delivery-already-started');
      }
      if(action==='move')move(data,card,input);
      else if(action==='notes')card.notes=input.notes===''?'':text(input.notes,2000);
      else if(action==='override'){
        if(![null,'Full','Fast'].includes(input.mode))fail('invalid-mode');
        card.override=input.mode;
      }else if(action==='pick'){
        if(!Number.isInteger(input.pick)||!card.versions[input.pick])fail('invalid-version');
        card.pick=input.pick;
      }else if(action==='run'){
        closed(input,['action','slug','instruction','revision']);
        if(card.override==='Full')fail('select-fast-first');
        if(!existsSync(safePath(root,resolve(projectPaths(root).specsRoot,'2.Purpose/intents/workshop',card.slug+'.md'))))fail('missing-intent');
        if(Buffer.byteLength(JSON.stringify(data,null,2))>1860000)fail('workshop-storage-limit');
        const result=await runIteration(root,card,text(input.instruction,2000));
        assertIntentOwnership(root,ownership);
        if(isShared(root)||existsSync(resolve(projectPaths(root).buildRoot,card.slug,'delivery-state.json')))fail('delivery-changed');
        if(requestHash(read(root))!==input.revision)fail('workspace-changed');
        card.pick=card.versions.push(result)-1;
      }else if(action==='example'){
        if(!['try','replay','question','park','keep','reject'].includes(input.example?.action))fail('invalid-example');
        const example=workshop(root,card.slug,input.example);
        return {...view(data),example};
      }else if(action==='full'){
        const record=evidence(root,card.slug);
        if(card.lane!==2||input.exampleRevision!==record.revision||record.examples.at(-1)?.decision==='pending'||
          (!card.versions.length&&!record.examples.some(x=>x.decision==='keep')))fail('review-idea-first');
        const handoff={intent:'workshop/'+card.slug,notes:card.notes,iteration:card.versions[card.pick]??null,
          examples:record.examples.filter(x=>x.decision==='keep'),questions:record.questions};
        atomicRecord(root,resolve(projectPaths(root).specsRoot,'3.Evidence/prototypes/workshops',card.slug,'handoff.json'),handoff);
        card.override='Full';
        data.mode='Full';
      }else fail('unknown-action');
    }
    const revision=requestHash(data);
    if(Buffer.byteLength(JSON.stringify({...data,revision},null,2))>1900000)fail('workshop-storage-limit');
    atomicRecord(root,file,{...data,revision});
    return view(data);
  }finally{
    try{if(ownership)releaseIntentOwnership(root,ownership)}finally{unlinkSync(lock)}
  }
}
