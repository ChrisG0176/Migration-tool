import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HyperVHostRecord } from '@/lib/api/hyperv';
import { HostLastError } from './HostsPanel';
import { ErrorExplanation, RunWarnings } from './status';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

afterEach(() => cleanup());

describe('Hyper-V error presentation', () => {
  it('renders the typed error and sanitized backend message', () => {
    render(React.createElement(ErrorExplanation, { errorType: 'auth', message: 'The host rejected the supplied credential' }));

    expect(screen.getByText('errorType.auth').textContent).toBe('errorType.auth');
    expect(screen.getByText('The host rejected the supplied credential').textContent)
      .toBe('The host rejected the supplied credential');
    expect(screen.getByText('errorExplain.auth').textContent).toBe('errorExplain.auth');
  });

  it('keeps a host authentication failure visible with its backend reason', () => {
    const host = {
      connectionStatus: 'auth-failed',
      lastErrorType: 'auth',
      lastErrorMessage: 'The host rejected the supplied credential',
    } as HyperVHostRecord;

    render(React.createElement(HostLastError, { host }));

    expect(screen.getByText('errorType.auth')).toBeTruthy();
    expect(screen.getByText('The host rejected the supplied credential')).toBeTruthy();
  });

  it('expands and collapses discovery warnings', () => {
    render(React.createElement(RunWarnings, {
      warnings: [{ scope: 'vm', ref: 'vm-1', message: 'Guest OS was not reported' }],
    }));

    expect(screen.queryByText('Guest OS was not reported')).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('Guest OS was not reported')).toBeTruthy();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByText('Guest OS was not reported')).toBeNull();
  });
});
