import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const db = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
vi.mock('@/lib/supabaseAdmin', () => ({ getSupabaseAdminClient: db.getClient }));

type Row = { child_id: string; classroom_id: string; schedule: string };
const initial: Row[] = [
  { child_id: 'edited', classroom_id: 'room', schedule: 'M' },
  { child_id: 'unseen', classroom_id: 'room', schedule: 'W' },
];

function useDatabase(failWrite = false) {
  let rows = initial.map((row) => ({ ...row }));
  const failure = { error: { message: 'Assignment write rejected' } };
  db.getClient.mockReturnValue({
    from(table: string) {
      const read = {
        eq: () => read,
        then: (resolve: (result: unknown) => unknown) => Promise.resolve(resolve({
          data: table === 'classrooms' ? [{ id: 'room', name: 'Toddlers', age_range: '12-36', capacity: 12 }] : rows,
          error: null,
        })),
      };
      const remove = { eq: () => remove, then: (resolve: (result: unknown) => unknown) => {
        rows = [];
        return Promise.resolve(resolve({ error: null }));
      } };
      return { select: () => read, delete: () => remove, insert: async (patch: Row[]) => {
        if (failWrite) return failure;
        rows.push(...patch);
        return { error: null };
      } };
    },
    rpc: async (_name: string, { p_assignments }: { p_assignments: Row[] }) => {
      if (failWrite) return failure;
      const merged = new Map(rows.map((row) => [row.child_id, row]));
      p_assignments.forEach((row) => merged.set(row.child_id, row));
      rows = [...merged.values()];
      return { data: {}, error: null };
    },
  });
  return () => rows;
}

function save() {
  return POST(new Request('http://localhost/dashboard/api', {
    method: 'POST',
    body: JSON.stringify({ month: '2026-08-01', assignments: [{ childId: 'edited', classroomId: 'room', days: ['T'] }] }),
  }));
}

beforeEach(() => db.getClient.mockReset());

it('preserves an assignment the browser did not submit', async () => {
  const getRows = useDatabase();
  expect((await save()).status).toBe(200);
  expect(getRows()).toEqual([
    expect.objectContaining({ child_id: 'edited', schedule: 'T' }),
    initial[1],
  ]);
});

it('preserves the whole month when an assignment write fails', async () => {
  const getRows = useDatabase(true);
  expect((await save()).status).toBe(500);
  expect(getRows()).toEqual(initial);
});
