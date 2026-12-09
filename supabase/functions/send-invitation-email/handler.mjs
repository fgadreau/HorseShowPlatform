import {invitationEmail} from './email.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_ORIGINS = ['https://preprod.horseshowplatform.com', 'https://horseshowplatform.com', 'http://localhost:5173'];
const envValue = (env, name) => typeof env?.get === 'function' ? env.get(name) : env?.[name];
const namedKey = (env, modernName, legacyName) => {
  const modern = envValue(env, modernName);
  if (modern) {
    try { const parsed = JSON.parse(modern); if (parsed.default) return parsed.default; } catch {/* Use the legacy fallback. */}
  }
  return envValue(env, legacyName) ?? '';
};
const json = (status, code, headers = {}) => new Response(JSON.stringify({ok: status >= 200 && status < 300, code}), {
  status,
  headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers},
});

function appUrl(env, origin) {
  const configured = origin ?? envValue(env, 'HSP_APP_URL') ?? 'https://horseshowplatform.com/';
  const url = new URL(configured);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw Error('ASSOCIATION_INVITATION_CONFIGURATION');
  url.searchParams.set('invitation', '1');
  return url.toString();
}

export function createInvitationEmailHandler({createClient, fetchImpl = fetch, env = Deno.env} = {}) {
  if (typeof createClient !== 'function') throw Error('ASSOCIATION_INVITATION_CONFIGURATION');
  const origins = new Set((envValue(env, 'INVITATION_ALLOWED_ORIGINS') ?? DEFAULT_ORIGINS.join(',')).split(',').map(value => value.trim()).filter(Boolean));
  return async request => {
    const origin = request.headers.get('Origin');
    const cors = origin && origins.has(origin) ? {'Access-Control-Allow-Origin': origin, Vary: 'Origin'} : {};
    if (origin && !origins.has(origin)) return json(403, 'ASSOCIATION_INVITATION_ORIGIN', cors);
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: {...cors, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '600'}});
    if (request.method !== 'POST') return json(405, 'ASSOCIATION_INVITATION_METHOD', {...cors, Allow: 'POST'});

    const authorization = request.headers.get('Authorization') ?? '';
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return json(401, 'ASSOCIATION_INVITATION_AUTH', cors);
    let body;
    try { body = await request.json(); } catch { return json(400, 'ASSOCIATION_INVITATION_REQUEST', cors); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || !UUID.test(body.invitationId ?? '') || !['fr', 'en'].includes(body.locale) || Object.keys(body).some(key => !['invitationId', 'locale'].includes(key))) return json(400, 'ASSOCIATION_INVITATION_REQUEST', cors);

    const url = envValue(env, 'SUPABASE_URL') ?? '';
    const publicKey = namedKey(env, 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
    const resendKey = envValue(env, 'RESEND_API_KEY') ?? '';
    if (!url || !publicKey || !resendKey) return json(503, 'ASSOCIATION_INVITATION_CONFIGURATION', cors);
    const client = createClient(url, publicKey, {global: {headers: {Authorization: authorization}}, auth: {persistSession: false, autoRefreshToken: false}});
    const {data: authData, error: authError} = await client.auth.getUser(token);
    if (authError || !authData?.user) return json(401, 'ASSOCIATION_INVITATION_AUTH', cors);
    const {data, error} = await client.rpc('association_team_invitation_email_details', {p_invitation: body.invitationId});
    const details = Array.isArray(data) ? data[0] : data;
    if (error || !details) return json(403, 'ASSOCIATION_INVITATION_FORBIDDEN', cors);

    let message;
    try { message = invitationEmail(details, appUrl(env, origin), body.locale); }
    catch { return json(503, 'ASSOCIATION_INVITATION_CONFIGURATION', cors); }
    let resend;
    try {
      resend = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `association-invitation/${details.token}/${body.locale}`},
        body: JSON.stringify({
          from: envValue(env, 'INVITATION_FROM_EMAIL') ?? 'Horse Show Platform <equipe@horseshowplatform.com>',
          to: [details.email],
          reply_to: envValue(env, 'INVITATION_REPLY_TO') ?? 'support@horseshowplatform.com',
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15000) : undefined,
      });
    } catch { return json(503, 'ASSOCIATION_INVITATION_EMAIL_UNAVAILABLE', cors); }
    if (!resend.ok) return json(503, 'ASSOCIATION_INVITATION_EMAIL_UNAVAILABLE', cors);
    const {error: markError} = await client.rpc('mark_association_team_invitation_sent', {p_invitation: body.invitationId, p_token: details.token});
    if (markError) return json(503, 'ASSOCIATION_INVITATION_EMAIL_UNAVAILABLE', cors);
    return json(200, 'ASSOCIATION_INVITATION_SENT', cors);
  };
}
