import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { expect } from '@playwright/test';
import { serverlessBrowser } from '../server/vet/serverless-browser.mjs';

const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main id="root"></main><script type="module">
import React from 'react'; import {createRoot} from 'react-dom/client';
import {AssociationLogoSettings} from '/src/features/settings/AssociationLogoSettings.tsx';
import '/src/styles.css'; import '/src/features/settings/associationSettings.css';
window.row = {id:'org-1',name:'Association A',logo_url:null,short_name:'AEL'}; window.writes=[]; window.refreshes=0;
window.fakeSupabase = {from(table) { if(table!=='organizations') throw Error('unexpected table'); return {update(payload) { let id; return {eq(_key,value) {id=value;return this},select() {return this},async single() {
  if(window.failSave) return {data:null,error:{message:'refused'}};
  window.writes.push({id,payload}); Object.assign(window.row,payload); return {data:{id,logo_url:window.row.logo_url},error:null};
}}}}}};
const query = new URLSearchParams(location.search);
createRoot(document.getElementById('root')).render(React.createElement(AssociationLogoSettings,{organization:window.row,locale:query.has('en')?'en':'fr',canAdminister:!query.has('readonly'),onRefresh:()=>window.refreshes++}));
</script></body></html>`;
const server=await createServer({configFile:false,envDir:false,plugins:[react(),{name:'logo-fixture',enforce:'pre',
  load(id){if(id.endsWith('/src/lib/supabase.ts'))return 'export function requireSupabase(){return window.fakeSupabase}';},
  configureServer(dev){dev.middlewares.use('/logo-test',async(_req,res,next)=>{try{res.setHeader('Content-Type','text/html');res.end(await dev.transformIndexHtml('/logo-test',html));}catch(error){next(error)}})},
}],server:{host:'127.0.0.1',port:0}});
let browser;
try {
  await server.listen(); browser=await serverlessBrowser.launch();
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const url=`http://127.0.0.1:${server.httpServer.address().port}/logo-test`;
  await page.goto(url);
  const input=page.getByLabel('Choisir une image');
  const save=page.getByRole('button',{name:'Enregistrer le logo'});
  await expect(save).toBeDisabled();
  await input.setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('bad')});
  await expect(page.getByRole('alert')).toContainText('PNG, JPEG ou WebP');
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=1200;c.height=600;const x=c.getContext('2d');x.fillStyle='#482b47';x.fillRect(0,0,1200,600);return c.toDataURL('image/png').split(',')[1]});
  await input.setInputFiles({name:'logo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await expect(page.getByAltText('Logo de Association A')).toBeVisible();
  const info=await page.locator('.association-logo-preview img').evaluate(img=>({src:img.src,width:img.naturalWidth,height:img.naturalHeight}));
  assert(info.src.startsWith('data:image/')); assert.equal(info.width,800); assert.equal(info.height,400);
  await save.click(); await expect(page.getByRole('status')).toHaveText('Logo enregistré.');
  const writes=await page.evaluate(()=>({writes:window.writes,refreshes:window.refreshes,row:window.row}));
  assert.equal(writes.writes.length,1); assert.equal(writes.writes[0].id,'org-1');
  assert.deepEqual(Object.keys(writes.writes[0].payload),['logo_url']); assert.equal(writes.row.short_name,'AEL'); assert.equal(writes.refreshes,1);
  await page.getByRole('button',{name:'Retirer le logo'}).click(); await expect(page.getByText('Aucun logo')).toBeVisible();
  await page.getByRole('button',{name:'Annuler'}).click(); await expect(page.getByAltText('Logo de Association A')).toBeVisible();
  await page.getByRole('button',{name:'Retirer le logo'}).click(); await save.click();
  await expect(page.getByRole('status')).toHaveText('Logo enregistré.'); assert.equal(await page.evaluate(()=>window.row.logo_url),null);
  await input.setInputFiles({name:'logo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.evaluate(()=>window.failSave=true); await save.click(); await expect(page.getByRole('alert')).toContainText('Impossible d’enregistrer');
  assert.equal(await page.evaluate(()=>window.row.logo_url),null);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.goto(url+'?en&readonly'); await expect(page.getByText('Only administrators can change the logo.')).toBeVisible();
  assert.equal(await page.locator('input[type=file]').count(),0);
  console.log('PASS association logo: upload, preview, resizing, save, remove, cancel, errors and read-only access');
} finally {await browser?.close();await server.close();}
