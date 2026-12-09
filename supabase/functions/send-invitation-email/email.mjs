const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

const oneLine = (value, fallback = '') => String(value ?? fallback).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

const roleLabel = (role, fr) => ({
  admin: fr ? 'administrateur' : 'administrator',
  secretary: fr ? 'secrétaire' : 'secretary',
  scribe: 'scribe',
  announcer: fr ? 'annonceur' : 'announcer',
  user: fr ? 'utilisateur' : 'user',
})[role] ?? (fr ? 'membre' : 'member');

export function invitationEmail(details, invitationUrl, locale = 'fr') {
  if (!details?.email || !details?.organization_name || !details?.role || !invitationUrl || !['fr', 'en'].includes(locale)) throw Error('ASSOCIATION_INVITATION_EMAIL_INVALID');
  const fr = locale === 'fr';
  const organization = oneLine(details.organization_name, fr ? 'votre association' : 'your association');
  const role = roleLabel(details.role, fr);
  const subject = oneLine(fr ? `Invitation à gérer ${organization} dans HSP` : `Invitation to manage ${organization} in HSP`);
  const preheader = fr ? 'Créez votre compte ou connectez-vous avec l’adresse invitée.' : 'Create your account or sign in with the invited email address.';
  const heading = fr ? `Vous êtes invité à rejoindre ${organization}` : `You’re invited to join ${organization}`;
  const intro = fr
    ? `Un administrateur vous invite à accéder à la gestion de ${organization} dans Horse Show Platform avec le rôle « ${role} ».`
    : `An administrator invited you to manage ${organization} in Horse Show Platform with the “${role}” role.`;
  const action = fr ? 'Créer mon compte ou me connecter' : 'Create my account or sign in';
  const automatic = fr
    ? 'Utilisez cette même adresse courriel. Votre accès à l’association sera accordé automatiquement après la connexion. Cette invitation est valide pendant 14 jours.'
    : 'Use this same email address. Your association access will be granted automatically after sign-in. This invitation is valid for 14 days.';
  const ignore = fr ? 'Si vous n’attendiez pas cette invitation, vous pouvez ignorer ce courriel.' : 'If you were not expecting this invitation, you can ignore this email.';
  const text = `${heading}\n\n${intro}\n\n${automatic}\n\n${action}: ${invitationUrl}\n\n${ignore}\n\nHorse Show Platform`;
  const html = `<!doctype html><html lang="${locale}" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head><body style="margin:0;background:#f6f3f5;color:#28232a;font-family:Arial,sans-serif"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div><main style="max-width:620px;margin:0 auto;padding:32px 20px"><section style="background:#fff;border:1px solid #ded6dc;border-radius:10px;padding:28px"><p style="margin:0 0 20px;color:#653c59;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">Horse Show Platform</p><h1 style="margin:0 0 20px;color:#28232a;font-size:24px;line-height:1.3">${escapeHtml(heading)}</h1><p style="margin:0 0 16px;font-size:16px;line-height:1.6">${escapeHtml(intro)}</p><p style="margin:0 0 22px;font-size:16px;line-height:1.6">${escapeHtml(automatic)}</p><p style="margin:0 0 24px"><a href="${escapeHtml(invitationUrl)}" style="box-sizing:border-box;display:inline-block;min-height:44px;background:#653c59;color:#fff;text-decoration:none;padding:13px 20px;border-radius:8px;font-size:16px;font-weight:700">${escapeHtml(action)}</a></p><p style="margin:0 0 8px;color:#655e66;font-size:13px;line-height:1.5">${escapeHtml(ignore)}</p><p style="margin:0;color:#655e66;font-size:13px;line-height:1.5;overflow-wrap:anywhere"><a href="${escapeHtml(invitationUrl)}">${escapeHtml(invitationUrl)}</a></p></section></main></body></html>`;
  return {subject, text, html};
}
