import { USER_ROLES } from '../types/club';
import type { AuthUser, ChurchOrganization, ClubEntity } from '../types/club';

export function hasApprovedAccess(user: AuthUser | null): boolean {
  return !!user && (user.accountStatus === undefined || user.accountStatus === 'Approved');
}

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code });
}

export function userProfileUpdate(actor: AuthUser | null, target: AuthUser, updates: Partial<AuthUser>, users: AuthUser[], organizations: ChurchOrganization[], clubs: ClubEntity[] = []): Partial<AuthUser> {
  const admin = hasApprovedAccess(actor) && actor?.role === 'Super Admin';
  if (!actor || (!admin && actor.id !== target.id)) fail('permission-denied', 'You do not have permission to edit this user.');
  const allowed = admin ? ['name', 'phone', 'role', 'orgId', 'investedMasterGuide', 'clubId', 'accountStatus'] : ['name', 'phone'];
  if (Object.keys(updates).some(key => !allowed.includes(key))) fail('permission-denied', 'That account field cannot be changed here.');
  const result: Partial<AuthUser> = {};
  if ('name' in updates) {
    if (typeof updates.name !== 'string' || !updates.name.trim()) fail('invalid-user', 'Enter a display name.');
    result.name = updates.name.trim();
  }
  if ('phone' in updates) {
    if (typeof updates.phone !== 'string') fail('invalid-user', 'Enter a valid phone number.');
    result.phone = updates.phone.trim();
  }
  if ('role' in updates) {
    if (!updates.role || !USER_ROLES.includes(updates.role)) fail('invalid-user', 'Choose a valid role.');
    if (target.id === actor.id && target.role === 'Super Admin' && updates.role !== target.role && users.filter(user => user.role === 'Super Admin').length > 1) fail('invalid-user', 'Ask another Super Admin to change your administrative role.');
    if (target.role === 'Super Admin' && updates.role !== target.role && users.filter(user => user.role === 'Super Admin').length <= 1) fail('last-admin', 'Promote another Super Admin before changing the last Super Admin’s role.');
    result.role = updates.role;
  }
  if ('orgId' in updates) {
    if (!organizations.some(org => org.id === updates.orgId)) fail('invalid-user', 'Choose an available church.');
    result.orgId = updates.orgId;
  }
  if ('accountStatus' in updates) {
    if (!['Pending', 'Approved', 'Rejected'].includes(updates.accountStatus ?? '')) fail('invalid-user', 'Choose a valid approval status.');
    if (target.id === actor.id && updates.accountStatus !== 'Approved') fail('invalid-user', 'You cannot revoke your own approval.');
    result.accountStatus = updates.accountStatus;
  }
  if ('clubId' in updates || ('orgId' in updates && target.clubId)) {
    const clubId = updates.clubId ?? target.clubId;
    if (!clubs.some(club => club.id === clubId && club.orgId === (updates.orgId ?? target.orgId))) fail('invalid-user', 'Choose a club belonging to the assigned church.');
    result.clubId = clubId;
  }
  if (updates.accountStatus === 'Approved' && !hasApprovedAccess(target) && !clubs.some(club => club.id === (updates.clubId ?? target.clubId) && club.orgId === (updates.orgId ?? target.orgId))) fail('invalid-user', 'Choose a valid club before approving this account.');
  if ('investedMasterGuide' in updates) {
    if (typeof updates.investedMasterGuide !== 'boolean') fail('invalid-user', 'Choose a valid Master Guide status.');
    result.investedMasterGuide = updates.investedMasterGuide;
  }
  return result;
}

export function assertCanDeleteUser(actor: AuthUser | null, target: AuthUser, users: AuthUser[]): void {
  if (!hasApprovedAccess(actor) || actor?.role !== 'Super Admin') fail('permission-denied', 'Only a Super Admin can remove users.');
  if (actor.id === target.id && users.filter(user => user.role === 'Super Admin').length > 1) fail('invalid-user', 'Ask another Super Admin to remove your account.');
  if (target.role === 'Super Admin' && users.filter(user => user.role === 'Super Admin').length <= 1) fail('last-admin', 'Promote another Super Admin before removing the last Super Admin.');
}
