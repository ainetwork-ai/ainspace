interface StorageCommand {
  operation: string; key?: string; keys?: string[]; value?: string;
  field?: string; fields?: string[] | Record<string,string>; members?: string | string[]; seconds?: number;
}
function configuration(): {base:string; token:string} {
  const endpoint=process.env.AINSPACE_STORAGE_URL;
  const token=process.env.AINSPACE_STORAGE_TOKEN;
  if(!endpoint || !token) throw Error('AINspace storage gateway is not configured');
  const url=new URL(endpoint);
  if((url.protocol!=='https:' && !(url.protocol==='http:' && ['127.0.0.1','localhost'].includes(url.hostname))) || url.username || url.password || url.search || url.hash) throw Error('Invalid storage gateway URL');
  return {base:endpoint.replace(/\/$/,''),token};
}
/** Operations that change stored data; readers caching gateway results drop them when one runs here. */
const MUTATIONS=new Set(['set','getDel','del','expire','hSet','hDel','sAdd','sRem']);
const writeListeners=new Set<()=>void>();
export function onStorageWrite(listener:()=>void):void { writeListeners.add(listener); }
/**
 * Reads of world data (agents, villages) every visitor polls. Each one used to go to the gateway and from there to
 * the AIN chain: 146 agents and 54 villages per poll, ~0.7 polls/s. When the chain slowed (15 s RPC timeouts → 504)
 * the gateway's 256 in-flight commands filled (429) and /api/villages timed out for minutes (2026-11-09). Now a read
 * is shared by everyone asking within READ_TTL_MS, and while the gateway fails the last good answer is served for up
 * to READ_STALE_MAX_MS rather than an error. Auth, sessions and anything else keep reading through, uncached.
 */
export const READ_TTL_MS=5_000;
export const READ_STALE_MAX_MS=10*60_000;
const CACHED_READS=new Set(['get','mGet','hGetAll','hGet','sMembers','scan']);
const cacheableKey=(key:string)=>(key.startsWith('agents:') || key.startsWith('village:') || key==='villages:all') && !key.endsWith(':events');
interface ReadEntry { keys:string[]; at:number; pending:Promise<unknown>|null; good:{value:unknown; at:number}|null }
const readCache=new Map<string,ReadEntry>();
const keysOf=(payload:StorageCommand)=>payload.keys ?? (payload.key!==undefined ? [payload.key] : []);
/** Drop cached reads of the keys a write touched (a pattern-free write names its keys exactly). */
function invalidate(payload:StorageCommand):void {
  const touched=keysOf(payload);
  // a scan entry's "key" is its pattern (`agents:*`): any written key under that prefix changes its answer
  const hits=(k:string)=>k.endsWith('*') ? touched.some(t=>t.startsWith(k.slice(0,-1))) : touched.includes(k);
  for(const [id,entry] of readCache) if(entry.keys.some(hits)) readCache.delete(id);
}
/** For tests: forget every cached read. */
export function resetStorageReadCache():void { readCache.clear(); }
async function cachedRead<T>(payload:StorageCommand):Promise<T> {
  const id=JSON.stringify(payload);
  const now=Date.now();
  let entry=readCache.get(id);
  if(entry?.pending) return structuredClone(await entry.pending) as T;
  if(entry?.good && now-entry.good.at<READ_TTL_MS) return structuredClone(entry.good.value) as T;
  if(!entry) { entry={keys:keysOf(payload),at:now,pending:null,good:null}; readCache.set(id,entry); }
  const current=entry;
  const pending=send<T>(payload);
  current.pending=pending;
  try {
    const value=await pending;
    if(readCache.get(id)===current) current.good={value,at:Date.now()};
    return structuredClone(value);
  } catch(error) {
    if(current.good && Date.now()-current.good.at<READ_STALE_MAX_MS) {
      console.warn(`storage read served stale (${Math.round((Date.now()-current.good.at)/1000)}s old) after: ${(error as Error).message}`);
      return structuredClone(current.good.value) as T;
    }
    throw error;
  } finally {
    if(current.pending===pending) current.pending=null;
    if(!current.good && readCache.get(id)===current) readCache.delete(id);
  }
}
async function command<T>(payload:StorageCommand):Promise<T> {
  if(MUTATIONS.has(payload.operation)) { invalidate(payload); for(const listener of writeListeners) listener(); }
  else if(CACHED_READS.has(payload.operation) && keysOf(payload).length && keysOf(payload).every(cacheableKey)) return cachedRead<T>(payload);
  return send<T>(payload);
}
async function send<T>(payload:StorageCommand):Promise<T> {
  const {base,token}=configuration();
  const response=await fetch(base+'/command',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify(payload),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(45000),
  });
  if(!response.ok) throw Error('Storage gateway operation failed ('+response.status+')');
  const value=await response.json();
  if(!value || !Object.hasOwn(value,'result')) throw Error('Invalid storage gateway response');
  return value.result as T;
}
/** Keys per `mGet` request (see storageClient.mGet). */
export const MGET_CHUNK=40;
export const storageClient={
  async connect():Promise<void> {
    const {base,token}=configuration();
    const response=await fetch(base+'/health',{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw Error('Storage gateway unavailable');
  },
  async close():Promise<void> {},
  keys:(pattern:string)=>command<string[]>({operation:'scan',key:pattern}),
  async scan(_cursor:number|string,options:{MATCH?:string;COUNT?:number}={}):Promise<{cursor:number;keys:string[]}> {
    return {cursor:0,keys:await command<string[]>({operation:'scan',key:options.MATCH??'*'})};
  },
  type:(key:string)=>command<string>({operation:'type',key}),
  get:(key:string)=>command<string|null>({operation:'get',key}),
  // In pieces: one answer for all 146 agents (~190 KB) came back from the gateway's proxy as a bare 500 on 2026-11-19
  // (100 keys, ~130 KB, still passed), which emptied the agent list of every village. Order is kept.
  async mGet(keys:string[]):Promise<(string|null)[]> {
    if(keys.length<=MGET_CHUNK) return command<(string|null)[]>({operation:'mGet',keys});
    const out:(string|null)[]=[];
    for(let i=0;i<keys.length;i+=MGET_CHUNK) out.push(...await command<(string|null)[]>({operation:'mGet',keys:keys.slice(i,i+MGET_CHUNK)}));
    return out;
  },
  set:(key:string,value:string,options?:{EX?:number})=>command<string>({operation:'set',key,value,seconds:options?.EX}),
  getDel:(key:string)=>command<string|null>({operation:'getDel',key}),
  del:(keys:string|string[])=>command<number>(typeof keys==='string'?{operation:'del',key:keys}:{operation:'del',keys}),
  expire:(key:string,seconds:number)=>command<number>({operation:'expire',key,seconds}),
  hGet:(key:string,field:string)=>command<string|null>({operation:'hGet',key,field}),
  hGetAll:(key:string)=>command<Record<string,string>>({operation:'hGetAll',key}),
  hLen:(key:string)=>command<number>({operation:'hLen',key}),
  hSet:(key:string,field:string|Record<string,string>,value?:string)=>command<number>(typeof field==='string'?{operation:'hSet',key,field,value}:{operation:'hSet',key,fields:field}),
  hDel:(key:string,fields:string|string[])=>command<number>(typeof fields==='string'?{operation:'hDel',key,field:fields}:{operation:'hDel',key,fields}),
  sAdd:(key:string,members:string|string[])=>command<number>({operation:'sAdd',key,members}),
  exists:(key:string)=>command<number>({operation:'exists',key}),
  sIsMember:(key:string,member:string)=>command<boolean>({operation:'sIsMember',key,members:member}),
  sMembers:(key:string)=>command<string[]>({operation:'sMembers',key}),
  sRem:(key:string,members:string|string[])=>command<number>({operation:'sRem',key,members}),
  publish:(key:string,value:string)=>command<number>({operation:'publish',key,value}),
  async *scanIterator(options:{MATCH?:string; COUNT?:number}={}):AsyncGenerator<string[]> {
    const keys=await command<string[]>({operation:'scan',key:options.MATCH??'*'});
    for(let offset=0;offset<keys.length;offset+=500) yield keys.slice(offset,offset+500);
  },
};
type Listener=(message:string)=>void;
interface Subscription { listeners:Set<Listener>; abort:AbortController; ready:Promise<void> }
export class StorageSubscriber {
  private channels=new Map<string,Subscription>();
  async subscribe(channel:string,listener:Listener):Promise<void> {
    const existing=this.channels.get(channel);
    if(existing) { existing.listeners.add(listener); return existing.ready; }
    const subscription:Subscription={listeners:new Set([listener]),abort:new AbortController(),ready:Promise.resolve()};
    this.channels.set(channel,subscription);
    subscription.ready=this.start(channel,subscription);
    try { await subscription.ready; } catch(error) { this.channels.delete(channel);subscription.abort.abort();throw error; }
  }
  private async start(channel:string,subscription:Subscription):Promise<void> {
    const response=await this.connect(channel,subscription);
    void this.consume(channel,subscription,response);
  }
  private async connect(channel:string,subscription:Subscription) {
    const {base,token}=configuration();
    const response=await fetch(base+'/events?channel='+encodeURIComponent(channel),{
      headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',
      signal:AbortSignal.any([subscription.abort.signal,AbortSignal.timeout(290000)]),
    });
    if(!response.ok || !response.body) throw Error('Storage subscription unavailable');
    return response;
  }
  private async consume(channel:string,subscription:Subscription,response:Response) {
    const reader=response.body!.getReader();
    const decoder=new TextDecoder();let buffer='';
    try {
      while(!subscription.abort.signal.aborted) {
        const {value,done}=await reader.read();if(done) break;
        buffer+=decoder.decode(value,{stream:true});
        let end:number;
        while((end=buffer.indexOf('\n\n'))>=0) {
          const event=buffer.slice(0,end);buffer=buffer.slice(end+2);
          const data=event.split('\n').find(line=>line.startsWith('data: '));
          if(data) {
            const message:unknown=JSON.parse(data.slice(6));
            if(typeof message==='string') for(const listener of subscription.listeners) listener(message);
          }
        }
        if(buffer.length>262144) throw Error('Storage event exceeds buffer limit');
      }
    } catch { /* Every client reconnects and takes a new snapshot below. */ }
    finally {
      await reader.cancel().catch(()=>{});reader.releaseLock();
      if(!subscription.abort.signal.aborted) {
        for(const listener of [...subscription.listeners]) listener(JSON.stringify({type:'STORAGE_CONNECTION_LOST'}));
        subscription.abort.abort();this.channels.delete(channel);
      }
    }
  }
  async unsubscribe(channel:string,listener:Listener):Promise<void> {
    const subscription=this.channels.get(channel);if(!subscription) return;
    subscription.listeners.delete(listener);
    if(!subscription.listeners.size) { subscription.abort.abort();this.channels.delete(channel); }
  }
}


export type StorageClient = typeof storageClient;
