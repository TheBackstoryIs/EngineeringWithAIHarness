import {verify} from 'node:crypto';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {deliveryPaths} from './delivery-documents.mjs';
import {assertBuildScope,verifier} from './governance.mjs';
import {withIntentMutation,assertIntentMutation} from './runtime/intent-ownership.mjs';
import {atomicRecord,closed,context,fail,identifier,readJson,requestHash,safePath,snapshot} from './runtime/project-operation-files.mjs';

function current(root,slug) {
  const paths=deliveryPaths(root,identifier(slug));
  const state=readJson(root,paths.statePath);
  assertBuildScope(root,slug,state);
  const approval=state.approvals?.build;
  const frozen=approval?.acceptance;
  if (!frozen || !approval.scopeDigest) fail('acceptance-not-enabled');
  const repositories=snapshot(context(root,false));
  if (!Object.keys(repositories).length) fail('acceptance-no-repositories');
  const file=safePath(root,resolve(paths.deliveryRoot,'evidence/acceptance.json'));
  const previous=existsSync(file)?readJson(root,file):null;
  const binding={schema:'ewai.acceptance/v1',slug,scope:approval.scopeDigest,
    pack:frozen.digest,repositories,scenarios:frozen.scenarios};
  // A new submission supersedes the previous result, even on identical code.
  const revision=requestHash(binding);
  const challenge=revision+'.'+requestHash(previous);
  return {file,previous,frozen,revision,state,request:{...binding,challenge}};
}

export function acceptanceRequest(root,slug) {
  return current(root,slug).request;
}

function validate(report,frozen) {
  closed(report,['challenge','results','signature']);
  const {challenge,results,signature}=report;
  if (typeof challenge!=='string' || !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(challenge))
    fail('invalid-acceptance-challenge');
  if (!Array.isArray(results) || results.length!==frozen.scenarios.length ||
      results.some((row,i)=>!Array.isArray(row) || row.length!==3 || row[0]!==frozen.scenarios[i] ||
        typeof row[1]!=='boolean' || typeof row[2]!=='string' || !row[2].trim() || row[2].length>256))
    fail('invalid-acceptance-results');
  const message=Buffer.from(JSON.stringify([challenge,results]));
  if (typeof signature!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature) ||
      !verify(null,message,verifier(frozen.key),Buffer.from(signature,'base64')))
    fail('invalid-acceptance-signature');
}

function assess({frozen,previous,revision}) {
  let status='missing';
  if (previous!==null) {
    try {
      validate(previous,frozen);
      status=previous.challenge.split('.')[0]!==revision?'stale':
        previous.results.every(row=>row[1])?'passed':'failed';
    } catch { status='invalid'; }
  }
  const usable=status==='passed'||status==='failed';
  const outcomes=new Map(usable?previous.results.map(([id,passed])=>[id,passed]):[]);
  const criteria=frozen.criteria.map(c=>({...c,status:usable?
    (c.scenarios.every(id=>outcomes.get(id))?'passed':'failed'):status}));
  return {status,complete:status==='passed',criteria,results:usable?previous.results:[],
    nextAction:status==='passed'?'Continue to owner review':'Request a fresh independent verification'};
}

export function acceptanceStatus(root,slug) {
  return assess(current(root,slug));
}

export function recordAcceptance(root,slug,report) {
  return withIntentMutation(root,identifier(slug),{action:'record-validation',phase:'delivery',input:{acceptance:report}},()=>{
    const check=current(root,slug);
    const {status,currentPhase}=check.state;
    const waiting=status==='paused-awaiting-manual-qa' && currentPhase==='manual-qa';
    if (!waiting && (status!=='in-progress' || !['build','standards-sweep','test-execute','delivery'].includes(currentPhase)))
      fail('acceptance-outside-delivery');
    validate(report,check.frozen);
    if (report.challenge!==check.request.challenge) fail('acceptance-stale');
    assertIntentMutation(root,check.state.intent.id);
    atomicRecord(root,check.file,report);
    return assess({...check,previous:report});
  });
}

export function assertAcceptance(paths,state) {
  const file=resolve(paths.gatesRoot,'build/build-approval.json');
  if (!state.approvals?.build?.acceptance &&
      (!existsSync(file) || !readJson(paths.projectRoot,file).acceptance)) return;
  const result=acceptanceStatus(paths.projectRoot,state.slug);
  if (!result.complete) throw new Error('acceptance-'+result.status+': '+result.nextAction);
}
