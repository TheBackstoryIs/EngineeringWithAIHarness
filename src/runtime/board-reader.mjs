import { Worker } from 'node:worker_threads';
import { isShared } from '../coordination/client.mjs';
import { readDashboardBoard } from './work.mjs';

export function readWithFallback(root, cache) {
  if (!cache) return readDashboardBoard(root);
  try {
    return readDashboardBoard(root,cache);
  } catch {
    cache.clear();
    return readDashboardBoard(root);
  }
}

// One worker per dashboard. A request arriving during a scan gets a new scan
// after it, so a completed edit cannot be hidden by an older in-flight read.
export function createBoardReader(root) {
  let worker, running, queued, closed=false;
  function scan() {
    if (closed) throw new Error('Board reader closed');
    if (isShared(root)) return readDashboardBoard(root);
    worker ??= new Worker(new URL('./board-worker.mjs',import.meta.url),{workerData:root,execArgv:[]});
    const current=worker;
    return new Promise((resolve,reject)=>{
      function clear() {
        current.off('message',receive);
        current.off('error',failed);
        current.off('exit',failed);
      }
      function failed() {
        clear();
        worker=null;
        if (closed) return reject(new Error('Board reader closed'));
        try { resolve(readDashboardBoard(root)); } catch (error) { reject(error); }
      }
      function receive(message) {
        clear();
        if (message.error) reject(new Error('Board refresh failed. Retry the live read.'));
        else resolve(message.board);
      }
      current.once('error',failed);
      current.once('exit',failed);
      current.once('message',receive);
      current.postMessage('read');
    });
  }
  function read() {
    if (running) return queued ??= running.catch(()=>{}).then(()=>{ queued=null; return read(); });
    running=Promise.resolve().then(scan).finally(()=>{ running=null; });
    return running;
  }
  return {read,close(){closed=true;return worker?.terminate();}};
}
