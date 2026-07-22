import { describe, expect, it } from 'vitest';
import { getUserDisplayName, getUserInitials } from './user';

describe('user display helpers', () => {
  it('uses first and last initial from name', () => {
    expect(getUserInitials({ id: '1', name: 'Jane Doe', roles: [] })).toBe('JD');
  });

  it('falls back to email initials', () => {
    expect(getUserInitials({ id: '1', email: 'admin@example.com', roles: [] })).toBe('AD');
  });

  it('prefers name for display label', () => {
    expect(getUserDisplayName({ id: '1', name: 'Jane', email: 'j@x.com', roles: [] })).toBe('Jane');
  });
});
