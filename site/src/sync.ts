import { useSyncExternalStore } from 'react';
import { switchWallet, type PortableWallet } from './wallet';
import type { Settings, Point } from './workspace';

export type Snapshot={wallet:PortableWallet;prefs:Settings;history:Point[]};
type Session={username:string;display:string;email?:string;hasRecovery:boolean;mail:boolean;revision:number;data?:Snapshot};
type Profile=Session & {epoch:number;status:string};
const guest:Session={username:'',display:'',mail:false,hasRecovery:false,revision:0};
let current:Profile={...guest,epoch:0,status:''};
const listeners=new Set<()=>void>();
const subscribe=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}};
export const useProfile=()=>useSyncExternalStore(subscribe,()=>current);
function update(patch:Partial<Profile>){
  current={...current,...patch};
  listeners.forEach(fn=>fn());
}
export async function request(path:string,method='GET',body?:object,user=current.username){
  const r=await fetch('/api/account/'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json','X-Quorum':'journal','X-Quorum-User':user},body:body?JSON.stringify(body):undefined});
  if(r.status===401 && method==='GET' && path.startsWith('profile'))return null;
  const result=await r.json();
  if(!r.ok)throw Object.assign(Error(typeof result.detail==='string'?result.detail:'Check the input fields.'),{status:r.status});
  return result;
}
let pending:Snapshot|undefined,writing=false,blocked=false,sequence=0;
let last='';
const channel=typeof BroadcastChannel==='undefined'?null:new BroadcastChannel('quorum-account');
channel?.addEventListener('message',()=>{void refreshProfile()});
export async function refreshProfile(force=false,notify=false){
  if(!force && (pending||writing))return;
  const ticket=++sequence;
  const {username,revision}=current;
  try{
    const remote:Session=(await request('profile?username='+encodeURIComponent(username)+'&revision='+(force?-1:revision)))??guest;
    if(ticket!==sequence || (!force && (pending||writing)))return;
    if(remote.username!==username || remote.revision!==revision || force){
      pending=undefined;blocked=false;
      last=JSON.stringify(remote.data??null);
      switchWallet(remote.data?.wallet);
      update({...remote,data:remote.data,epoch:current.epoch+1,status:remote.data?'Synced':''});
    }else if(!blocked)update({...remote,status:current.data?'Synced':''});
    if(notify)channel?.postMessage('account');
  }catch{update({status:'Account offline'})}
}
export function queueSnapshot(data:Snapshot){
  if(!current.data)return;
  if(JSON.stringify(data)===last&&!writing&&!pending)return;
  pending=data;
  if(!blocked)void flush();
}
async function flush(){
  if(writing || !pending || blocked)return;
  writing=true;
  const epoch=current.epoch;
  const data=pending;pending=undefined;
  update({status:'Saving…'});
  try{
    const {revision}=await request('workspace','PUT',{data,revision:current.revision});
    if(epoch!==current.epoch)return;
    last=JSON.stringify(data);
    if(pending&&JSON.stringify(pending)===last)pending=undefined;
    update({revision,status:pending?'Saving…':'Synced'});
  }catch(e){
    if(epoch!==current.epoch)return;
    pending??=data;
    blocked=true;
    const status=(e as {status?:number}).status;
    update({status:status===409?'Sync conflict':status===401?'Session expired':'Changes unsaved'});
  }finally{
    writing=false;
    if(pending&&!blocked)void flush();
  }
}
export function retrySync(){blocked=false;void flush()}
export function dirty(){return !!pending||writing}
export function download(name:string,data:unknown){
  const link=document.createElement('a');
  link.download='quorum-'+name+'.json';
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
}
export function backupUnsaved(){if(pending)download('unsaved',pending)}
window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue=true}});
