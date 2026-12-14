import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {buildProviderInvocation,invokeProvider,commandAvailable} from './provider-adapters.mjs';
import {readCodingPolicy} from '../coding-providers.mjs';
import {fail} from './project-operation-files.mjs';
import {projectPaths} from '../paths.mjs';

export function workshopAgent(){
  const provider=process.env.EWAI_WORKSHOP_AGENT;
  return ['codex','claude'].includes(provider)&&commandAvailable(provider)?provider:null;
}

// The operator selects the executable at dashboard startup. The browser sends
// an instruction on stdin, never a program, flags or working directory.
export async function runIteration(root,card,instruction){
  const provider=workshopAgent();
  if(!provider)fail('workshop-agent-unavailable');
  const {policy}=readCodingPolicy(root);
  if(policy&&!policy.pool.includes(provider))fail('provider-disabled');
  if(existsSync(resolve(projectPaths(root).buildRoot,card.slug,'delivery-state.json')))fail('delivery-already-started');
  const previous=card.versions[card.pick];
  const prompt=[
    'Implement this small Workshop experiment in the current project. Follow project rules. Run focused checks.',
    'Do not publish, commit, change EWAI evidence or grant approvals. Report what changed and how to try it.',
    'Intent: workshop/'+card.slug+' — '+card.name,
    'Notes: '+card.notes,
    previous?'Selected iteration for context (files may have moved on): '+previous.instruction+' — '+previous.result:'',
    'Request: '+instruction
  ].join('\n');
  const invocation=buildProviderInvocation(provider,{cwd:root,prompt,mode:'implementation',codingPolicy:policy,timeoutMs:600000});
  if(provider==='claude')invocation.args.push('--verbose');
  const dir=mkdtempSync(resolve(tmpdir(),'ewai-iteration-'));
  try{
    const result=await invokeProvider({...invocation,logPath:resolve(dir,'run.log')});
    if(result.exitCode!==0||result.timedOut||result.cancelled)fail('iteration-failed-check-workspace');
    let answer='';
    for(const line of result.output.split('\n')){
      let event;
      try{event=JSON.parse(line)}catch{continue}
      if(event.type==='item.completed'&&event.item?.type==='agent_message')answer=event.item.text;
      if(event.type==='result'&&!event.is_error)answer=event.result;
      if(event.type==='turn.failed'||event.is_error)fail('iteration-failed-check-workspace');
    }
    if(typeof answer!=='string'||!answer.trim())fail('no-agent-result-check-workspace');
    return {instruction,provider,result:answer.slice(0,3000),elapsedMs:result.durationMs,at:new Date().toISOString()};
  }finally{rmSync(dir,{recursive:true,force:true})}
}
