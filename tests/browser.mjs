import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright-core';
import {createTestDatabase} from './database.mjs';

const db=await createTestDatabase();
let browser, server;
async function startServer(port='0'){
  server=spawn(process.execPath,['scripts/server.mjs'],{
    env:{...process.env,PORT:port,NODE_ENV:'test',TRUSTVAULT_TEST_SCHEMA:db.schema},
    stdio:['ignore','pipe','inherit'],
  });
  const lines=createInterface({input:server.stdout});
  const timeout=setTimeout(()=>server.kill(),30000);
  try {
    for await(const line of lines){
      const match=/listening on port (\d+)/.exec(line);
      if(match)return 'http://127.0.0.1:'+match[1];
    }
    throw new Error('PostgreSQL test server did not start.');
  } finally {
    clearTimeout(timeout);
    lines.close();
  }
}
async function stopServer(){
  if(!server?.pid || server.exitCode!==null || server.signalCode!==null)return;
  const exited=new Promise(resolve=>server.once('exit',resolve));
  server.kill();
  await exited;
}

try{
  const url=await startServer();
  browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  const owner=await browser.newPage(), viewer=await browser.newPage();
  for(const [page,username] of [[owner,'ui_owner'],[viewer,'ui_viewer']]){
    await page.goto(url);await page.getByRole('button',{name:'Create an account'}).click();
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill('unique fixture password for UI');
    await page.getByRole('button',{name:'Create account',exact:true}).click();
    await page.getByRole('heading',{name:'My documents'}).waitFor();
  }
  const text=Buffer.from('Confidential acceptance fixture.');
  await owner.locator('#file').setInputFiles({name:'fixture.txt',mimeType:'text/plain',buffer:text});
  const doc=owner.locator('article').filter({hasText:'fixture.txt'});
  await doc.getByText('Sharing',{exact:true}).click();
  await owner.getByLabel('Recipient username').fill('ui_viewer');
  await owner.getByRole('button',{name:'Save access'}).click();
  await owner.getByRole('button',{name:'Revoke'}).waitFor();
  await viewer.reload();await viewer.getByRole('button',{name:'Shared with me'}).click();
  await viewer.getByRole('button',{name:'View',exact:true}).click();
  const img=viewer.getByRole('img',{name:'Page 1 of fixture.txt'});await img.waitFor();
  assert.ok(await img.evaluate(async i=>{await i.decode();return i.naturalWidth>0;}));
  await viewer.getByRole('button',{name:'Close dialog',exact:true}).click();
  assert.equal(await viewer.getByRole('button',{name:'Download',exact:true}).count(),0);
  await owner.getByRole('button',{name:'Revoke'}).click();
  await owner.getByText('Only you can open this document.').waitFor();
  await viewer.getByRole('button',{name:'View',exact:true}).click();
  await viewer.getByText('Document unavailable.').waitFor();
  await owner.getByRole('button',{name:'Close dialog',exact:true}).click();
  const dl=owner.waitForEvent('download');
  await doc.getByRole('button',{name:'Download'}).click();
  const file=await dl;assert.deepEqual(await readFile(await file.path()),text);
  // Chromium generates a real PDF, then TrustVault's pinned renderer rasterizes it.
  const sample=await browser.newPage();await sample.setContent('<p>Board meeting notes</p>');
  const pdf=await sample.pdf();await sample.close();
  await owner.locator('#file').setInputFiles({name:'minutes.pdf',mimeType:'application/pdf',buffer:pdf});
  const uploaded=owner.locator('article').filter({hasText:'minutes.pdf'});
  try{await uploaded.waitFor({timeout:15000});}catch(e){throw Error('PDF upload: '+await owner.locator('#notice').textContent(),{cause:e});}
  await uploaded.getByText('View',{exact:true}).click();
  const pdfImage=owner.getByRole('img',{name:'Page 1 of minutes.pdf'});await pdfImage.waitFor();
  assert.ok(await pdfImage.evaluate(async i=>{await i.decode();return i.naturalWidth>0;}));
  await owner.getByRole('button',{name:'Close dialog',exact:true}).click();
  await doc.getByRole('button',{name:'Audit trail'}).click();
  await owner.getByText('Ledger integrity verified').waitFor();
  await owner.getByRole('button',{name:'Close dialog',exact:true}).click();
  await stopServer();
  await startServer(new URL(url).port);
  await owner.reload();
  await uploaded.waitFor();
  await doc.getByRole('button',{name:'Delete',exact:true}).click();
  await owner.getByRole('button',{name:'Delete document',exact:true}).click();
  await owner.getByRole('button',{name:'Deleted',exact:true}).click();
  await doc.getByRole('button',{name:'Audit trail'}).click();
  await owner.getByText('Ledger integrity verified').waitFor();
  await owner.getByRole('button',{name:'Close dialog',exact:true}).click();
  await owner.getByRole('button',{name:'Sign out'}).click();
  await owner.getByRole('heading',{name:'Sign in'}).waitFor();
  console.log('PASS: two accounts, text and PDF upload, preview, exact original, sharing, stale view after revocation, restart persistence, deletion, audit, logout');
}finally{
  try { await browser?.close(); }
  finally {
    try { await stopServer(); }
    finally { await db.close(); }
  }
}
