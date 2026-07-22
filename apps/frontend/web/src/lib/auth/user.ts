import type { SessionUser } from './session';

export function getUserInitials(user: SessionUser): string {
  if (user.name) {
    const parts = user.name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
    }
    if (parts[0]) return parts[0].slice(0, 2).toUpperCase();
  }
  if (user.email) return user.email.slice(0, 2).toUpperCase();
  return 'U';
}

export function getUserDisplayName(user: SessionUser): string {
  return user.name ?? user.email ?? user.id;
}
