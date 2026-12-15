import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, expect } from '@playwright/test';
import { serverlessBrowser } from '../server/vet/serverless-browser.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

mkdirSync('.tmp/association-settings-ui', { recursive: true });
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="root" style="max-width:1120px;margin:24px auto;padding:16px"></main><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';import {SettingsView} from '/src/features/settings/SettingsView.tsx';import '/src/styles.css';
import {buildExternalMembershipFields,buildHorseExternalIdentifierFields} from '/src/features/dashboard/shared.tsx';
window.calls=[];window.teamLoads=0;window.billingLoads=0;const locale=new URLSearchParams(location.search).get('locale')||'fr';
const organization={id:'org',name:'Association équestre des Laurentides',slug:'laurentides',short_name:'AEL',country:'CA',state:'QC',currency:'CAD',tax_rate:14.975,tax_name:'TPS',tax_number:'TPS-TEST',secondary_tax_name:'TVQ',secondary_tax_number:'TVQ-TEST',back_number_policy:'horse'};
const opt={issuer_type:'provincial_territorial_sport_organization',country_code:'CA',is_active:true,metadata:{equestrian_canada_partner:true}};
const issuers=[
  {id:'nrha',code:'NRHA',name:'National Reining Horse Association',is_active:true},
  {...opt,id:'cq',code:'CHEVAL_QUEBEC',name:'Cheval Québec',subdivision_code:'CA-QC'},
  {...opt,id:'yukon',code:'EQUINE_ASSOCIATION_OF_YUKON',name:'Equine Association of Yukon',subdivision_code:'CA-YT'},
  {...opt,id:'unlisted',code:'UNLISTED',name:'Unlisted partner',metadata:{}},
  {id:'aqha',code:'AQHA',name:'American Quarter Horse Association',issuer_type:'breed_registry',is_active:true},
];
window.membershipOptions=buildExternalMembershipFields('rider',issuers,[]).map(field=>field.organization.code);
window.existingMembershipOptions=buildExternalMembershipFields('rider',issuers,[],[{external_credential_issuer_id:'aqha'}]).map(field=>field.organization.code);
window.horseOptions=buildHorseExternalIdentifierFields(issuers).map(issuer=>issuer.code);
const context={profile:{id:'me',first_name:'Alex',last_name:'Martin',type_user:'admin'},isPlatformAdmin:false,organizationMembers:[{organization_id:'org',user_id:'me',role:'admin'}],organizationDisciplines:[],disciplines:[],disciplineGoverningBodies:[],disciplineCredentialIssuers:[],organizationDisciplineGoverningBodies:[],sanctioningBodies:[],externalCredentialIssuers:[],externalCredentialProducts:[],eligibilityRequirements:[],contacts:[]};
const record=kind=>async(...args)=>window.calls.push({kind,args});
createRoot(document.getElementById('root')).render(React.createElement(SettingsView,{locale,context,organization,externalCredentialIssuers:issuers,healthPolicy:null,healthPolicies:[],membershipRequirements:[],membershipTypes:[],products:[],onRefresh:()=>{},onCreateOrganizationMembershipType:record('createMembership'),onCreateOrganizationProduct:record('createProduct'),onSetExternalMembershipRequirement:record('requirement'),onSetOrganizationHealthPolicy:record('health'),onUpdateOrganizationHealthSettings:record('organization'),onUpdateOrganizationMembershipType:record('updateMembership'),onUpdateOrganizationProduct:record('updateProduct')}));</script></body></html>`;
const server = await createServer({ configFile: false, envDir: false, plugins: [react(), { name: 'settings-test', enforce: 'pre', resolveId(source, importer) {
  if (source === './associationTeamService' && importer?.includes('AssociationTeamSettings')) return '\0team-mock';
  if (source === '../../services/billingFolio' && importer?.includes('MembershipBillingSetup')) return '\0billing-mock';
}, load(id) {
  if (id === '\0team-mock') return `export async function loadAssociationTeam(){window.teamLoads++;return [{id:'admin',profile_id:'me',email:'alex@example.test',display_name:'Alex Martin',role:'admin'}]}export async function saveAssociationRole(){}export async function removeAssociationMember(){}export async function inviteAssociationMember(){}`;
  if (id === '\0billing-mock') return `export async function billingRpc(){window.billingLoads++;return {types:[],legacy:[],payers:[],can_configure:true}}`;
}, configureServer(server) { server.middlewares.use('/settings-test', async (_req,res,next) => { try { res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml('/settings-test',html)); } catch(error) { next(error); } }); } }], server: { host:'127.0.0.1',port:5204,strictPort:true } });
let browser;
try {
  await server.listen(); browser=process.platform==='linux'?await serverlessBrowser.launch({headless:true}):await chromium.launch(process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true});
  const page=await browser.newPage({viewport:{width:1365,height:1000}});const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  for(const locale of ['fr','en']) {
    const fr=locale==='fr'; await page.goto('http://127.0.0.1:5204/settings-test?locale='+locale);
    await expect(page.locator('[data-settings-card]')).toHaveCount(11);
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(2);
    assert.deepEqual(await page.locator('[data-settings-card]').evaluateAll(nodes=>nodes.map(n=>n.dataset.settingsCard)),['identity','team','memberships','membership-import','membership-billing','products','disciplines','house-ineligibility','credentials','health','profile']);
    assert.equal(await page.locator('.settings-section.is-open').count(),0);
    assert.deepEqual(await page.evaluate(()=>[window.teamLoads,window.billingLoads]),[0,0]);
    const search=page.getByRole('searchbox',{name:fr?'Rechercher un réglage':'Search settings',exact:true});
    await search.fill('  SECRETAIRE  ');
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(1);
    await expect(page.locator('[data-settings-card="team"]')).toBeVisible();
    await search.fill('Coggins');
    await expect(page.locator('[data-settings-card="health"]')).toBeVisible();
    assert.equal(await page.locator('.settings-section.is-open').count(),0,'Search must preserve collapsed state');
    await search.fill('vaccin validité');
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(1);
    await search.fill('xyz-no-match');
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(0);
    await expect(page.getByRole('heading',{name:fr?'Aucun réglage trouvé':'No settings found',exact:true})).toBeVisible();
    await expect(page.getByRole('status')).toContainText(fr?'0 résultat':'0 results');
    await page.getByRole('button',{name:fr?'Effacer la recherche':'Clear search',exact:true}).first().click();
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(2);
    assert.deepEqual(await page.evaluate(()=>[window.teamLoads,window.billingLoads]),[0,0],'Search must not load card services');
    await page.screenshot({path:'.tmp/association-settings-ui/overview-'+locale+'.png'});
    const selector=page.getByLabel(fr?'Accéder à un réglage':'Go to a setting');
    await selector.selectOption('identity');
    const name=page.getByLabel(fr?"Nom de l'association":'Association name',{exact:true});
    await name.fill('Association pilote');
    await search.fill('Coggins');
    await page.getByRole('button',{name:fr?'Effacer la recherche':'Clear search',exact:true}).click();
    await expect(name).toHaveValue('Association pilote');
    await page.locator('[data-settings-card="identity"] > h2 button').click();
    await page.locator('[data-settings-card="identity"] > h2 button').click();
    await expect(name).toHaveValue('Association pilote');
    await page.getByRole('button',{name:fr?'Membres et ventes 4':'Members and sales 4',exact:true}).click();
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(4);
    await selector.selectOption('products');
    await page.getByLabel(fr?'Nom du produit':'Product name',{exact:true}).fill('Foin pilote');
    await page.getByRole('button',{name:fr?'Créer le produit':'Create product',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>window.calls.length)).toBe(1);
    const product=await page.evaluate(()=>window.calls[0]);assert.equal(product.kind,'createProduct');assert.equal(product.args[0].organization_id,'org');assert.equal(product.args[0].name,'Foin pilote');
    await page.getByRole('button',{name:'Association 2',exact:true}).click();await selector.selectOption('identity');await expect(name).toHaveValue('Association pilote');
    await page.getByRole('button',{name:fr?'Enregistrer les infos de facturation':'Save billing information',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>window.calls.length)).toBe(2);
    const saved=await page.evaluate(()=>window.calls[1]);assert.equal(saved.kind,'organization');assert.equal(saved.args[0],'org');assert.equal(saved.args[1].name,'Association pilote');assert.equal(saved.args[1].tax_rate,14.975);assert.equal(saved.args[1].currency,'CAD');assert.equal(saved.args[1].secondary_tax_number,'TVQ-TEST');
    await page.getByRole('button',{name:fr?'Tout voir 11':'View all 11',exact:true}).click();
    await page.getByRole('button',{name:fr?'Tout replier':'Collapse all',exact:true}).click();
    await selector.selectOption('team');await expect(page.getByText('alex@example.test',{exact:true})).toBeVisible();
    await selector.selectOption('membership-billing');await expect(page.getByRole('heading',{name:fr?'Relier les cartes à la facturation':'Connect memberships to billing'})).toBeVisible();
    await selector.selectOption('disciplines');await expect(page.getByText('Répertoires de l’association',{exact:true})).toBeVisible();
    await selector.selectOption('health');await expect(page.getByLabel(fr?"Politique de dossard de l'association":'Association back number policy')).toBeVisible();
    await selector.selectOption('credentials');
    const credentialChoices=page.locator('[data-settings-card="credentials"] .requirement-row');
    await expect(credentialChoices.locator('strong')).toHaveText(fr
      ? ['NRHA · Cavalier','NRHA · Propriétaire du cheval','CHEVAL_QUEBEC · Cavalier','CHEVAL_QUEBEC · Propriétaire du cheval','EQUINE_ASSOCIATION_OF_YUKON · Cavalier','EQUINE_ASSOCIATION_OF_YUKON · Propriétaire du cheval']
      : ['NRHA · Rider','NRHA · Horse owner','CHEVAL_QUEBEC · Rider','CHEVAL_QUEBEC · Horse owner','EQUINE_ASSOCIATION_OF_YUKON · Rider','EQUINE_ASSOCIATION_OF_YUKON · Horse owner']);
    const credentialGroups=page.locator('[data-settings-card="credentials"] .external-membership-group');
    await expect(credentialGroups.locator('legend')).toHaveText(['NRHA',fr?'OPTS':'PTSOs']);
    await expect(credentialGroups.nth(0).getByRole('checkbox')).toHaveCount(2);
    await expect(credentialGroups.nth(1).getByRole('checkbox')).toHaveCount(6);
    const optsToggle=credentialGroups.nth(1).getByRole('checkbox',{name:fr?'Exiger au moins une adhésion OPTS par cavalier':'Require at least one PTSO membership per rider',exact:true});
    await expect(optsToggle).not.toBeChecked();
    await expect(credentialGroups.nth(1).getByRole('checkbox',{name:fr?'Exiger au moins une adhésion OPTS par propriétaire':'Require at least one PTSO membership per horse owner',exact:true})).not.toBeChecked();
    const catalogs=await page.evaluate(()=>[window.membershipOptions,window.existingMembershipOptions,window.horseOptions]);
    assert.deepEqual(catalogs,[
      ['CHEVAL_QUEBEC','EQUINE_ASSOCIATION_OF_YUKON','NRHA'],
      ['AQHA','CHEVAL_QUEBEC','EQUINE_ASSOCIATION_OF_YUKON','NRHA'],
      ['AQHA','NRHA'],
    ]);
    await selector.selectOption('memberships');await expect(page.getByText(fr?'Aucun type de carte configuré.':'No membership type configured.',{exact:true})).toBeVisible();
    await page.setViewportSize({width:390,height:844});await page.screenshot({path:'.tmp/association-settings-ui/mobile-'+locale+'.png'});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.getByRole('button',{name:fr?'Tout voir 11':'View all 11',exact:true}).click();await page.getByRole('button',{name:fr?'Tout replier':'Collapse all',exact:true}).click();
    assert.equal(await page.locator('.settings-section.is-open').count(),0);
    assert.equal(await page.evaluate(()=>window.calls.length),2,'Navigation must never save or mutate settings');
    await search.fill('coggins');
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(1);
    await page.screenshot({path:'.tmp/association-settings-ui/search-mobile-'+locale+'.png'});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.getByRole('button',{name:'Association 2',exact:true}).click();
    await expect(search).toHaveValue('');
    await expect(page.locator('[data-settings-card]:visible')).toHaveCount(2);
    await page.setViewportSize({width:1365,height:1000});
    await page.getByRole('button',{name:fr?'Membres et ventes 4':'Members and sales 4',exact:true}).click();await selector.selectOption('memberships');
    await page.getByLabel(fr?'Nom de la carte':'Membership name',{exact:true}).fill('CA gratuit');
    await page.getByLabel(fr?'Prix':'Price',{exact:true}).fill('0');
    await page.getByRole('checkbox',{name:fr?/Visible dans le catalogue public/:/Visible in the public catalog/}).uncheck();
    await page.getByRole('button',{name:fr?'Créer la carte':'Create membership',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>window.calls.length)).toBe(3);
    const card=await page.evaluate(()=>window.calls[2]);assert.equal(card.kind,'createMembership');assert.equal(card.args[0].is_active,true);assert.equal(card.args[0].is_public,false);assert.equal(card.args[0].price,0);
    await page.getByRole('button',{name:fr?'Tout voir 11':'View all 11',exact:true}).click();
    await selector.selectOption('credentials');
    await optsToggle.click();
    await expect.poll(()=>page.evaluate(()=>window.calls.length)).toBe(4);
    const opts=await page.evaluate(()=>window.calls[3]);
    assert.equal(opts.kind,'requirement');
    assert.deepEqual(opts.args[0],{organization_id:'org',external_credential_issuer_ids:['cq','yukon'],contact_type:'rider',requirement_group_code:'opts',match_rule:'at_least_one',is_required:true});
  }
  assert.deepEqual(errors,[]);console.log('PASS: settings grouping and order, direct selector, collapsible cards, retained drafts, existing save payloads, lazy loads, FR/EN and mobile');
} finally {await browser?.close();await server.close();}
