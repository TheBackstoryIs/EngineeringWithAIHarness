// Local control evidence. The machine running the check is inside the trust
// boundary. Nothing here asserts independent CI or grants human approval.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, delimiter, isAbsolute, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadProjectConfig } from './project.mjs';
import { deliveryPaths } from './delivery-documents.mjs';
import { withIntentMutation } from './runtime/intent-ownership.mjs';
import {
  atomicRecord, closed, fail, git, hash, identifier, localPath,
  readBytes, readJson, requestHash, safePath, within
} from './runtime/project-operation-files.mjs';

const contract = 'ewai.local-assurance/v1';
const source = 'EWAI local runner';
const maxTime = 60000;

function definitions(config) {
  const policy = config.assurance;
  if (policy === undefined) return {};
  closed(policy, ['checks']);
  const checks = policy.checks;
  if (!checks || typeof checks !== 'object' || Array.isArray(checks) || Object.keys(checks).length > 40)
    fail('invalid-assurance-checks');
  for (const [name, check] of Object.entries(checks)) {
    identifier(name);
    closed(check, ['repository','executable','args','phases','inputs','timeout_ms','max_output_bytes']);
    if (!config.repositories.some(repo => repo.name === check.repository)
      || typeof check.executable !== 'string' || !isAbsolute(check.executable)
      || !Array.isArray(check.args) || check.args.length > 64
      || check.args.some(arg => typeof arg !== 'string' || arg.length > 4096 || arg.includes('\0'))
      || !Array.isArray(check.phases) || !check.phases.length
      || !Number.isInteger(check.timeout_ms) || check.timeout_ms < 100 || check.timeout_ms > maxTime
      || !Number.isInteger(check.max_output_bytes) || check.max_output_bytes < 16 || check.max_output_bytes > 1048576)
      fail('invalid-assurance-check');
    check.phases.forEach(identifier);
    if (check.inputs !== undefined) {
      if (!Array.isArray(check.inputs) || !check.inputs.length || check.inputs.length > 512) fail('invalid-assurance-inputs');
      check.inputs.forEach(localPath);
    }
  }
  return checks;
}

// Hosts inherit different shells and locales. Only explicit runner inputs
// should affect the result, including the search path used by child tools.
function runnerEnvironment(check) {
  const env = { CI: '1', GIT_TERMINAL_PROMPT: '0', LANG: 'C', LC_ALL: 'C' };
  const paths = [dirname(realpathSync(check.executable))];
  if (process.platform === 'win32') {
    env.SystemRoot = process.env.SystemRoot;
    paths.push(resolve(env.SystemRoot, 'System32'));
  } else paths.push('/usr/bin', '/bin');
  return { ...env, PATH: paths.join(delimiter) };
}

function policyHash(config, check) {
  return requestHash([check, config.repositories.find(repo => repo.name === check.repository)]);
}

export function captureAssurance(config, phases) {
  const required = {};
  for (const [name, check] of Object.entries(definitions(config))) {
    if (check.phases.some(id => !phases.some(phase => phase.id === id))) fail('unknown-assurance-phase');
    required[name] = { phases: check.phases, definition: policyHash(config, check) };
  }
  return { schema: contract, required };
}

function scope(root, state) {
  const phase = state.currentPhase;
  identifier(phase);
  const { config, paths } = loadProjectConfig(root);
  const definitionsNow = definitions(config);
  const legacy = !Object.hasOwn(state, 'assurance') && !state.artefactContracts?.assurance;
  if (!legacy && (state.assurance?.schema !== contract || !state.assurance.required
    || requestHash(state.assurance) !== state.artefactContracts?.assurance)) fail('invalid-assurance-contract');
  const required = state.assurance?.required ?? {};
  const names = [...new Set([...Object.keys(required), ...Object.keys(definitionsNow)])].filter(name =>
    required[name]?.phases.includes(phase) || definitionsNow[name]?.phases.includes(phase));
  return { root, state, phase, config, paths, legacy, names, checks: definitionsNow,
    dir: deliveryPaths(root, state.slug).deliveryRoot };
}

function location(ctx, name) {
  return resolve(ctx.dir, 'evidence/assurance', ctx.phase, identifier(name) + '.json');
}

// Explicit input lists are an operator assertion of complete dependency scope.
// Without one use all Git-visible files. Never infer independence from a diff.
function fingerprint(ctx, name) {
  const { root, config, paths, state, phase } = ctx;
  const check = ctx.checks[name];
  if (!check?.phases.includes(phase) || state.assurance.required[name]?.definition !== policyHash(config, check)) fail('assurance-policy-changed');
  const repo = config.repositories.find(entry => entry.name === check.repository);
  const cwd = realpathSync(resolve(root, repo.path));
  const files = check.inputs ?? git(cwd, ['ls-files','-z','--cached','--others','--exclude-standard'])
    .split('\0').filter(Boolean).filter(file => ![paths.specsRoot,paths.runtimeRoot].some(dir=>within(dir,resolve(cwd,file))));
  let count = 0, bytes = 0;
  function digest(base, file) {
    if (++count > 20000) fail('assurance-scope-too-large');
    const path = safePath(base, file);
    if (statSync(path).isDirectory()) {
      return requestHash(readdirSync(path).sort().map(child => [child, digest(base, resolve(path,child))]));
    }
    const content = readBytes(base,path,4*1024*1024);
    bytes += content.length;
    if (bytes > 64*1024*1024) fail('assurance-scope-too-large');
    return hash(content);
  }
  const inputs = files.slice().sort().map(file => [file,digest(cwd,resolve(cwd,localPath(file)))]);
  const standards = resolve(paths.specsRoot,'4.Constraints');
  const filesOfRecord = ['task-graph.json','gates/plan/claim-ledger.json','gates/plan/plan-contract.json','gates/build/build-approval.json'];
  const approval = filesOfRecord.map(file => resolve(ctx.dir,file)).map(file => existsSync(file) ? digest(root,file) : null);
  const executable = realpathSync(check.executable);
  const runner = statSync(executable);
  if (!runner.isFile()) fail('invalid-assurance-runner');
  return {
    environment: requestHash(runnerEnvironment(check)),
    definition: requestHash([name, check, repo, executable, runner.size, runner.mtimeMs, runner.ctimeMs, runner.ino, process.version, process.platform, process.arch]),
    intent: digest(root,resolve(root,localPath(state.intent.path))),
    standards: existsSync(standards) ? digest(root,standards) : null,
    approval: requestHash(approval),
    inputs: requestHash(inputs),
    delivery: requestHash([state.slug,state.runs[0],phase,state.artefactContracts.assurance])
  };
}

function result(name, status, reason, origin = source, at = null) {
  const provenance = origin === source ? 'observed' : origin === 'Historical record' ? 'reported' : 'unknown';
  const confidence = status === 'passed' ? 'verified-locally' : 'unverified';
  return {name,status,reason,source:origin,provenance,confidence,at};
}
const unknown = name => result(name,'inconclusive','Check the declared inputs and restore any missing files.','Scope unavailable');

function inspect(ctx, name) {
  if (ctx.legacy) return result(name,'unverified','The original rules still apply. No local proof is assumed.','Historical record');
  const path = location(ctx,name);
  try {
    safePath(ctx.root,path);
    if (!ctx.checks[name]?.phases.includes(ctx.phase)
      || ctx.state.assurance.required[name]?.definition !== policyHash(ctx.config,ctx.checks[name]))
      return result(name,'stale','The check policy changed. Restore the original definition or review a new delivery.','Project policy');
    if (!existsSync(path)) return result(name,'missing','Run this required check before continuing.','No execution record');
    const { digest, ...record } = readJson(ctx.root,path);
    if (digest !== requestHash(record) || record.schema !== 'ewai.local-result/v1' || record.name !== name
      || record.phase !== ctx.phase || record.slug !== ctx.state.slug || record.runner !== source
      || !['running','passed','failed','inconclusive'].includes(record.status)
      || (record.status === 'passed' && (record.exitCode !== 0 || !/^[a-f0-9]{64}$/.test(record.outputHash))))
      throw new Error('Invalid evidence');
    let current;
    try { current = fingerprint(ctx,name); } catch { return unknown(name); }
    const changed = Object.keys(current).filter(key => current[key] !== record.inputs[key]);
    if (changed.length) return result(name,'stale','Changed since the last run: '+changed.join(', ')+'. Run this check again.',source,record.at);
    const reasons = {passed:'The check passed and its recorded inputs still match.',
      running:'The run has no final result. Check for an interrupted process before retrying.',
      failed:'The check failed or exceeded its execution limits. Resolve the issue and retry.',
      inconclusive:'The inputs changed during execution. Run again on a stable workspace.'};
    return result(name,record.status,reasons[record.status],source,record.at);
  } catch {
    return result(name,'unverified','The record could not be verified. Run the check again.','Invalid record');
  }
}

export function assuranceStatus(projectRoot, slug, suppliedState) {
  const root = realpathSync(projectRoot);
  const state = suppliedState ?? readJson(root,deliveryPaths(root,slug).statePath);
  if (state.slug !== slug) fail('assurance-delivery-mismatch');
  let checks, legacy = !Object.hasOwn(state,'assurance') && !state.artefactContracts?.assurance;
  try {
    const ctx = scope(root,state);
    checks = ctx.names.map(name => inspect(ctx,name));
    if (legacy && !checks.length) checks.push(result('Earlier delivery','unverified',
      'No execution contract was recorded. The original delivery rules still apply.','Historical record'));
  } catch {
    checks = [result('Project policy','inconclusive','Review the check definitions and delivery contract.','Policy unavailable')];
  }
  checks.sort((a,b)=>Number(a.status==='passed')-Number(b.status==='passed') || a.name.localeCompare(b.name));
  return {phase:state.currentPhase,legacy,blocked:!legacy && checks.some(check=>check.status!=='passed'),checks};
}

export function assertAssurance(root,state) {
  const report = assuranceStatus(root,state.slug,state);
  if (report.blocked) fail('assurance-required');
}

// Lessons retain the receipt that the current check would otherwise replace.
export function learningReceipt(root,state,name,expected) {
  const ctx=scope(root,state);
  if (!ctx.names.includes(identifier(name)) || inspect(ctx,name).status!==expected)
    fail(expected==='failed'?'failure-required':'repair-required');
  const {digest,...value}=readJson(root,location(ctx,name));
  if (requestHash(value)!==digest || value.status!==expected ||
      requestHash(value.inputs)!==requestHash(fingerprint(ctx,name)) ||
      (expected==='failed' && (!Number.isInteger(value.exitCode) || value.exitCode<=0)))
    fail('invalid-lesson-receipt');
  return {...value,digest};
}

export function runAssuranceCheck(projectRoot,slug,name,{confirmed=false,expectedPhase,expectedDefinition}={}) {
  if (confirmed !== true) fail('assurance-confirmation-required');
  const root = realpathSync(projectRoot);
  identifier(name);
  const {statePath} = deliveryPaths(root,slug);
  return withIntentMutation(root,slug,{action:'project-check-start'},()=>{
    const state = readJson(root,statePath);
    const ctx = scope(root,state);
    if (expectedPhase!==undefined && ctx.phase!==expectedPhase) fail('lesson-scope-changed');
    if (state.slug !== slug || ctx.legacy || !ctx.names.includes(name)
      || state.status !== 'in-progress' || ![...state.phases,...state.adjuncts].some(p=>p.id===ctx.phase && p.status==='running'))
      fail('assurance-check-unavailable');
    const check=ctx.checks[name];
    const inputs=fingerprint(ctx,name);
    if (expectedDefinition!==undefined && inputs.definition!==expectedDefinition) fail('lesson-scope-changed');
    const cwd=realpathSync(resolve(root,ctx.config.repositories.find(repo=>repo.name===check.repository).path));
    const path=location(ctx,name);
    const record={schema:'ewai.local-result/v1',name,slug,phase:ctx.phase,runner:source,
      attempt:randomUUID(),at:new Date().toISOString(),inputs};
    // A crash or failed retry must never leave the previous green result current.
    function save(fields) {
      const value={...record,...fields};
      atomicRecord(root,path,{...value,digest:requestHash(value)});
    }
    save({status:'running'});
    const proc=spawnSync(check.executable,check.args,{cwd,env:runnerEnvironment(check),shell:false,
      stdio:['ignore','pipe','pipe'],timeout:check.timeout_ms,killSignal:'SIGKILL',maxBuffer:check.max_output_bytes});
    const output=Buffer.concat([proc.stdout??Buffer.alloc(0),proc.stderr??Buffer.alloc(0)]);
    let status='inconclusive';
    const after=scope(root,readJson(root,statePath));
    if (requestHash(inputs)===requestHash(fingerprint(after,name)))
      status=!proc.error && proc.status===0 && output.length<=check.max_output_bytes ? 'passed' : 'failed';
    save({status,exitCode:proc.status,outputHash:hash(output)});
    return inspect(after,name);
  });
}
