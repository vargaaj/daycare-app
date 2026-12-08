import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ConfigurePage from './page';

const db = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/supabaseAdmin', () => ({ getSupabaseAdminClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ order: db.read }) }) }),
}) }));

beforeEach(() => db.read.mockReset());

it('shows the saved rooms on the first render', async () => {
  db.read.mockResolvedValue({ data: [{ id: 'existing', name: 'Toddlers', age_range: '12-24', capacity: 8 }] });
  render(await ConfigurePage());
  expect(screen.getByRole('textbox', { name: 'Classroom Name' })).toHaveValue('Toddlers');
  expect(db.read).toHaveBeenCalledWith('sort_order', { ascending: true });
});

it('does not show a blank editable form when reading rooms fails', async () => {
  db.read.mockResolvedValue({ error: { message: 'No connection' } });
  render(await ConfigurePage());
  expect(screen.getByRole('alert')).toHaveTextContent(/could not load/i);
  expect(screen.queryByRole('textbox', { name: 'Classroom Name' })).not.toBeInTheDocument();
});
