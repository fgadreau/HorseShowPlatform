import assert from 'node:assert/strict';
import test from 'node:test';
import {createInvitationEmailHandler} from '../supabase/functions/send-invitation-email/handler.mjs';
import {invitationEmail} from '../supabase/functions/send-invitation-email/email.mjs';

const invitationId = '10000000-0000-4000-8000-000000000001';
const details = {email: 'new.manager@example.test', role: 'secretary', token: 'safe-token', organization_name: 'Association <HSP>'};
const env = {
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_ANON_KEY: 'public-key',
  RESEND_API_KEY: 'resend-key',
  HSP_APP_URL: 'https://horseshowplatform.com/',
};

function harness({authorized = true, resendOk = true} = {}) {
  const calls = [];
  const client = {
    auth: {getUser: async token => ({data: {user: authorized && token === 'user-token' ? {id: 'admin'} : null}, error: authorized ? null : {message: 'bad token'}})},
    rpc: async (name, args) => {
      calls.push({kind: 'rpc', name, args});
      if (name === 'association_team_invitation_email_details') return authorized ? {data: [details], error: null} : {data: null, error: {message: 'forbidden'}};
      return {data: null, error: null};
    },
  };
  const handler = createInvitationEmailHandler({
    createClient: () => client,
    env,
    fetchImpl: async (url, options) => { calls.push({kind: 'fetch', url, options, body: JSON.parse(options.body)}); return {ok: resendOk}; },
  });
  return {handler, calls};
}

test('sends only database-derived invitation details with an idempotency key', async () => {
  const {handler, calls} = harness();
  const response = await handler(new Request('https://functions.test/send-invitation-email', {
    method: 'POST',
    headers: {Authorization: 'Bearer user-token', Origin: 'https://preprod.horseshowplatform.com', 'Content-Type': 'application/json'},
    body: JSON.stringify({invitationId, locale: 'fr'}),
  }));
  assert.equal(response.status, 200);
  const sent = calls.find(call => call.kind === 'fetch');
  assert.deepEqual(sent.body.to, [details.email]);
  assert.equal(sent.options.headers['Idempotency-Key'], 'association-invitation/safe-token/fr');
  assert.match(sent.body.text, /https:\/\/preprod\.horseshowplatform\.com\/\?invitation=1/);
  assert(calls.some(call => call.name === 'mark_association_team_invitation_sent'));
});

test('rejects caller-controlled recipient fields and unauthenticated calls', async () => {
  const {handler, calls} = harness();
  const badBody = await handler(new Request('https://functions.test/send-invitation-email', {
    method: 'POST', headers: {Authorization: 'Bearer user-token', 'Content-Type': 'application/json'},
    body: JSON.stringify({invitationId, locale: 'fr', email: 'attacker@example.test'}),
  }));
  assert.equal(badBody.status, 400);
  const noAuth = await handler(new Request('https://functions.test/send-invitation-email', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({invitationId, locale: 'fr'}),
  }));
  assert.equal(noAuth.status, 401);
  assert.equal(calls.filter(call => call.kind === 'fetch').length, 0);
});

test('escapes association content in accessible HTML and includes plain text', () => {
  const message = invitationEmail(details, 'https://horseshowplatform.com/?invitation=safe-token', 'en');
  assert.doesNotMatch(message.html, /<HSP>/);
  assert.match(message.html, /Association &lt;HSP&gt;/);
  assert.match(message.html, /<html lang="en"/);
  assert.match(message.text, /Association <HSP>/);
});
