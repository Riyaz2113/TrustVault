import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createTestDatabase} from './database.mjs';
import {migrate} from '../scripts/database.mjs';
import {serve} from '../backend/services/service.js';
let fixture, db;
const sessions={}, password='test-only long passphrase';
const file={filename:'board-notes.txt',original:'cHJpdmF0ZQ==',preview:['/9j/2Q==']};
async function request(action,who,extra={},headers={},client=db){
  const h={};let status=200,data;
  const res={setHeader:(k,v)=>h[k]=v,status(s){status=s;return this;},json(v){data=v;}};
  await serve({method:'POST',headers:{'x-trustvault-request':'1',cookie:sessions[who]||'',...headers},body:{...extra,action}},res,client);
  return {status,data,headers:h};
}
async function ok(action,who,extra){const r=await request(action,who,extra);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
async function upload(){return (await ok('upload','alix',file)).id;}
async function events(id){
  return (await db.query('SELECT actor,action,outcome FROM tv_event WHERE document_id=$1 ORDER BY seq',[id])).rows;
}
before(async()=>{
  fixture=await createTestDatabase();
  db=fixture.pool;
  await Promise.all([migrate(db),migrate(db)]);
  await migrate(db);
  for(const username of ['alix','boone','chen']){
    assert.equal((await request('signup',null,{username,password})).status,201);
    const login=await request('login',null,{username,password});assert.equal(login.status,200);
    assert.match(login.headers['Set-Cookie'],/HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
    sessions[username]=login.headers['Set-Cookie'].split(';')[0];
  }
});
after(()=>fixture?.close());
test('G1 private defaults, scoped lists, uniform refusals for document operations',async()=>{
  const id=await upload();
  assert.ok((await ok('list','alix')).items.some(d=>d.id===id));
  assert.ok(!(await ok('list','chen')).items.some(d=>d.id===id));
  for(const action of ['view','download','trail','sharing','delete','share','revoke']){
    const body={id,recipient:'boone',level:'download',actor:'alix',owner_id:'chen',admin:true};
    const r=await request(action,'chen',body);assert.equal(r.status,404);assert.deepEqual(r.data,{error:'Document unavailable.'});
  }
  assert.equal((await request('view',null,{id})).status,401);
});
test('G2 and G3 same session and identifier reflect upgrades, downgrades and revocation',async()=>{
  const id=await upload();
  const grant=level=>ok('share','alix',{id,recipient:'boone',level});
  await grant('view');
  const r=await request('view','boone',{id});assert.match(r.headers['Cache-Control'],/no-store/);
  assert.deepEqual(r.data,{filename:file.filename,preview:file.preview});
  assert.equal((await request('download','boone',{id})).status,404);
  await grant('download');assert.equal((await ok('download','boone',{id})).original,file.original);
  await grant('view');assert.equal((await request('download','boone',{id})).status,404);
  await ok('revoke','alix',{id,recipient:'boone'});
  for(const action of ['view','download'])assert.equal((await request(action,'boone',{id})).status,404);
  assert.ok(!(await ok('list','boone')).items.some(d=>d.id===id));
});
test('G4 download recipients cannot manage permissions, delete or read the trail',async()=>{
  const id=await upload();await ok('share','alix',{id,recipient:'boone',level:'download'});
  for(const action of ['share','revoke','delete','sharing','trail']){
    assert.equal((await request(action,'boone',{id,recipient:'chen',level:'view'})).status,404);
  }
  await ok('delete','alix',{id});assert.equal((await request('view','alix',{id})).status,404);
  assert.equal((await ok('trail','alix',{id})).verified,true);
  const [row]=(await db.query('SELECT original,preview FROM tv_document WHERE id=$1',[id])).rows;
  assert.deepEqual(row,{original:null,preview:null});
});
test('G5 exactly one row per completed action including refused access and login',async()=>{
  const id=await upload();await ok('share','alix',{id,recipient:'boone',level:'download'});
  await ok('view','boone',{id});await ok('download','boone',{id});await ok('revoke','alix',{id,recipient:'boone'});
  await request('view','boone',{id});await ok('delete','alix',{id});
  assert.deepEqual((await events(id)).map(e=>[e.actor,e.action,e.outcome]),[
    ['alix','upload','allowed'],['alix','share','allowed'],['boone','view','allowed'],['boone','download','allowed'],
    ['alix','revoke','allowed'],['boone','view','denied'],['alix','delete','allowed']]);
  const [total]=(await db.query("SELECT count(*)::int AS n FROM tv_event WHERE actor='alix' AND action='login' AND document_id IS NULL")).rows;
  assert.equal(total.n,1);
  const [stamp]=(await db.query('SELECT occurred FROM tv_event WHERE document_id=$1 LIMIT 1',[id])).rows;
  assert.match(stamp.occurred,/Z$/);
});
test('G5 database refuses mutation, and verifier detects changed content or a missing tail',async()=>{
  const integrity=async(client=db)=>(await client.query('SELECT tv_verify() AS ok')).rows[0].ok;
  for(const sql of ['UPDATE tv_event SET actor=actor','DELETE FROM tv_event WHERE false','TRUNCATE tv_event'])
    await assert.rejects(db.query(sql),/append-only/);
  assert.equal(await integrity(),true);
  for(const change of ["UPDATE tv_event SET actor='corrupt' WHERE seq=1",'DELETE FROM tv_event WHERE seq=(SELECT max(seq) FROM tv_event)']){
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('ALTER TABLE tv_event DISABLE TRIGGER tv_event_freeze');
      await client.query(change);
      assert.equal(await integrity(client),false);
    } finally {
      try { await client.query('ROLLBACK'); } finally { client.release(); }
    }
  }
  assert.equal(await integrity(),true);
});
test('G5 audit failure rolls back permission changes',async()=>{
  const id=await upload();
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM tv_head');
    await assert.rejects(request('share','alix',{id,recipient:'boone',level:'download'},{},client));
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
  // Also exercise an autocommit failure so the application transaction itself must undo its write.
  await db.query('ALTER TABLE tv_event ADD CONSTRAINT tv_test_failure CHECK (action <> \'share\') NOT VALID');
  try{await assert.rejects(request('share','alix',{id,recipient:'boone',level:'download'}));}
  finally{await db.query('ALTER TABLE tv_event DROP CONSTRAINT tv_test_failure');}
  assert.equal((await request('view','boone',{id})).status,404);
  assert.equal((await events(id)).filter(e=>e.action==='share').length,0);
});
test('security boundaries for CSRF, invalid input, expiration and logout',async()=>{
  const id=await upload();
  assert.equal((await request('delete','alix',{id},{'x-trustvault-request':''})).status,403);
  assert.equal((await request('delete','alix',{id},{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await request('share','alix',{id,recipient:'chen',level:'owner'})).status,400);
  assert.equal((await request('login',null,{username:'chen',password:'incorrect'})).status,401);
  assert.equal((await request('upload','alix',{...file,filename:'folder/file'})).status,400);
  await ok('logout','chen');assert.equal((await request('list','chen')).status,401);
  await db.query("UPDATE tv_session SET expires=now()-interval '1 second' WHERE actor='boone'");
  assert.equal((await request('list','boone')).status,401);
});
