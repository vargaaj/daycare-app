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

it('updates notes only for a child owned by the signed-in user', async () => {
  let savedNote: string | null = 'Original note';
  db.getClient.mockReturnValue({
    from(table: string) {
      return {
        update(values: { notes: string | null }) {
          const filters: Record<string, string> = {};
          const query = {
            eq(column: string, value: string) {
              filters[column] = value;
              return query;
            },
            select() {
              return query;
            },
            async maybeSingle() {
              if (table !== 'children' || filters.id !== 'child-1' || filters.user_id !== 'owner') {
                return { data: null, error: null };
              }
              savedNote = values.notes;
              return { data: { id: 'child-1' }, error: null };
            },
          };
          return query;
        },
      };
    },
  });

  const response = await POST(new Request('http://localhost/dashboard/api', {
    method: 'POST',
    body: JSON.stringify({ action: 'update-note', childId: 'child-1', notes: 'Updated\nnote' }),
  }));

  expect(response.status).toBe(200);
  expect(savedNote).toBe('Updated\nnote');
});

it('does not update a note for a child outside the signed-in user', async () => {
  const filters: Record<string, string> = {};
  db.getClient.mockReturnValue({
    from() {
      return {
        update() {
          const query = {
            eq(column: string, value: string) {
              filters[column] = value;
              return query;
            },
            select() {
              return query;
            },
            async maybeSingle() {
              return { data: null, error: null };
            },
          };
          return query;
        },
      };
    },
  });

  const response = await POST(new Request('http://localhost/dashboard/api', {
    method: 'POST',
    body: JSON.stringify({ action: 'update-note', childId: 'other-child', notes: 'Changed' }),
  }));

  expect(response.status).toBe(404);
  expect(filters).toEqual({ id: 'other-child', user_id: 'owner' });
});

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
