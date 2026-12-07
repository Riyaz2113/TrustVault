const actions = new Set(['signup','login','logout','list','upload','view','download','sharing','share','revoke','delete','trail']);
const account = /^[a-z][a-z0-9_.-]{2,39}$/;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const base64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
const random = size => hex(crypto.getRandomValues(new Uint8Array(size)));
const error = (status, message) => ({status, error:message});
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const enc = new TextEncoder();
async function hash(value) { return hex(await crypto.subtle.digest('SHA-256',enc.encode(value))); }
async function verifier(password,salt) {
  const key = await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt),iterations:600000},key,256));
}
function equal(a,b) {
  if (a.length!==b.length) return false;
  let diff=0;
  for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
function uploadArgs(b) {
  const filename = typeof b.filename==='string' ? b.filename.trim() : '';
  if (!filename || filename.length>160 || /[\u0000-\u001f\u007f/\\]/.test(filename)) return null;
  if (typeof b.original!=='string' || !b.original.length || b.original.length>2796204 || !base64.test(b.original)) return null;
  const size=b.original.length*3/4-(b.original.endsWith('==')?2:b.original.endsWith('=')?1:0);
  if(size>2097152 || !Array.isArray(b.preview) || b.preview.length<1 || b.preview.length>12) return null;
  let total=0;
  for(const page of b.preview) {
    if(typeof page!=='string' || (total+=page.length)>3000000 || !page.startsWith('/9j/') || !base64.test(page)) return null;
  }
  return {filename,original:b.original,preview:b.preview,size};
}
export async function serve(req,res,db,options={}) {
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  const fail=(code,message)=>res.status(code).json({error:message});
  // Browser forms and cross-origin fetches cannot set this header without preflight.
  const headers=Object.fromEntries(Object.entries(req.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
  if(req.method!=='POST') return fail(405,'Use POST.');
  if(headers['x-trustvault-request']!=='1' || headers['sec-fetch-site']==='cross-site') return fail(403,'Request refused.');
  const b=req.body||{}, verb=b.action;
  if(!actions.has(verb)) return fail(400,'Unknown action.');
  const query=async(sql,params)=>(await db.query(sql,params)).rows;
  const cookieName=options.insecureLocal?'tv_dev':'__Host-tv_session';
  const setSession=(value,ttl)=>res.setHeader('Set-Cookie',cookieName+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+ttl+(options.insecureLocal?'':'; Secure'));
  if(verb==='signup' || verb==='login') {
    const name=normalize(b.username), pw=b.password;
    if(!account.test(name) || typeof pw!=='string' || pw.length>128 || !pw.length || (verb==='signup' && pw.length<12))
      return fail(400,'Use a 3–40 character username starting with a letter and a 12–128 character password.');
    const [budget]=await query('SELECT tv_budget($1) AS ok',[name]);
    if(!budget.ok) {
      await query("SELECT tv_record(NULL,$1,NULL,'limited',jsonb_build_object('attempted',$2::text))",[verb,name]);
      return fail(429,'Too many attempts. Try again in ten minutes.');
    }
    if(verb==='signup'){
      const salt=random(16), digest=await verifier(pw,salt);
      const [row]=await query('SELECT tv_register($1,$2,$3) AS ok',[name,salt,digest]);
      return row.ok ? res.status(201).json({created:true}) : fail(409,'Username unavailable.');
    }
    const [user]=await query('SELECT salt,verifier FROM tv_account WHERE handle=$1',[name]);
    const digest=await verifier(pw,user?.salt||'00000000000000000000000000000000');
    if(!equal(digest,user?.verifier||'0'.repeat(64)) || !user) {
      await query("SELECT tv_record(NULL,'login',NULL,'denied',jsonb_build_object('attempted',$1::text))",[name]);
      return fail(401,'Username or password is incorrect.');
    }
    const token=random(32);
    await query('SELECT tv_login($1,$2)',[name,await hash(token)]);
    setSession(token,28800);
    return res.json({actor:name});
  }
  let args={},doc=null;
  if(!['list','logout','upload'].includes(verb)){
    if(typeof b.id!=='string'||!uuid.test(b.id)) return fail(404,'Document unavailable.');
    doc=b.id;
  }
  if(verb==='upload'){
    args=uploadArgs(b);
    if(!args) return fail(400,'Choose a file up to 2 MiB with 1–12 preview pages.');
  }
  if(verb==='share'||verb==='revoke'){
    args.recipient=normalize(b.recipient);
    if(!account.test(args.recipient)) return fail(400,'Enter a valid recipient username.');
    if(verb==='share'){
      if(!['view','download'].includes(b.level)) return fail(400,'Choose view or download.');
      args.level=b.level;
    }
  }
  if(verb==='trail' && b.before!=null){
    if(!Number.isSafeInteger(b.before)||b.before<1) return fail(400,'Invalid page cursor.');
    args.before=b.before;
  }
  const cookie=req.cookies?.[cookieName] || String(headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  const sid=typeof cookie==='string' && /^[a-f0-9]{64}$/.test(cookie) ? await hash(cookie) : '';
  const [row]=await query('SELECT tv_act($1,$2,$3::uuid,$4::jsonb) AS result',[sid,verb,doc,JSON.stringify(args)]);
  const result=row?.result || error(500,'Action unavailable.');
  if(result.error) return fail(result.status,result.error);
  if(verb==='logout') setSession('',0);
  return res.json(result);
}
