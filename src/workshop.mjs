import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, rmSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { projectPaths } from './paths.mjs';
import { createIntent } from './intents.mjs';
import { isShared } from './coordination/client.mjs';
import { atomicRecord, closed, fail, identifier, readBytes, readJson, requestHash, safePath } from './runtime/project-operation-files.mjs';

function line(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 400 || /[\x00-\x1f<>]/.test(value)) fail('invalid-workshop-text');
  return value.trim();
}

// This deliberately small interpreter accepts data only. A replay never
// evaluates supplied code, loads a plug-in or opens a project connection.
function check(example) {
  const { sample, rule, expected } = example;
  if (rule === undefined && sample === undefined && expected === undefined) return {result:'proposed'};
  closed(rule, ['field','equals','yes','no']);
  const scalar = v => typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' && line(v) === v);
  if (!sample || typeof sample !== 'object' || Array.isArray(sample) || Object.keys(sample).length > 16 ||
      !Object.keys(sample).every(k => /^[a-z][a-z0-9_]{0,39}$/i.test(k)) ||
      line(rule.field)!==rule.field || !Object.hasOwn(sample, rule.field) ||
      ![...Object.values(sample),rule.equals,rule.yes,rule.no,expected].every(scalar)) fail('invalid-workshop-example');
  const actual = sample[rule.field] === rule.equals ? rule.yes : rule.no;
  return {actual, result:actual === expected ? 'passed' : 'failed'};
}

function behaviour(e) {
  return ['Given '+line(e.given),'When '+line(e.when),'Then '+line(e.then)].join('\n');
}

function summary(state) {
  const kept = state.examples.filter(e=>e.decision==='keep');
  const notes = ['# Workshop · '+line(state.question),'Discovery only. Replays check a sample rule. Product acceptance remains open.'];
  for (const e of state.examples) {
    const decision = e.decision === 'keep' ? behaviour(e) : behaviour(e).replaceAll('\n',' · ');
    notes.push('## Attempt '+e.id+' · '+e.decision+' · '+check(e).result,
      e.decision === 'keep' ? decision : 'Alternative · '+decision,'Reason · '+line(e.reason));
  }
  notes.push('## Open decisions',...state.questions.map(q=>'- '+line(q.owner)+' · '+line(q.text)));
  return {kept, markdown:notes.join('\n\n')+'\n'};
}

export function workshop(root, id, input) {
  identifier(id);
  const {specsRoot} = projectPaths(root);
  const dir = safePath(root,resolve(specsRoot,'3.Evidence/prototypes/workshops',id));
  const file = resolve(dir,'session.json'), note = resolve(dir,'notes.md');
  const path = relative(root,note).replaceAll('\\','/');
  const {action,revision} = input;
  const readOnly = action==='show' || action==='replay';
  if (isShared(root)) fail('use-local-workshop');
  const lock = resolve(dir,'.saving');
  if (!readOnly) {
    mkdirSync(dir,{recursive:true,mode:0o700});
    writeFileSync(safePath(root,lock),'',{flag:'wx',mode:0o600});
  }
  try {
    let state;
    if (action === 'start') {
      closed(input,['action','question']);
      if (existsSync(file)) fail('workshop-exists');
      state = {schema:'ewai.workshop/v1',id,question:line(input.question),examples:[],questions:[],phase:'open'};
    } else {
      const {digest,...record}=readJson(root,file);
      if (digest!==requestHash(record) || record.id!==id || record.schema!=='ewai.workshop/v1') fail('damaged-workshop');
      state=record;
      if (action==='show') return {revision:digest,...state,path:state.phase==='open'?null:path};
      const last=state.examples.at(-1);
      if (action==='replay') {
        const e=input.id===undefined ? last : state.examples.find(e=>e.id===input.id);
        if (!e) fail('unknown-example');
        return {revision:digest,id:e.id,...check(e)};
      }
      if (revision!==digest) fail('stale-workshop');
      const allowed=(...fields)=>closed(input,['action','revision',...fields]);
      if (action==='promote') {
        allowed('slug','domain','confirm');
        if (input.confirm!==true) fail('confirmation-required');
        const {kept,markdown}=summary(state);
        if (state.phase!=='wrapped' || !kept.length || readBytes(root,note).toString()!==markdown) fail('review-workshop-first');
        if (kept.some(e=>check(e).result==='failed')) fail('failed-example');
        const draft=createIntent(root,{slug:identifier(input.slug),domain:identifier(input.domain),title:line(state.question),
          details:{problem:state.question,desiredOutcome:'Review the selected workshop behaviours.',
            acceptanceCriteria:kept.map(e=>behaviour(e).replaceAll('\n',' · ')),
            openDecisions:state.questions.map(q=>q.owner+' · '+q.text), evidence:[path],
            constraints:['Workshop examples are proposals. Confirm intent and verify independently.']}});
        state.draft=relative(root,draft.path);
        state.phase='promoted';
      } else {
        if (state.phase!=='open') fail('closed-workshop');
        if (action==='try') {
          allowed('given','when','then','sample','rule','expected');
          if (state.examples.length>=100) fail('workshop-limit');
          if (last?.decision==='pending') fail('decide-or-park-attempt');
          const {given,when,then,sample,rule,expected}=input;
          const e={id:state.examples.length+1,decision:'pending',given:line(given),when:line(when),then:line(then)};
          if (sample!==undefined || rule!==undefined || expected!==undefined) Object.assign(e,{sample,rule,expected});
          if (Buffer.byteLength(JSON.stringify(e))>7000) fail('workshop-limit');
          check(e);
          state.examples.push(e);
        } else if (['keep','park','reject'].includes(action)) {
          allowed('reason');
          if (last?.decision!=='pending') fail('no-pending-example');
          if (action==='keep' && check(last).result==='failed') fail('failed-example');
          last.decision=action;
          last.reason=line(input.reason);
        } else if (action==='question') {
          allowed('text','owner');
          if (state.questions.length>=100) fail('workshop-limit');
          state.questions.push({text:line(input.text),owner:line(input.owner)});
        } else if (action==='wrap') {
          allowed();
          if (last?.decision==='pending') fail('decide-or-park-attempt');
          const {markdown}=summary(state);
          if (Buffer.byteLength(markdown)>256*1024) fail('workshop-limit');
          if (existsSync(note)) {
            if (readBytes(root,note).toString()!==markdown) fail('workshop-notes-changed');
          } else writeFileSync(safePath(root,note),markdown,{flag:'wx',mode:0o600});
          state.phase='wrapped';
        } else fail('invalid-workshop-action');
      }
    }
    const digest=requestHash(state);
    if (Buffer.byteLength(JSON.stringify(state,null,2))>1500000) fail('workshop-limit');
    atomicRecord(root,file,{...state,digest});
    const last=state.examples.at(-1);
    return {revision:digest,phase:state.phase,attempt:last?.id,decision:last?.decision,
      ...(last ? check(last) : {}),path:state.phase==='open'?null:path,draft:state.draft};
  } finally {
    if (!readOnly) unlinkSync(lock);
  }
}

// One disposable scratch directory for the lifetime of a live workshop.
// A stale facilitator must explicitly reload. Promotion always uses record
// with a reviewed revision and explicit confirmation outside the loop.
export async function workshopSession(root,id) {
  identifier(id);
  const scratch=mkdtempSync(resolve(tmpdir(),'ewai-workshop-'));
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
  let revision;
  try {
    console.log(JSON.stringify({scratch,id}));
    for await (const line of lines) {
      try {
        if (line.length>16000) fail('workshop-limit');
        const input=JSON.parse(line);
        if (!['show','start','try','park','keep','reject','question','replay','wrap'].includes(input.action))
          fail('invalid-workshop-action');
        if (!['start','show','replay'].includes(input.action)) input.revision ??= revision;
        const result=workshop(root,id,input);
        if (input.action!=='replay') revision=result.revision;
        console.log(JSON.stringify(result));
      } catch (error) {
        console.log(JSON.stringify({error:error.code??'invalid-input'}));
      }
    }
  } finally {
    rmSync(scratch,{recursive:true,force:true});
  }
}
