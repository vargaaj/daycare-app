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
