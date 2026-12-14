import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { z } from 'zod/v4';
import { readDeliveryState } from './delivery.mjs';
import { prepareProjectContext } from './runtime/context-assembly.mjs';
import { fastContext, fastStatus } from './performance.mjs';

const slug = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const request = z.discriminatedUnion('op',[
  z.strictObject({op:z.literal('status'),slug}),
  z.strictObject({
    op:z.literal('context'),slug,fast:z.literal(true).optional(),
    profile:z.enum(['intent','companion','plan','build-task','fresh-context-review','phase-contribution-review']),
    taskId:z.string().regex(/^T-\d{3,}$/).optional(),phase:z.string().max(80).optional(),
    focus:z.string().max(2000).optional(),budgetTokens:z.number().int().min(1).max(200000).optional(),
    previousDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }),
]);

// A process belongs to a single caller and project. No socket, mutation
// commands, remote rankings, automatic predecessor or stored model text.
export async function fastSession(root, personas) {
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
  for await (const line of lines) {
    const start=performance.now();
    let response;
    try {
      if (line.length>16000) throw new Error();
      const input=request.parse(JSON.parse(line));
      const value=input.op==='status' ? fastStatus(readDeliveryState(root,input.slug))
        : fastContext(prepareProjectContext(root,{...input,fast:true,personaCatalogue:personas()}));
      response={value,elapsedMs:Math.round(performance.now()-start)};
    } catch {
      response={error:'Request failed. Check the request and current project, or retry without a predecessor.'};
    }
    if (!process.stdout.write(JSON.stringify(response)+'\n')) await once(process.stdout,'drain');
  }
}
