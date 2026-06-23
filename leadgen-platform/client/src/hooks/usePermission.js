import useAuthStore from '../store/authStore.js';

/**
 * Returns helpers to check if the current user has access to a feature.
 *
 * Admins have unrestricted access.
 * Sub-admins access is controlled by the `permissions` object on their profile.
 *
 * Usage:
 *   const { can, isAdmin } = usePermission();
 *   can('leads')          // true if can VIEW leads
 *   can('leads', 'edit')  // true if can EDIT leads
 */
export function usePermission() {
  const { user } = useAuthStore();

  const isAdmin    = user?.role === 'admin';
  const isSubAdmin = user?.role === 'sub_admin';

  const can = (feature, action = 'view') => {
    // Admin and plain 'user' role both have full access
    if (isAdmin || (!isSubAdmin)) return true;
    const perms = user?.permissions;
    if (!perms) return false;
    return !!perms[feature]?.[action];
  };

  return { can, isAdmin, isSubAdmin };
}
