import {verify,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {projectPaths} from './paths.mjs';
import {deliveryPaths} from './delivery-documents.mjs';
import {preparePersonaTestScenarioBrief,readPersonaTestScenarioWorkspace} from './test-scenarios.mjs';
import {verifier} from './governance.mjs';
import {withIntentMutation,assertIntentMutation} from './runtime/intent-ownership.mjs';
import {atomicRecord,closed,fail,hash,identifier,localPath,readBytes,readJson,requestHash,within} from './runtime/project-operation-files.mjs';

function text(value,label) {
  if (typeof value!=='string'||!value.trim()||value.length>500||/[\x00-\x1f]/.test(value)) fail('invalid-'+label);
  return value.trim();
}
function notes(root,source) {
  const path=resolve(root,localPath(source));
  if (!source.endsWith('.md')||!within(resolve(projectPaths(root).specsRoot,'3.Evidence/prototypes'),path))
    fail('invalid-prototype-source');
  return readBytes(root,path,128*1024);
}

// A deliberately narrow notes format. Ignore code fences and indented blocks.
// Only three plain lines are stored, never the document or its executable assets.
function extract(bytes) {
  const lines=bytes.toString('utf8').split(/\r?\n/);
  const candidates=[];
  let fence=null;
  for (let i=0;i<lines.length;i++) {
    const marker=lines[i].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0]===fence[0] && marker[1].length>=fence.length && !marker[2].trim()) fence=null;
      continue;
    }
    if (marker) { fence=marker[1]; continue; }
    const given=lines[i].match(/^Given +(.+)$/i);
    const when=lines[i+1]?.match(/^When +(.+)$/i);
    const then=lines[i+2]?.match(/^Then +(.+)$/i);
    if (!given||!when||!then) continue;
    if (candidates.length>=100) fail('prototype-limit');
    candidates.push({line:i+1,given:text(given[1],'given'),when:text(when[1],'when'),then:text(then[1],'then')});
    i+=2;
  }
  if (!candidates.length) fail('no-prototype-examples');
  return candidates;
}

function packFor(root,slug) {
  const pack=readPersonaTestScenarioWorkspace(root,slug);
  if (pack.status!=='recorded') fail('experiment-stale');
  return pack;
}

function freeze(root,base,input) {
  closed(input,['action','id','owner','publicKey','suite','clause','replacement']);
  verifier(input.publicKey);
  if (typeof input.suite!=='string'||!/^[a-f0-9]{64}$/.test(input.suite)) fail('invalid-suite-digest');
  const pack=packFor(root,base.slug);
  const sources=preparePersonaTestScenarioBrief(root,base.slug).authoritativeSources.filter(s=>s.kind==='intent-acceptance' && s.id===input.clause);
  const accepted=pack.scenarios.filter(s=>s.status==='accepted');
  if (sources.length!==1 || !accepted.some(s=>s.sourceRefs.includes(input.clause))) fail('uncovered-clause');
  const original=sources[0].excerpt;
  const replacement=text(input.replacement,'replacement');
  if (original.length>=500 || original.replace(/^\[AC-\d+\]\s*/i,'')===replacement || original===replacement)
    fail('invalid-mutation');
  const cases=accepted.map(({id,preconditions,actions,expectedResults})=>({id,preconditions,actions,expectedResults}));
  const request={...base,kind:'mutation',owner:text(input.owner,'owner'),publicKey:input.publicKey,
    suite:input.suite,clause:input.clause,original,replacement,cases,pack:pack.digest,nonce:randomUUID()};
  return {...request,status:'frozen',challenge:requestHash(request)};
}

function classify(request,result,signature) {
  closed(result,['challenge','suite','isolated','control','variant']);
  const {challenge,suite,isolated,control,variant}=result;
  if (challenge!==request.challenge || suite!==request.suite) fail('experiment-scope-changed');
  if (isolated!==true) fail('experiment-isolation-required');
  for (const row of [control,variant]) {
    if (!Array.isArray(row)||row.length!==3||text(row[0],'run')!==row[0]||
        !['original','changed','unknown'].includes(row[1])||!Array.isArray(row[2])||
        row[2].length!==request.cases.length||row[2].some((item,i)=>!Array.isArray(item)||
          item.length!==2||item[0]!==request.cases[i].id||![true,false,null].includes(item[1])))
      fail('invalid-experiment-cases');
  }
  if (control[0]===variant[0]) fail('experiment-isolation-required');
  const bytes=Buffer.from(JSON.stringify([challenge,suite,isolated,control,variant]));
  if (typeof signature!=='string'||!/^[a-zA-Z0-9+/]{86}==$/.test(signature)||
      !verify(null,bytes,verifier(request.publicKey),Buffer.from(signature,'base64'))) fail('invalid-experiment-signature');
  if (control[1]!=='original'||control[2].some(([,pass])=>pass!==true)||
      variant[1]==='unknown'||variant[2].some(([,pass])=>pass===null)) return 'inconclusive';
  const failed=variant[2].some(([,pass])=>!pass);
  if (variant[1]==='original') return failed?'inconclusive':'ignored';
  return failed?'detected':'missed';
}

function workspace(root,slug,id) {
  const paths=deliveryPaths(root,slug);
  const state=readJson(root,paths.statePath);
  if (state.slug!==slug || !state.runs?.[0]) fail('invalid-experiment-delivery');
  const file=resolve(paths.deliveryRoot,'evidence/experiments',identifier(id)+'.json');
  return {file,state,run:state.runs[0]};
}

export function readExperiment(root,slug,id) {
  const {file,run}=workspace(root,slug,id);
  const {digest,...data}=readJson(root,file);
  if (requestHash(data)!==digest||data.slug!==slug||data.run!==run||data.id!==id) fail('invalid-experiment');
  if (data.kind==='prototype') {
    if (data.status==='proposed' && hash(notes(root,data.source))!==data.sourceHash) fail('prototype-source-changed');
  } else {
    const {result,signature,status,challenge,recordedAt,...request}=data;
    if (requestHash(request)!==challenge||packFor(root,slug).digest!==data.pack) fail('experiment-stale');
    if (status!=='frozen' && classify(data,result,signature)!==status) fail('invalid-experiment');
  }
  return data;
}

export function recordExperiment(root,slug,input) {
  deliveryPaths(root,slug);
  return withIntentMutation(root,slug,{action:'record-validation',input:{experiment:input}},()=>{
    const {file,state,run}=workspace(root,slug,input.id);
    const now=new Date().toISOString();
    const base={schema:'ewai.experiment/v1',slug,run,id:input.id,createdAt:now};
    function save(data,exclusive=false) {
      if (Buffer.byteLength(JSON.stringify(data,null,2))>1500000) fail('experiment-size-limit');
      assertIntentMutation(root,state.intent.id);
      atomicRecord(root,file,{...data,digest:requestHash(data)},exclusive);
      return data;
    }
    if (input.action==='extract') {
      closed(input,['action','id','source']);
      const bytes=notes(root,input.source);
      return save({...base,kind:'prototype',status:'proposed',source:input.source,
        sourceHash:hash(bytes),candidates:extract(bytes)},true);
    }
    if (input.action==='freeze') return save(freeze(root,base,input),true);
    const record=readExperiment(root,slug,input.id);
    if (input.action==='review' && record.status==='proposed') {
      closed(input,['action','id','owner','decisions']);
      if (!Array.isArray(input.decisions)||input.decisions.length!==record.candidates.length||
          input.decisions.some(d=>!['accept','reject'].includes(d))) fail('invalid-decisions');
      return save({...record,status:'reviewed',reviewedAt:now,owner:text(input.owner,'owner'),decisions:input.decisions});
    }
    if (input.action==='result' && record.status==='frozen') {
      closed(input,['action','id','result','signature']);
      const status=classify(record,input.result,input.signature);
      return save({...record,status,recordedAt:now,result:input.result,signature:input.signature});
    }
    fail('experiment-closed-or-wrong-action');
  });
}
