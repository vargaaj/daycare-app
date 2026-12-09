import { createClient } from '@supabase/supabase-js';
import { render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DashboardPage from './page';

const { getSupabaseAdminClient } = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock('@/lib/supabaseAdmin', () => ({ getSupabaseAdminClient }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

afterEach(() => vi.useRealTimers());

it('reads only the requested month and shows the entire roster despite the API row cap', async () => {
  vi.setSystemTime(new Date(2026, 8, 10));
  const month = '2027-08-01';
  const owner = { user_id: 'owner', created_at: '2026-09-01' };
  const classrooms = [{ ...owner, id: 'room', name: 'Owls', age_range: null, capacity: 10 }];
  const children = ['Ada', 'Jo', 'Kim'].map((first_name, i) => ({
    ...owner, id: `child-${i}`, first_name, last_name: 'Lee', dob: '2024-01-01',
  }));
  const selected = children.map(({ id }) => ({
    ...owner, child_id: id, classroom_id: 'room', month, schedule: 'M',
  }));
  const assignments = [
    { ...selected[0], month: '2025-08-01' },
    { ...selected[0], month: '2026-09-01' },
    ...selected,
    { ...selected[0], user_id: 'someone-else', child_id: 'other' },
  ];
  const tables = { classrooms, children, classroom_assignments: assignments };
  const requestedAssignmentMonths: (string | null)[] = [];
  const client = createClient('https://supabase.example', 'test-key', {
    auth: { persistSession: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input));
      const table = url.pathname.split('/').at(-1) as keyof typeof tables;
      const monthFilter = url.searchParams.get('month');
      if (table === 'classroom_assignments') requestedAssignmentMonths.push(monthFilter);
      expect(url.searchParams.get('user_id')).toBe('eq.owner');
      const matching = tables[table].filter((row) => row.user_id === 'owner' &&
        (!monthFilter || ('month' in row && `eq.${row.month}` === monthFilter)));
      const offset = Number(url.searchParams.get('offset'));
      const order = url.searchParams.get('order');
      const uniqueKey = table === 'classroom_assignments' ? 'child_id.asc' : 'id.asc';
      if (offset > 0) expect(order?.split(',')).toContain(uniqueKey);
      return Response.json(matching.slice(offset, offset + 2));
    } },
  });
  getSupabaseAdminClient.mockReturnValue(client);

  render(await DashboardPage({ searchParams: Promise.resolve({ month }) }));

  expect(new Set(requestedAssignmentMonths)).toEqual(new Set(['eq.2027-08-01']));
  expect(screen.getByLabelText('Month')).toHaveValue(month);
  expect(within(screen.getByRole('table')).getAllByText('Lee')).toHaveLength(3);
  expect(screen.getByText('Total enrolled: 3')).toBeInTheDocument();
});
