import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorExplanation } from './status';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

describe('Hyper-V error presentation', () => {
  it('renders the typed error and sanitized backend message', () => {
    render(React.createElement(ErrorExplanation, { errorType: 'auth', message: 'The host rejected the supplied credential' }));

    expect(screen.getByText('errorType.auth').textContent).toBe('errorType.auth');
    expect(screen.getByText('The host rejected the supplied credential').textContent)
      .toBe('The host rejected the supplied credential');
    expect(screen.getByText('errorExplain.auth').textContent).toBe('errorExplain.auth');
  });
});
