import { useState, type FormEvent } from 'react';
import { useDesk } from './workspace';
import { fresh, portable, useWallet } from './wallet';
import { backupUnsaved, dirty, download, refreshProfile, request, retrySync, useProfile } from './sync';

function Password({reset=false}:{reset?:boolean}){
  return <label>{reset?'New password':'Current password'}<input name="password" required minLength={12} maxLength={128} type="password" autoComplete={reset?'new-password':'current-password'}/></label>;
}
function Code(){return <label>One-time code<input autoComplete="one-time-code" name="code" required minLength={12} maxLength={128}/></label>}
export function Recovery(){
  const [message,tell]=useState(''),[busy,wait]=useState(false);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget,fields=Object.fromEntries(new FormData(form));
    const reset=!!fields.code;
    wait(true);
    try{
      await request('security/'+(reset?'reset':'request'),'POST',fields);
      tell(reset?'Password reset. Sign in with your new password.':'If a verified email is on file, check your inbox for a code.');
      form.reset();
      if(reset)await refreshProfile(true,true);
    }catch(e){tell((e as Error).message)}finally{wait(false)}
  }
  return <details className="security recovery"><summary>Forgot password?</summary>
    <p>Use a saved recovery code or request one from your verified email. Email delivery requires a configured server.</p>
    <form onSubmit={submit}><label>Account username<input name="username" autoComplete="username" required/></label><button className="textbtn" disabled={busy}>Email a reset code</button></form>
    <form onSubmit={submit}><label>Username for reset<input name="username" autoComplete="username" required/></label><Code/><Password reset/><button className="btn" disabled={busy}>Reset password</button></form>
    <p role="status">{message}</p>
  </details>
}

export function SyncWarning(){
  const p=useProfile();
  if(!['Changes unsaved','Sync conflict','Session expired','Account offline'].includes(p.status))return null;
  return <div className="sync-warning row wrap" role="alert"><b>{p.status}</b>
    {dirty() && <button className="textbtn" onClick={backupUnsaved}>Download unsaved copy</button>}
    {p.status==='Changes unsaved' && <button className="textbtn" onClick={retrySync}>Retry save</button>}
    <button className="textbtn" onClick={()=>{if(!dirty()||window.confirm('Discard unsaved changes and load the server copy?'))void refreshProfile(true)}}>Reload account</button>
  </div>
}

export function AccountPanel(){
  const p=useProfile(), w=useWallet(),{account,prefs}=useDesk();
  const [busy,wait]=useState(false),[message,tell]=useState(''),[secret,reveal]=useState('');
  const [choice,choose]=useState('');
  async function act(job:()=>Promise<string>){
    wait(true);tell('');
    try{tell(await job())}catch(e){tell((e as Error).message)}finally{wait(false)}
  }
  const submit=(action:string,method:string,success:string)=>(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    const form=e.currentTarget,body=Object.fromEntries(new FormData(form));
    if(method==='DELETE' && (body.check!==p.username || dirty())){tell('Check your username and wait for pending changes to save.');return}
    delete body.check;
    void act(async()=>{
      const result=await request(action,method,body);
      if(result.code)reveal(result.code);
      if(method!=='PUT')form.reset();
      await refreshProfile(method==='DELETE',method==='DELETE');
      return success;
    })
  };
  function enable(){
    void act(async()=>{
      const data=choice==='import'?{wallet:portable(w),prefs,history:account.history}:
        {wallet:portable(fresh()),prefs:{watch:[],compare:[],rules:[]},history:[]};
      await request('workspace','PUT',{revision:0,data});
      await refreshProfile(true,true);
      return 'Sync enabled.';
    })
  }
  return <section className="account-panel deskpanel">
    <div className="row spread wrap"><h2>Account settings</h2><b className="sync-state">{p.data?p.status:'Browser only'}</b></div>
    {p.data?<p>Practice holdings, transactions, watchlists, alert rules, dashboard layout and daily history sync with this account. Other devices check every 30 seconds.</p>:
      <><p>Your practice workspace stays in this browser until you choose how to start syncing. Your original browser data will still be here when you sign out.</p>
      <div className="row wrap"><button className="btn" disabled={busy} onClick={()=>choose('import')}>Import browser workspace</button>
        <button className="btn line-btn" disabled={busy} onClick={()=>choose('fresh')}>Start fresh</button></div>
      {choice && <div className="sync-confirm"><p>{choice==='import'?'Copy '+Object.keys(w.owned).length+' holdings, practice cash, transactions, watchlists, alerts, history and dashboard preferences to '+p.username+' on this server?':'Create a separate practice account with $1,000 and empty watchlists?'}</p>
        <button className="btn" disabled={busy} onClick={enable}>Enable sync</button> <button className="textbtn" onClick={()=>choose('')}>Cancel</button></div>}</>}
    <small>Demo payment sources and device notification permissions are excluded. Sign out on shared devices.</small>
    <details className="security"><summary>Profile and recovery</summary>
      <form onSubmit={submit('profile','PUT','Display name saved.')}><label>Display name<input name="display" defaultValue={p.display} maxLength={48}/></label><button className="btn" disabled={busy}>Save name</button></form>
      <h3>Recovery code</h3>
      <p>{p.hasRecovery?'Generating a new code invalidates the previous one.':'Keep a one-time recovery code in a safe place in case you forget your password.'}</p>
      <form onSubmit={submit('security/recovery','POST','Recovery code generated.')}><Password/><button className="btn line-btn" disabled={busy}>Generate recovery code</button></form>
      {secret && <div className="sync-confirm"><p>Save this code now. It is shown only once.</p><code>{secret}</code> <button className="textbtn" onClick={()=>reveal('')}>Hide code</button></div>}
      <h3>Verified email</h3>
      {p.email && <p>{p.email}</p>}
      {p.mail?<><form onSubmit={submit('security/email','POST','Check your email for a code. Codes expire in 15 minutes.')}><label>Email address<input type="email" required name="email" autoComplete="email"/></label><Password/><button disabled={busy} className="btn line-btn">Send verification code</button></form>
      <form onSubmit={submit('security/verify','POST','Email verified.')}><Code/><button className="btn" disabled={busy}>Verify email</button></form></>:<p>Email delivery is not configured. Save a recovery code instead.</p>}
    </details>
    <details className="security"><summary>Export or delete account</summary>
      <p>Download your profile, journals and synced workspaces for both sample and market data.</p>
      <button className="btn line-btn" disabled={busy||dirty()} onClick={()=>act(async()=>{download('account',await request('export'));return 'Export downloaded.'})}>Download account data</button>
      <h3>Delete account</h3><p>Permanently remove all server data for this account and sign out all devices. Browser-only data stays on this device.</p>
      <form onSubmit={submit('profile','DELETE','Account deleted.')}><label>Type {p.username} to confirm<input required name="check" autoComplete="off"/></label><Password/><button className="btn danger" disabled={busy}>Permanently delete account</button></form>
    </details>
    {message && <p role="status">{message}</p>}
  </section>
}
