import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {migrate} from './database.mjs';
import workspace from '../backend/api/workspace.js';
import {createPool, reportDatabaseError} from '../backend/database/database.js';
if (process.argv.includes('--production')) process.env.NODE_ENV='production';
const prod=process.env.NODE_ENV==='production';
let db;
try{
  db=createPool({schema:process.env.NODE_ENV==='test'?process.env.TRUSTVAULT_TEST_SCHEMA:undefined});
  await migrate(db);
}catch(error){
  reportDatabaseError(error);
  await db?.end();
  process.exit(1);
}
const files=new Map(['/index.html','/css/style.css','/js/workspace.js','/js/preview.js'].map(p=>[p,new URL('../frontend'+p,import.meta.url)]));
files.set('/',files.get('/index.html'));
for(const f of ['pdf.min.mjs','pdf.worker.min.mjs'])files.set('/vendor/'+f.replace('.mjs','.txt'),new URL('../node_modules/pdfjs-dist/legacy/build/'+f,import.meta.url));
const server=http.createServer(async(req,out)=>{
  out.setHeader('X-Content-Type-Options','nosniff');
  out.setHeader('Referrer-Policy','no-referrer');
  out.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' data: blob:; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  const res={setHeader:(k,v)=>out.setHeader(k,v),status(n){out.statusCode=n;return this;},json(data){out.setHeader('Content-Type','application/json');out.end(JSON.stringify(data));}};
  try{
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/api/workspace')return await workspace(req,res,db,{insecureLocal:!prod});
    if(!['HEAD','GET'].includes(req.method)||!files.has(path))return res.status(404).json({error:'Unavailable.'});
    const mime=path.endsWith('.css')?'text/css':path.endsWith('.js')?'text/javascript':path.endsWith('.txt')?'text/plain':'text/html';
    out.setHeader('Content-Type',mime+'; charset=utf-8');out.end(req.method==='HEAD'?undefined:await readFile(files.get(path)));
  }catch{console.error('TrustVault request failed.');if(!out.headersSent)res.status(500).json({error:'Action could not complete.'});else out.end();}
});
server.on('error',async()=>{
  console.error('Unable to listen on the configured port.');
  await db.end();
  process.exitCode=1;
});
for(const signal of ['SIGINT','SIGTERM']) {
  process.once(signal,()=>server.close(()=>void db.end()));
}
const port=Number(process.env.PORT||3000);
server.listen(port,prod?'0.0.0.0':'127.0.0.1',()=>console.log('TrustVault listening on port',server.address().port));
