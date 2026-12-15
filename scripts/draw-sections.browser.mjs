import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { expect } from '@playwright/test';
import { serverlessBrowser } from '../server/vet/serverless-browser.mjs';

const html = `<!doctype html><html><body><main id="root"></main><script type="module">
import React from 'react'; import {createRoot} from 'react-dom/client';
import {DrawSectionsEditor} from '/src/features/controlRoom/DrawSectionsEditor.tsx';
import '/src/styles.css';
const classes=[{id:'c1',block_id:'b',name:'Classe A'},{id:'c2',block_id:'b',name:'Classe B'}];
const entries=[{id:'e1',class_id:'c1',horse_id:'h1',rider_contact_id:'r1',owner_contact_id:'o1',payer_contact_id:'o1',status:'active',created_at:'2026-01-01',is_late:false},
{id:'e2',class_id:'c2',horse_id:'h1',rider_contact_id:'r1',owner_contact_id:'o1',payer_contact_id:'o1',status:'active',created_at:'2026-01-02',is_late:false},
{id:'e3',class_id:'c2',horse_id:'h2',rider_contact_id:'r2',owner_contact_id:'o2',payer_contact_id:'o2',status:'active',created_at:'2026-01-03',is_late:false}];
const horses=[{id:'h1',name:'Cheval Un'},{id:'h2',name:'Cheval Deux'}],contacts=[{id:'r1',first_name:'Alex',last_name:'Un'},{id:'r2',first_name:'Sam',last_name:'Deux'}];
const loadConfig=async()=>({sections:[],overrides:{}});const saveConfig=async(_id,cfg)=>{window.saved=cfg};
createRoot(document.getElementById('root')).render(React.createElement(DrawSectionsEditor,{block:{id:'b',name:'Bloc'},classes,entries,horses,contacts,locale:'fr',onClose:()=>{},onSaved:()=>{},loadConfig,saveConfig}));
</script></body></html>`;

const server = await createServer({configFile:false, envDir:false, plugins:[react(),{name:'fixture',configureServer(dev){dev.middlewares.use('/sections-test', async (_req,res,next)=>{try{res.setHeader('Content-Type','text/html');res.end(await dev.transformIndexHtml('/sections-test',html));}catch(error){next(error)}})}}],server:{host:'127.0.0.1',port:5218,strictPort:true}});
let browser;
try {
  await server.listen();
  browser = await serverlessBrowser.launch();
  const page = await browser.newPage({viewport:{width:1200,height:900}});
  await page.goto('http://127.0.0.1:5218/sections-test');
  await page.getByRole('button',{name:'Ajouter une section'}).click();
  await page.getByRole('button',{name:'Ajouter une section'}).click();
  const sections = page.locator('fieldset');
  await sections.nth(0).getByLabel('Sous-titre').fill('Priorité');
  await sections.nth(0).getByLabel('Classe A').check();
  await sections.nth(1).getByLabel('Sous-titre').fill('Autres');
  await sections.nth(1).getByLabel('Classe B').check();
  for (const width of [1200, 390]) {
    await page.setViewportSize({width, height:900});
    for (const label of await sections.nth(0).locator('.draw-section-class-option').all()) {
      const box = await label.locator('input').boundingBox();
      const text = await label.locator('span').boundingBox();
      assert(box && text);
      assert.equal(box.width, 18);
      assert.equal(box.height, 18);
      assert(box.x + box.width < text.x);
      assert(Math.abs((box.y + box.height / 2) - (text.y + text.height / 2)) < 2);
    }
  }
  const team1 = page.getByLabel(/Cheval Un · Alex Un/);
  const team2 = page.getByLabel(/Cheval Deux · Sam Deux/);
  await expect(team1.locator('option[value="auto"]')).toContainText('Section 1');
  await expect(team2.locator('option[value="auto"]')).toContainText('Section 2');
  await team1.selectOption({label:'Section 2 — Autres'});
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect.poll(()=>page.evaluate(()=>window.saved ?? null)).not.toBeNull();
  const saved = await page.evaluate(()=>window.saved);
  assert.equal(saved.sections.length,2);
  assert.equal(saved.overrides.e1,saved.sections[1].id);
  assert.deepEqual(saved.sections.map(section=>section.classIds),[['c1'],['c2']]);
  console.log('PASS draw sections: class rules, team priority and manual override');
} finally { await browser?.close(); await server.close(); }
