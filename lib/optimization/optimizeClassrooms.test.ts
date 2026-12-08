// @vitest-environment node

import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { optimizeFutureClassrooms } from './optimizeClassrooms';

const userId = 'test-owner';
const may = '2025-05-01';
const june = '2025-06-01';
const july = '2025-07-01';
const august = '2025-08-01';

type Classroom = { id: string; name: string; age_range: string; capacity: number; user_id: string };
type Child = { id: string; dob: string; user_id: string };
type Assignment = {
  month: string;
  child_id: string;
  classroom_id: string | null;
  schedule: string;
  user_id: string;
};

const room = (id: string, age_range: string, capacity = 1): Classroom => ({
  id, name: id, age_range, capacity, user_id: userId,
});
const child = (id: string, dob: string): Child => ({ id, dob, user_id: userId });
const assignment = (
  month: string,
  child_id: string,
  classroom_id: string | null,
  schedule: string
): Assignment => ({ month, child_id, classroom_id, schedule, user_id: userId });

function roster({
  classrooms,
  children,
  assignments,
  failRead,
  failInsert,
}: {
  classrooms: Classroom[];
  children: Child[];
  assignments: Assignment[];
  failRead?: { table: string; month?: string };
  failInsert?: string;
}) {
  const rows = [...assignments];
  const tables = { classrooms, children, classroom_assignments: rows };
  const supabase = createClient('https://optimizer.invalid', 'test-key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const table = url.pathname.split('/').at(-1) as keyof typeof tables;
        const month = url.searchParams.get('month')?.slice(3);
        if (init?.method === 'POST') {
          const pending = JSON.parse(String(init.body)) as typeof rows;
          if (pending.some((row) => row.month === failInsert)) {
            return Response.json({ message: 'forecast rejected' }, { status: 409 });
          }
          rows.push(...pending);
          return new Response(null, { status: 201 });
        }
        if (failRead?.table === table && failRead.month === month) {
          return Response.json({ message: 'read rejected' }, { status: 403 });
        }
        const matching = tables[table].filter((row) =>
          `eq.${row.user_id}` === url.searchParams.get('user_id') &&
          (!month || ('month' in row && row.month === month))
        );
        if (init?.method === 'HEAD') {
          return new Response(null, { headers: { 'content-range': `*/${matching.length}` } });
        }
        return Response.json(matching);
      },
    },
  });
  return {
    rows,
    optimize: (currentMonthOverride: string) =>
      optimizeFutureClassrooms(supabase, userId, { currentMonthOverride }),
  };
}

it('retains attendance while unplaced and recovers when a room becomes eligible', async () => {
  const current = assignment(may, 'child', 'infant', 'MWF');
  const { optimize, rows } = roster({
    classrooms: [room('infant', '12-23 months'), room('toddler', '25-36 months')],
    children: [child('child', '2023-06-01')],
    assignments: [current],
  });

  await optimize(may);

  expect(rows).toEqual([
    current,
    assignment(june, 'child', null, 'M,W,F'),
    assignment(july, 'child', 'toddler', 'M,W,F'),
    assignment(august, 'child', 'toddler', 'M,W,F'),
  ]);
});

it.each([
  ['Mon-Fri', 'M,T,W,Th,F'],
  ['Monday–Friday', 'M,T,W,Th,F'],
  ['weekdays', 'M,T,W,Th,F'],
  ['Tue-Thu', 'T,W,Th'],
])('counts every weekday in %s', async (schedule, expected) => {
  const { optimize, rows } = roster({
    classrooms: [room('room', '12-36 months')],
    children: [child('child', '2023-08-01')],
    assignments: [assignment(july, 'child', 'room', schedule)],
  });

  await optimize(july);

  expect(rows.slice(1)).toEqual([assignment(august, 'child', 'room', expected)]);
});

it('interprets classroom age ranges given in years as months', async () => {
  const { optimize, rows } = roster({
    classrooms: [room('room', '2-3 years old')],
    children: [child('child', '2023-08-01')],
    assignments: [assignment(july, 'child', null, 'M')],
  });

  await optimize(july);

  expect(rows.slice(1)).toEqual([assignment(august, 'child', 'room', 'M')]);
});

it('does not advance the birthday in time zones west of UTC', async () => {
  const { optimize, rows } = roster({
    classrooms: [room('room', '25-36 months')],
    children: [child('child', '2023-07-02')],
    assignments: [assignment(july, 'child', null, 'M')],
  });

  await optimize(july);

  expect(rows.slice(1)).toEqual([assignment(august, 'child', null, 'M')]);
});

it('keeps an eligible child in place and applies capacity per day without forcing a younger room', async () => {
  const { optimize, rows } = roster({
    classrooms: [room('younger', '12-29'), room('current', '24-36')],
    children: [
      child('stays', '2023-04-01'),
      child('blocked', '2023-05-01'),
      child('different-day', '2023-06-01'),
    ],
    assignments: [
      assignment(july, 'stays', 'current', 'M'),
      assignment(july, 'blocked', 'current', 'M'),
      assignment(july, 'different-day', 'current', 'T'),
    ],
  });

  await optimize(july);

  expect(rows.slice(3)).toEqual([
    assignment(august, 'stays', 'current', 'M'),
    assignment(august, 'different-day', 'current', 'T'),
    assignment(august, 'blocked', null, 'M'),
  ]);
});

it('preserves an existing forecast month and never moves down from its room', async () => {
  const current = assignment(june, 'child', 'younger', 'M');
  const existing = assignment(july, 'child', 'older', 'T');
  const olderChild = assignment(july, 'older-child', 'older', 'T');
  const { optimize, rows } = roster({
    classrooms: [room('younger', '12-30'), room('older', '24-36'), room('oldest', '48-60')],
    children: [child('child', '2023-07-01'), child('older-child', '2023-03-01')],
    assignments: [current, existing, olderChild],
  });
  await optimize(june);

  expect(rows).toEqual([
    current,
    existing,
    olderChild,
    assignment(august, 'older-child', 'older', 'T'),
    assignment(august, 'child', null, 'T'),
  ]);
});

it('moves one flexible child only in a newly generated month', async () => {
  const saved = [
    assignment(june, 'flexible', 'a', 'M'),
    assignment(june, 'constrained', null, 'M'),
    assignment(july, 'flexible', 'a', 'M'),
    assignment(july, 'constrained', null, 'M'),
  ];
  const { optimize, rows } = roster({
    classrooms: [room('a', '12-36'), room('b', '24-48')],
    children: [child('flexible', '2023-02-01'), child('constrained', '2024-02-01')],
    assignments: saved,
  });

  await optimize(june);

  expect(rows).toEqual([
    ...saved,
    assignment(august, 'flexible', 'b', 'M'),
    assignment(august, 'constrained', 'a', 'M'),
  ]);
});

it('tries another occupant when the first cannot move on all attendance days', async () => {
  const saved = [
    assignment(july, 'first', 'a', 'M,T'),
    assignment(july, 'flexible', 'a', 'M'),
    assignment(july, 'tuesday', 'b', 'T'),
    assignment(july, 'waiting', null, 'M'),
  ];
  const { optimize, rows } = roster({
    classrooms: [room('a', '12-36', 2), room('b', '24-48')],
    children: [
      child('first', '2022-10-01'),
      child('flexible', '2023-02-01'),
      child('tuesday', '2023-04-01'),
      child('waiting', '2024-02-01'),
    ],
    assignments: saved,
  });

  await optimize(july);

  expect(rows.slice(saved.length)).toEqual([
    assignment(august, 'first', 'a', 'M,T'),
    assignment(august, 'flexible', 'b', 'M'),
    assignment(august, 'tuesday', 'b', 'T'),
    assignment(august, 'waiting', 'a', 'M'),
  ]);
});

it('leaves the draft alone if clearing the requested days would take two moves', async () => {
  const saved = [
    assignment(july, 'monday', 'a', 'M'),
    assignment(july, 'tuesday', 'a', 'T'),
    assignment(july, 'waiting', null, 'M,T'),
  ];
  const { optimize, rows } = roster({
    classrooms: [room('a', '12-36'), room('b', '24-48')],
    children: [
      child('monday', '2023-01-01'),
      child('tuesday', '2023-02-01'),
      child('waiting', '2024-02-01'),
    ],
    assignments: saved,
  });

  await optimize(july);

  expect(rows.slice(saved.length)).toEqual([
    assignment(august, 'monday', 'a', 'M'),
    assignment(august, 'tuesday', 'a', 'T'),
    assignment(august, 'waiting', null, 'M,T'),
  ]);
});

it('does not carry a provisional room’s age ceiling into the next month', async () => {
  const { optimize, rows } = roster({
    classrooms: [room('a', '12-48'), room('b', '24-36'), room('c', '12-24')],
    children: [child('flexible', '2023-01-01'), child('waiting', '2024-01-01'), child('stays', '2023-10-01')],
    assignments: [
      assignment(june, 'flexible', null, 'M'),
      assignment(june, 'waiting', null, 'M'),
      assignment(june, 'stays', 'c', 'M'),
    ],
  });

  await optimize(june);

  expect(rows).toContainEqual(assignment(july, 'waiting', 'a', 'M'));
  expect(rows).toContainEqual(assignment(july, 'flexible', 'b', 'M'));
  expect(rows).toContainEqual(assignment(august, 'flexible', 'b', 'M'));
});

it.each([
  { table: 'classrooms' },
  { table: 'children' },
  { table: 'classroom_assignments', month: june },
  { table: 'classroom_assignments', month: august },
])('leaves the forecast untouched after a read error: %j', async (failRead) => {
  const current = assignment(june, 'child', 'room', 'M');
  const { optimize, rows } = roster({
    classrooms: [room('room', '12-36')],
    children: [child('child', '2023-08-01')],
    assignments: [current],
    failRead,
  });

  await expect(optimize(june)).rejects.toMatchObject({ message: 'read rejected' });
  expect(rows).toEqual([current]);
});

it('does not leave earlier future months behind when a forecast write fails', async () => {
  const current = assignment(june, 'child', 'room', 'M');
  const { optimize, rows } = roster({
    classrooms: [room('room', '12-36')],
    children: [child('child', '2023-08-01')],
    assignments: [current],
    failInsert: august,
  });

  await expect(optimize(june)).rejects.toMatchObject({ message: 'forecast rejected' });
  expect(rows).toEqual([current]);
});
