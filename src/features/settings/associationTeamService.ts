import { requireSupabase } from '../../lib/supabase';
import type { OrganizationMember } from '../../types/domain';

export type AssociationRole = OrganizationMember['role'];
export type TeamMember = { id: string; profile_id: string; display_name: string; email: string; role: AssociationRole };
export type AssociationInvitationResult = { status: 'invitation_created' | 'member_added'; invitation_id?: string };

export async function loadAssociationTeam(organizationId: string): Promise<TeamMember[]> {
  const { data, error } = await requireSupabase().rpc('association_team', { p_org: organizationId });
  if (error) throw error;
  return data ?? [];
}
export async function saveAssociationRole(organizationId: string, email: string, role: AssociationRole, previousRole: AssociationRole | null) {
  const { error } = await requireSupabase().rpc('set_association_team_role', { p_org: organizationId, p_email: email.trim(), p_role: role, p_expected_role: previousRole });
  if (error) throw error;
}
export async function removeAssociationMember(organizationId: string, member: TeamMember) {
  const { error } = await requireSupabase().rpc('remove_association_team_member', { p_org: organizationId, p_member: member.id, p_expected_role: member.role });
  if (error) throw error;
}

export async function inviteAssociationMember(organizationId: string, email: string, role: AssociationRole, locale: 'fr' | 'en'): Promise<AssociationInvitationResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_association_team_invitation', {
    p_org: organizationId,
    p_email: email.trim(),
    p_role: role,
  });
  if (error) throw error;
  const result = data as AssociationInvitationResult;
  if (result.status === 'member_added') return result;
  if (!result.invitation_id) throw new Error('ASSOCIATION_INVITATION_INVALID');
  const { error: emailError } = await client.functions.invoke('send-invitation-email', {
    body: { invitationId: result.invitation_id, locale },
  });
  if (emailError) throw new Error(`ASSOCIATION_INVITATION_EMAIL_FAILED: ${emailError.message}`);
  return result;
}

export async function acceptPendingAssociationInvitations() {
  const { data, error } = await requireSupabase().rpc('accept_pending_association_invitations');
  if (error) throw error;
  return data ?? [];
}
