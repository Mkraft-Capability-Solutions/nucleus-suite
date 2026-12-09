/**
 * Full access (owner directive, supersedes ADR NEW_0018 D5 for these roles): a member whose ACTIVE tenant role is
 * `owner` or `super_admin` holds every permission in their own organisation. This includes permission codes that
 * the `permissions` catalogue does not list yet, so no screen or API can refuse them for a missing catalogue row.
 *
 * The decision comes only from the role assigned in the database, never from an email address or a user name:
 * any account given one of these roles gets full access, and removing the role removes it.
 * Tenant isolation is unchanged: this is about permissions inside the member's own organisation only.
 */
export const FULL_ACCESS_ROLE_CODES: ReadonlySet<string> = new Set(["owner", "super_admin"]);

export function isFullAccessRole(code: string): boolean {
  return FULL_ACCESS_ROLE_CODES.has(code.toLowerCase().replace(/-/g, "_"));
}

/** A permission list that answers "held" for every permission (array checks such as includes/some/every). */
export class FullAccessPermissions extends Array<string> {
  static override get [Symbol.species](): ArrayConstructor {
    return Array;
  }
  override includes(): boolean {
    return true;
  }
}

export function hasFullAccess(permissions: readonly string[]): boolean {
  return permissions instanceof FullAccessPermissions;
}

/** Set-like view for `.has` checks that keeps full access (a plain `new Set(list)` would drop it). */
export function permissionSet(permissions: readonly string[]): { has(permission: string): boolean } {
  if (hasFullAccess(permissions)) return { has: () => true };
  return new Set(permissions);
}
