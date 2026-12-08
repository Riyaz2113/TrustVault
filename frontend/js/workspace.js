import {prepare} from './preview.js';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
let registering=false, tab='owned', state={items:[]}, requestVersion=0;
function notice(message){($( 'dialog').open?$('dialogNote'):$('notice')).textContent=message;}
function signedOut(){
  state={items:[]};$('collection').replaceChildren();if($('dialog').open)$('dialog').close();
  $('identity').hidden=true;$('desk').hidden=true;$('access').hidden=false;$('actor').textContent='';
}
async function api(action,body={}){
  const res=await fetch('/api/workspace',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json','X-TrustVault-Request':'1'},body:JSON.stringify({action,...body})});
  const answer=await res.json();
  if(!res.ok){if(res.status===401 && action!=='login')signedOut();throw Error(answer.error||'Request failed.');}
  return answer;
}
function button(label,fn,cls){
  const b=el('button',label,cls);b.type='button';
  b.onclick=async()=>{b.disabled=true;notice('');try{await fn();}catch(e){notice(e.message);}finally{b.disabled=false;}};
  return b;
}
function modal(title){requestVersion++;$('panel').replaceChildren();$('dialogTitle').textContent=title;$('dialogNote').textContent='';
  if(!$('dialog').open)$('dialog').showModal();return requestVersion;}
$('close').onclick=()=>$('dialog').close();
$('dialog').addEventListener('close',()=>{requestVersion++;$('panel').replaceChildren();});
function setMode(value){
  registering=value;$('authTitle').textContent=$('authSubmit').textContent=value?'Create account':'Sign in';
  $('mode').textContent=value?'Back to sign in':'Create an account';$('hint').hidden=!value;
  $('password').autocomplete=value?'new-password':'current-password';$('password').minLength=value?12:1;
}
$('mode').onclick=()=>{setMode(!registering);notice('');};
$('auth').onsubmit=async e=>{
  e.preventDefault();$('authSubmit').disabled=true;notice('');
  const creds={username:$('username').value,password:$('password').value};
  try{if(registering){await api('signup',creds);setMode(false);}
    await api('login',creds);$('password').value='';await refresh();
  }catch(err){notice(err.message);}finally{$('authSubmit').disabled=false;}
};
$('logout').onclick=async()=>{try{await api('logout');signedOut();notice('Signed out.');}catch(e){notice(e.message);}};
async function refresh(){
  state=await api('list');$('access').hidden=true;$('identity').hidden=false;$('desk').hidden=false;
  $('actor').textContent=state.actor;render();
}
function render(){
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
  const items=state.items.filter(d=>tab==='removed'?d.removed:!d.removed && (tab==='owned' ? d.level==='owner':d.level!=='owner'));
  const list=$('collection');list.replaceChildren();
  if(!items.length)list.append(el('p',({owned:'Your uploaded documents will appear here.',shared:'Documents colleagues share with you will appear here.',removed:'No deleted documents.'})[tab],'empty'));
  for(const d of items){
    const row=el('article',null,'doc'),info=el('div'),bar=el('div',null,'toolbar');
    info.append(el('h3',d.filename),el('p',(d.removed?'Deleted':d.level==='owner'?'Private workspace':d.level+' access · '+d.owner_id)+' · '+Math.max(1,Math.ceil(d.byte_count/1024))+' KB','meta'));
    if(!d.removed){
      bar.append(button('View',()=>view(d)));
      if(d.level!=='view')bar.append(button('Download',()=>download(d)));
      if(d.level==='owner')bar.append(button('Sharing',()=>sharing(d)));
    }
    if(d.level==='owner')bar.append(button('Audit trail',()=>trail(d)));
    if(d.level==='owner'&&!d.removed)bar.append(button('Delete',()=>remove(d),'danger'));
    row.append(info,bar);list.append(row);
  }
}
$('tabs').onclick=e=>{if(e.target.dataset.tab){tab=e.target.dataset.tab;render();}};
$('upload').onclick=()=>$('file').click();
$('file').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  $('upload').disabled=true;notice('Preparing a private preview…');
  try{await api('upload',await prepare(file));tab='owned';await refresh();notice('Document uploaded. Only you have access.');}
  catch(err){notice(err.message);}finally{$('file').value='';$('upload').disabled=false;}
};
async function view(d){
  const version=modal(d.filename);const result=await api('view',{id:d.id});
  if(version!==requestVersion)return;
  result.preview.forEach((page,i)=>{const img=el('img',null,'preview');img.alt='Page '+(i+1)+' of '+d.filename;img.src='data:image/jpeg;base64,'+page;$('panel').append(img);});
}
async function download(d){
  const data=await api('download',{id:d.id});
  const bytes=Uint8Array.from(atob(data.original),c=>c.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
  const a=el('a');a.href=url;a.download=data.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function sharing(d){
  const version=modal('Sharing · '+d.filename);const data=await api('sharing',{id:d.id});
  if(version!==requestVersion)return;
  const form=el('form',null,'formrow'),label=el('label','Recipient username'),input=el('input');input.required=true;label.append(input);
  const permission=el('label','Permission'),select=el('select');select.add(new Option('View only','view'));select.add(new Option('View and download','download'));permission.append(select);
  const save=el('button','Save access','primary');form.append(label,permission,save);
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await api('share',{id:d.id,recipient:input.value,level:select.value});await sharing(d);}catch(err){notice(err.message);}finally{save.disabled=false;}};
  $('panel').append(form);
  for(const g of data.grants){const row=el('div',null,'recipient');row.append(el('span',g.recipient+' · '+g.level),
    button('Revoke',async()=>{await api('revoke',{id:d.id,recipient:g.recipient});await sharing(d);},'danger'));$('panel').append(row);}
  if(!data.grants.length)$('panel').append(el('p','Only you can open this document.','empty'));
}
async function trail(d){
  const version=modal('Audit trail · '+d.filename);
  async function page(before){
    const data=await api('trail',{id:d.id,before});
    if(version!==requestVersion)return;
    if(!before)$('panel').append(el('p',data.verified?'Ledger integrity verified':'Integrity check failed',data.verified?'integrity':'danger'));
    for(const event of data.events){const row=el('div',null,'event');
      row.append(el('strong',event.action+' · '+event.outcome),el('p',(event.actor||'Anonymous')+(event.detail.recipient?' → '+event.detail.recipient:'')+(event.detail.level?' · '+event.detail.level:'')),
        el('p',event.occurred+' · #'+event.seq,'meta'));$('panel').append(row);}
    if(data.events.length===50){const more=button('Earlier events',async()=>{await page(Number(data.events.at(-1).seq));more.remove();});$('panel').append(more);}
  }
  await page(null);
}
function remove(d){
  modal('Delete '+d.filename+'?');
  $('panel').append(el('p','This removes the file and all access grants. Its audit trail stays available.'),
    button('Delete document',async()=>{await api('delete',{id:d.id});$('dialog').close();await refresh();notice('Document deleted.');},'danger'));
}
window.addEventListener('pagehide',()=>{if($('dialog').open)$('dialog').close();});
window.addEventListener('pageshow',e=>{if(e.persisted)refresh().catch(err=>notice(err.message));});
refresh().catch(err=>{signedOut();if(err.message!=='Sign in to continue.')notice(err.message);});
