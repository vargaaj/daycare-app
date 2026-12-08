import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { persistUploadedWorkbookRows } from './persistUpload';

it('keeps the existing roster when the replacement assignment is rejected', async () => {
  let children = ['old-child'];
  let assignments = ['old-assignment'];
  const failedAssignment = { message: 'Assignment rejected' };
  const supabase = {
    from(table: string) {
      return {
        select: () => ({ eq: async () => ({ data: [{ id: 'room', name: 'Toddlers' }] }) }),
        delete: () => ({ eq: async () => {
          if (table === 'children') children = [];
          if (table === 'classroom_assignments') assignments = [];
          return { error: null };
        } }),
        insert: () => ({ select: async () => {
          if (table === 'classroom_assignments') return { error: failedAssignment };
          children.push('new-child');
          return { data: [{ id: 'new-child', first_name: 'Avery', last_name: 'Lee', dob: '2022-01-01' }] };
        } }),
      };
    },
    rpc: vi.fn().mockResolvedValue({ error: failedAssignment }),
  } as unknown as SupabaseClient;

  await expect(persistUploadedWorkbookRows({
    supabase,
    userId: 'owner',
    rows: [{ firstName: 'Avery', lastName: 'Lee', dob: '2022-01-01', classroom: 'Toddlers', schedule: 'M' }],
    month: '2026-07-01',
  })).rejects.toThrow();
  expect(children).toEqual(['old-child']);
  expect(assignments).toEqual(['old-assignment']);
});

it('persists notes with each child in the atomic roster replacement', async () => {
  const rpc = vi.fn().mockResolvedValue({ error: null });
  const supabase = {
    from: () => ({
      select: () => ({ eq: async () => ({ data: [{ id: 'room', name: 'Toddlers' }] }) }),
    }),
    rpc,
  } as unknown as SupabaseClient;

  await persistUploadedWorkbookRows({
    supabase,
    userId: 'owner',
    rows: [
      { firstName: 'Avery', lastName: 'Lee', dob: '2022-01-01', classroom: 'Toddlers', schedule: 'M', notes: 'Needs a nap' },
      { firstName: 'Jamie', lastName: 'Fox', dob: '2021-02-02', classroom: 'Toddlers', schedule: 'T', notes: null },
    ],
    month: '2026-07-01',
  });

  expect(rpc).toHaveBeenCalledWith('replace_daycare_roster', {
    p_user_id: 'owner',
    p_month: '2026-07-01',
    p_rows: [
      { first_name: 'Avery', last_name: 'Lee', dob: '2022-01-01', notes: 'Needs a nap', classroom_id: 'room', schedule: 'M' },
      { first_name: 'Jamie', last_name: 'Fox', dob: '2021-02-02', notes: null, classroom_id: 'room', schedule: 'T' },
    ],
  });
});
