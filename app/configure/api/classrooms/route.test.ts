import { beforeEach, expect, it, vi } from 'vitest';
import { PATCH, POST } from './route';

const db = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
vi.mock('@/lib/supabaseAdmin', () => ({ getSupabaseAdminClient: db.getClient }));

beforeEach(() => db.getClient.mockReset());

it('saves existing and new classrooms through one atomic database call', async () => {
  const rpc = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn(() => ({
    update: () => {
      const query = {
        eq: () => query,
        then: (resolve: (result: { error: null }) => unknown) =>
          Promise.resolve(resolve({ error: null })),
      };
      return query;
    },
    insert: vi.fn().mockResolvedValue({ error: null }),
  }));
  db.getClient.mockReturnValue({ from, rpc });

  const response = await POST(new Request('http://localhost/configure/api/classrooms', {
    method: 'POST',
    body: JSON.stringify({ classrooms: [
      { id: 'b', name: 'Room B', age_range: '12-24', capacity: 8 },
      { name: 'New Room', age_range: '24-36', capacity: 10 },
    ] }),
  }));

  expect(response.status).toBe(201);
  expect(rpc).toHaveBeenCalledWith('save_daycare_classrooms', {
    p_user_id: 'owner',
    p_classrooms: [
      { id: 'b', name: 'Room B', age_range: '12-24', capacity: 8, sort_order: 0 },
      { id: null, name: 'New Room', age_range: '24-36', capacity: 10, sort_order: 1 },
    ],
  });
  expect(from).not.toHaveBeenCalled();
});
it('rejects duplicate existing classroom IDs reported by the database', async () => {
  const rpc = vi.fn().mockResolvedValue({
    error: { code: '22023', message: 'Duplicate classroom identifier.' },
  });
  db.getClient.mockReturnValue({ rpc });
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

  const response = await POST(new Request('http://localhost/configure/api/classrooms', {
    method: 'POST',
    body: JSON.stringify({ classrooms: [
      { id: 'same', name: 'Room', age_range: '12-24', capacity: 8 },
      { id: 'same', name: 'Duplicate', age_range: '12-24', capacity: 8 },
    ] }),
  }));

  expect(response.status).toBe(400);
  expect(rpc).toHaveBeenCalledOnce();
  errorSpy.mockRestore();
});

it('returns an error when the atomic classroom write fails', async () => {
  const rpc = vi.fn().mockResolvedValue({ error: { code: '23514', message: 'constraint failure' } });
  db.getClient.mockReturnValue({ rpc });
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

  const response = await POST(new Request('http://localhost/configure/api/classrooms', {
    method: 'POST',
    body: JSON.stringify({ classrooms: [
      { id: 'existing', name: 'Updated', age_range: '12-24', capacity: 8 },
      { name: 'New', age_range: '24-36', capacity: 10 },
    ] }),
  }));

  expect(response.status).toBe(502);
  expect(rpc).toHaveBeenCalledOnce();
  errorSpy.mockRestore();
});

it('persists drag order through the dedicated authenticated reorder call', async () => {
  const rpc = vi.fn().mockResolvedValue({ error: null });
  db.getClient.mockReturnValue({ rpc });

  const response = await PATCH(new Request('http://localhost/configure/api/classrooms', {
    method: 'PATCH',
    body: JSON.stringify({ classroomIds: ['c', 'a', 'b'] }),
  }));

  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('reorder_daycare_classrooms', {
    p_user_id: 'owner',
    p_classroom_ids: ['c', 'a', 'b'],
  });
});

it('rejects duplicate classroom ids before calling the reorder RPC', async () => {
  const rpc = vi.fn();
  db.getClient.mockReturnValue({ rpc });

  const response = await PATCH(new Request('http://localhost/configure/api/classrooms', {
    method: 'PATCH',
    body: JSON.stringify({ classroomIds: ['a', 'a'] }),
  }));

  expect(response.status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
