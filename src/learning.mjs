import {existsSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {projectPaths} from './paths.mjs';
import {deliveryPaths} from './delivery-documents.mjs';
import {learningReceipt,runAssuranceCheck} from './assurance.mjs';
import {withIntentMutation,assertIntentMutation} from './runtime/intent-ownership.mjs';
import {atomicRecord,closed,fail,identifier,readJson,requestHash,safePath} from './runtime/project-operation-files.mjs';

function text(value,field) {
  if (typeof value!=='string'||!value.trim()||value.length>500||/[\x00-\x1f]/.test(value)) fail('invalid-'+field);
  return value.trim();
}

function workspace(root,slug) {
  const paths=deliveryPaths(root,slug);
  const state=readJson(root,paths.statePath);
  if (state.slug!==slug || !state.runs?.[0]) fail('invalid-learning-state');
  const dir=safePath(root,resolve(paths.deliveryRoot,'evidence/learning'));
  return {state,dir,run:state.runs[0]};
}

function load(root,file,slug,run) {
  safePath(root,file);
  if (!existsSync(file)) return null;
  const {digest,...data}=readJson(root,file);
  if (data.slug!==slug || data.run!==run || requestHash(data)!==digest) fail('invalid-learning-record');
  return data;
}

function lessonFile(dir,id) {
  return resolve(dir,'lessons',identifier(id)+'.json');
}

export function readLesson(root,slug,id) {
  const {dir,run}=workspace(root,slug);
  const lesson=load(root,lessonFile(dir,id),slug,run);
  if (lesson?.id!==id) fail('lesson-unavailable');
  return lesson;
}

export function replayLesson(root,slug,id,target,confirmed) {
  const lesson=readLesson(root,slug,id);
  if (lesson.status!=='adopted' || !lesson.reviewer || !lesson.repair) fail('lesson-review-required');
  const {state}=workspace(root,target);
  if (state.currentPhase!==lesson.failure.phase) fail('lesson-scope-changed');
  return runAssuranceCheck(root,target,lesson.failure.name,{
    confirmed,expectedPhase:lesson.failure.phase,expectedDefinition:lesson.repair.inputs.definition
  });
}

const measures=['reviewMinutes','reworkMinutes','costMinor','inputTokens','outputTokens'];
function updateEffort(data,input) {
  closed(input,['action','id','currency',...measures]);
  const entry={id:identifier(input.id)};
  for (const key of measures) {
    if (input[key]===undefined) continue;
    if (!Number.isSafeInteger(input[key]) || input[key]<0 || input[key]>1e12) fail('invalid-effort');
    entry[key]=input[key];
  }
  if (Object.keys(entry).length===1) fail('missing-effort');
  if (entry.costMinor!==undefined) {
    if (typeof input.currency!=='string'||!/^[A-Z]{3}$/.test(input.currency) ||
        (data.currency && data.currency!==input.currency)) fail('invalid-currency');
    data.currency=entry.currency=input.currency;
  } else if (input.currency!==undefined) fail('unexpected-currency');
  const previous=data.entries.find(e=>e.id===entry.id);
  if (previous) {
    if (requestHash(previous)!==requestHash(entry)) fail('effort-conflict');
    return;
  }
  if (data.entries.length>=1000) fail('effort-limit');
  data.entries.push(entry);
}

export function recordLearning(root,slug,input,expectedRun) {
  deliveryPaths(root,slug);
  return withIntentMutation(root,slug,{action:'record-validation',input:{learning:input}},()=>{
    const {state,dir,run}=workspace(root,slug);
    if(expectedRun!==undefined&&expectedRun!==run)fail('stale-delivery');
    const save=(file,value,exclusive=false)=>{
      assertIntentMutation(root,state.intent.id);
      atomicRecord(root,file,{...value,digest:requestHash(value)},exclusive);
      return value;
    };
    const at=new Date().toISOString();
    if (input.action==='propose') {
      closed(input,['action','id','lesson','check','owner']);
      const file=lessonFile(dir,input.id);
      if (existsSync(file)) fail('lesson-exists');
      const failure=learningReceipt(root,state,input.check,'failed');
      return save(file,{slug,run,id:input.id,status:'proposed',lesson:text(input.lesson,'lesson'),
        owner:text(input.owner,'owner'),proposedAt:at,failure},true);
    }
    if (input.action==='adopt' || input.action==='reject') {
      closed(input,['action','id','reviewer']);
      const reviewer=text(input.reviewer,'reviewer');
      const proposal=readLesson(root,slug,input.id);
      if (proposal.status!=='proposed') fail('lesson-already-reviewed');
      const file=lessonFile(dir,input.id);
      const review={...proposal,reviewer,reviewedAt:at};
      if (input.action==='reject') return save(file,{...review,status:'rejected'});
      const {failure}=proposal;
      const repair=learningReceipt(root,state,failure.name,'passed');
      const {inputs:before,...original}=failure.inputs;
      const {inputs:after,...current}=repair.inputs;
      if (before===after || requestHash(original)!==requestHash(current) || failure.attempt===repair.attempt)
        fail('lesson-scope-or-inputs-unchanged');
      return save(file,{...review,status:'adopted',repair});
    }
    const file=resolve(dir,'capacity.json');
    const data=load(root,file,slug,run)??{slug,run,entries:[]};
    if (input.action==='assign') {
      closed(input,['action','owner']);
      data.owner=text(input.owner,'owner');
    } else if (input.action==='effort') updateEffort(data,input);
    else fail('invalid-learning-action');
    return save(file,data);
  });
}

function duration(start,end) {
  const ms=end-Date.parse(start);
  return Number.isFinite(ms)&&ms>=0?ms:null;
}

export function reviewCapacity(root,owner='',now=Date.now()) {
  const base=safePath(root,projectPaths(root).buildRoot);
  const report={waiting:[],accepted:[],unavailable:[]};
  const names=readdirSync(base,{withFileTypes:true});
  if (names.length>5000) fail('capacity-limit');
  for (const item of names) {
    const slug=item.name;
    if (!item.isDirectory()||!existsSync(resolve(base,slug,'delivery-state.json'))) continue;
    try {
      const {state,dir,run}=workspace(root,slug);
      const gate=state.humanGates?.find(g=>g.id==='manual-qa');
      const accepted=gate?.status==='approved' && Boolean(gate.approvedBy && gate.approvedAt);
      if (!accepted && !(state.currentPhase==='manual-qa' && state.status==='paused-awaiting-manual-qa')) continue;
      const data=load(root,resolve(dir,'capacity.json'),slug,run)??{entries:[]};
      const assigned=data.owner??null;
      if (owner && assigned!==owner) continue;
      const end=accepted?Date.parse(gate.approvedAt):now;
      const row={slug,run,owner:assigned,acceptedBy:accepted?gate.approvedBy:null,
        waitMs:duration(gate.startedAt,end),elapsedMs:duration(state.startedAt,end),currency:data.currency??null};
      for (const key of measures) {
        const values=data.entries.map(entry=>entry[key]);
        row[key]=values.length && values.every(Number.isSafeInteger)?values.reduce((a,b)=>a+b,0):null;
      }
      row.totalTokens=row.inputTokens===null || row.outputTokens===null ? null : row.inputTokens+row.outputTokens;
      report[accepted?'accepted':'waiting'].push(row);
    } catch { report.unavailable.push(slug); }
  }
  report.waiting.sort((a,b)=>(b.waitMs??-1)-(a.waitMs??-1));
  return report;
}
