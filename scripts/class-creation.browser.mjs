import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { serverlessBrowser } from '../server/vet/serverless-browser.mjs';

const html = `<!doctype html><html><body><script type="module">
import { createClass } from '/src/services/supabaseServices.ts';
window.createClass = createClass;
window.rows = [];
window.fakeSupabase = {from(table) {
  if (table === 'class_governing_bodies') return {delete: () => ({eq: async () => ({error: null})})};
  if (table !== 'classes') throw Error('Unexpected table ' + table);
  return {
    select() { let block; const query = {
      eq(_column, value) { block = value; return query; },
      order() { return query; }, limit() { return query; },
      async maybeSingle() { const rows = window.rows.filter(row => row.block_id === block).sort((a,b) => b.sort_order - a.sort_order); return {data: rows[0] ?? null, error: null}; },
    }; return query; },
    insert(payload) { return {select() { return {async single() {
      if (window.injectCollision) { window.injectCollision = false; window.rows.push({...payload, id:'concurrent'}); }
      if (window.rows.some(row => row.block_id === payload.block_id && row.sort_order === payload.sort_order))
        return {data: null, error: {code:'23505', message:'duplicate key violates unique constraint "classes_block_sort_key"'}};
      const row = {...payload, id: crypto.randomUUID()}; window.rows.push(row); return {data: row, error: null};
    }}; }}; },
  };
}};
</script></body></html>`;

const server = await createServer({configFile:false, envDir:false, plugins:[{
  name:'class-fixture', enforce:'pre',
  load(id) { if (id.endsWith('/src/lib/supabase.ts')) return 'export function requireSupabase(){return window.fakeSupabase}'; },
  configureServer(dev) { dev.middlewares.use('/class-test', async (_req,res,next) => { try { res.setHeader('Content-Type','text/html'); res.end(await dev.transformIndexHtml('/class-test',html)); } catch(error) { next(error); } }); },
}], server:{host:'127.0.0.1',port:0}});
let browser;
try {
  await server.listen();
  browser = await serverlessBrowser.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/class-test`);
  await page.waitForFunction(() => window.createClass);
  const result = await page.evaluate(async () => {
    const input = {organization_id:'org', show_id:'show', block_id:'custom', organization_discipline_id:'discipline'};
    const first = await window.createClass({...input, name:'First'});
    const second = await window.createClass({...input, name:'Second'});
    const explicit = await window.createClass({...input, name:'Explicit', sort_order:8});
    const other = await window.createClass({...input, name:'Other block', block_id:'other'});
    const recurringFirst = await window.createClass({...input, name:'Recurring 1', block_id:'recurring', sort_order:1});
    const recurringSecond = await window.createClass({...input, name:'Recurring 2', block_id:'recurring', sort_order:2});
    window.injectCollision = true;
    const concurrent = await window.createClass({...input, name:'Concurrent'});
    let explicitDuplicateRejected = false;
    try { await window.createClass({...input, name:'Duplicate', sort_order:8}); }
    catch (error) { explicitDuplicateRejected = error.code === '23505'; }
    return {first:first.sort_order, second:second.sort_order, explicit:explicit.sort_order,
      other:other.sort_order, recurring:[recurringFirst.sort_order, recurringSecond.sort_order], concurrent:concurrent.sort_order, explicitDuplicateRejected};
  });
  assert.deepEqual(result, {first:1, second:2, explicit:8, other:1, recurring:[1,2], concurrent:10, explicitDuplicateRejected:true});
  console.log('PASS class creation: multiple classes per block, explicit order, separate blocks and concurrent retry');
} finally { await browser?.close(); await server.close(); }
