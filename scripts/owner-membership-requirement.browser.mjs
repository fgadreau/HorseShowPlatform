import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { serverlessBrowser } from "../server/vet/serverless-browser.mjs";

const html = `<!doctype html><html><body><main id="root"></main><main id="settings"></main><script type="module">
import React from 'react';
import {createRoot} from 'react-dom/client';
import {DisciplineRequirementsSettings} from '/src/features/settings/DisciplineRequirementsSettings.tsx';
import {SettingsView} from '/src/features/settings/SettingsView.tsx';
import '/src/styles.css';
window.calls=[];window.settingCalls=[];
const organization={id:'org',name:'Association test',slug:'association-test',country:'CA',state:'QC',currency:'CAD',tax_rate:14.975,back_number_policy:'horse'};
const context={
  profile:{id:'profile'},
  isPlatformAdmin:false,
  organizationMembers:[{organization_id:'org',user_id:'profile',role:'admin'}],
  organizationDisciplines:[{id:'directory',organization_id:'org',discipline_id:'reining',is_active:true,is_default:true}],
  disciplines:[{id:'reining',name:'Reining'}],
  disciplineGoverningBodies:[],
  disciplineCredentialIssuers:[{discipline_id:'reining',external_credential_issuer_id:'aqr',is_active:true}],
  organizationDisciplineGoverningBodies:[],
  sanctioningBodies:[],
  externalCredentialIssuers:[{id:'aqr',code:'AQR',name:'Association québécoise de reining',issuer_type:'sanctioning_organization'}],
  externalCredentialProducts:[],
  eligibilityRequirements:[
    {id:'host-rider',organization_id:'org',organization_discipline_id:'directory',requirement_type:'host_membership',subject_type:'rider',is_active:true,is_required:true},
    {id:'aqr-rider',organization_id:'org',organization_discipline_id:'directory',requirement_type:'external_contact_credential',subject_type:'rider',external_credential_issuer_id:'aqr',credential_product_id:null,requirement_group_code:null,is_active:true,is_required:true}
  ]
};
createRoot(document.getElementById('root')).render(React.createElement(DisciplineRequirementsSettings,{context,organization,onRefresh:()=>{}}));
const riderRequirement={id:'show-aqr-rider',organization_id:'org',external_credential_issuer_id:'aqr',contact_type:'rider',identifier_type:'membership',requirement_group_code:null,match_rule:'all',validity_rule:'active_on_reference_date',enforcement_mode:'blocking',is_required:true,metadata:{}};
const noop=async()=>{};
createRoot(document.getElementById('settings')).render(React.createElement(SettingsView,{locale:'fr',context,organization,externalCredentialIssuers:context.externalCredentialIssuers,healthPolicy:null,healthPolicies:[],membershipRequirements:[riderRequirement],membershipTypes:[],products:[],onRefresh:()=>{},onCreateOrganizationMembershipType:noop,onCreateOrganizationProduct:noop,onSetExternalMembershipRequirement:async input=>window.settingCalls.push(input),onSetOrganizationHealthPolicy:noop,onUpdateOrganizationHealthSettings:noop,onUpdateOrganizationMembershipType:noop,onUpdateOrganizationProduct:noop}));
</script></body></html>`;

const server = await createServer({
  configFile: false,
  envDir: false,
  plugins: [react(), {
    name: "owner-membership-requirement-test",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "../../services/supabaseServices" && importer?.includes("DisciplineRequirementsSettings")) return "\0eligibility-services";
    },
    load(id) {
      if (id === "\0eligibility-services") return `
        const record=(kind,input)=>{window.calls.push({kind,input});return Promise.resolve(input)};
        export const configureOrganizationDiscipline=input=>record('configure',input);
        export const createEligibilityRequirement=input=>record('create',input);
        export const setOrganizationDisciplineGoverningBody=input=>record('governing',input);
        export const updateEligibilityRequirement=(id,input)=>record('update',{id,...input});
      `;
    },
    configureServer(viteServer) {
      viteServer.middlewares.use("/owner-membership-test", async (_request, response, next) => {
        try {
          response.setHeader("Content-Type", "text/html");
          response.end(await viteServer.transformIndexHtml("/owner-membership-test", html));
        } catch (error) {
          next(error);
        }
      });
    },
  }],
  server: { host: "127.0.0.1", port: 5213, strictPort: true },
});

let browser;
try {
  await server.listen();
  browser = process.platform === "linux"
    ? await serverlessBrowser.launch({ headless: true })
    : await chromium.launch(process.platform === "win32" ? { channel: "chrome", headless: true } : { headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(`PAGE ERROR: ${error.message}`);
  });
  await page.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  await page.goto("http://127.0.0.1:5213/owner-membership-test", { timeout: 30000 });

  const riderAqr = page.getByRole("checkbox", { name: "Adhésion du cavalier — Association québécoise de reining", exact: true });
  const ownerAqr = page.getByRole("checkbox", { name: "Adhésion du propriétaire du cheval — Association québécoise de reining", exact: true });
  await expect(riderAqr).toBeChecked();
  await expect(ownerAqr).not.toBeChecked();
  await ownerAqr.click();
  await expect.poll(() => page.evaluate(() => window.calls.length)).toBe(1);
  const ownerRequirement = await page.evaluate(() => window.calls[0]);
  assert.equal(ownerRequirement.kind, "create");
  assert.equal(ownerRequirement.input.requirement_type, "external_contact_credential");
  assert.equal(ownerRequirement.input.subject_type, "owner");
  assert.equal(ownerRequirement.input.external_credential_issuer_id, "aqr");

  const ownerHost = page.getByRole("checkbox", { name: "Exiger une carte de membre active de Association test pour le propriétaire du cheval", exact: true });
  await ownerHost.click();
  await expect.poll(() => page.evaluate(() => window.calls.length)).toBe(2);
  assert.equal(await page.evaluate(() => window.calls[1].input.subject_type), "owner");

  await page.getByRole("button", { name: /^Règles et conformité/ }).click();
  await page.getByLabel("Accéder à un réglage").selectOption("credentials");
  const showLevelRequirements = page.locator('[data-settings-card="credentials"] input[type="checkbox"]');
  await expect(showLevelRequirements).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: /AQR · Cavalier/ })).toBeChecked();
  const showOwnerAqr = page.getByRole("checkbox", { name: /AQR · Propriétaire du cheval/ });
  await expect(showOwnerAqr).not.toBeChecked();
  await showOwnerAqr.click();
  await expect.poll(() => page.evaluate(() => window.settingCalls.length)).toBe(1);
  const showOwnerRequirement = await page.evaluate(() => window.settingCalls[0]);
  assert.equal(showOwnerRequirement.contact_type, "owner");
  assert.equal(showOwnerRequirement.external_credential_issuer_id, "aqr");
  assert.equal(showOwnerRequirement.is_required, true);
  assert.deepEqual(errors, []);
  console.log("PASS: rider and horse-owner membership requirements are independently configurable at show and discipline levels");
} finally {
  await browser?.close();
  await server.close();
}
