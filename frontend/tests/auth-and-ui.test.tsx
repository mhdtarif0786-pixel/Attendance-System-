import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Badge } from '../src/components/ui/Badge';
import { Button } from '../src/components/ui/Button';
import { apiRequest, setCsrfToken } from '../src/lib/api';

describe('Frontend UI & API Client', () => {
  it('renders semantic status badges cleanly', () => {
    render(<Badge value="ON_LEAVE" />);
    expect(screen.getByText('ON LEAVE')).toBeInTheDocument();
  });

  it('disables Button when loading=true', () => {
    render(<Button loading>Saving</Button>);
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('attaches X-CSRF-Token on mutating API calls', async () => {
    setCsrfToken('csrf-test-token-123');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/portal/attendance/check-in', {
      method: 'POST',
      body: JSON.stringify({ method: 'MANUAL' }),
    });

    const [, init] = fetchMock.mock.calls[0];
    const headers = init.headers as Headers;
    expect(headers.get('X-CSRF-Token')).toBe('csrf-test-token-123');
    vi.unstubAllGlobals();
  });
});
