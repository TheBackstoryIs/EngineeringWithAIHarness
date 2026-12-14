import { parentPort,workerData as root } from 'node:worker_threads';
import { watch } from 'node:fs';
import { projectPaths } from '../paths.mjs';
import { isShared } from '../coordination/client.mjs';
import { readWithFallback } from './board-reader.mjs';

const cache=new Map();
let watcher, watchedPath;
function observe(specs) {
  if (watcher && watchedPath===specs) return true;
  watcher?.close();
  watcher=null;
  cache.clear();
  try {
    watchedPath=specs;
    watcher=watch(specs,{recursive:true},(_,file)=>{
      const parts=String(file??'').split(/[\\/]/);
      if (parts[0]==='6.Build' && parts[1]) cache.delete(parts[1]);
      else if (parts[0]==='2.Purpose' && parts[1]==='intents' && /\.(json|md)$/.test(file))
        cache.delete(parts.at(-1).replace(/\.(json|md)$/,''));
      else cache.clear();
    });
    watcher.on('error',()=>{cache.clear();watcher?.close();watcher=null;});
    return true;
  } catch { return false; }
}

parentPort.on('message',()=>{
  try {
    const local=!isShared(root) && observe(projectPaths(root).specsRoot);
    if (!local) cache.clear();
    parentPort.postMessage({board:readWithFallback(root,local ? cache : null)});
  } catch {
    cache.clear();
    parentPort.postMessage({error:true});
  }
});
