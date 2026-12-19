export const FIRST_ADMIN_BOOTSTRAP_USER_ID = "8bef7a83-9dca-4c1f-b7d1-233adab5e35c";

export function isFirstAdminBootstrapUser(userId: string | null): boolean {
  return userId === FIRST_ADMIN_BOOTSTRAP_USER_ID;
}
