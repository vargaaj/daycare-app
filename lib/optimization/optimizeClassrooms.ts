import type { SupabaseClient } from '@supabase/supabase-js';

import { ageInMonthsOn, futureSchoolMonths, parseAgeRange, parseScheduleDays, type DayKey } from './schedule';

type ClassroomRecord = {
  id: string;
  name: string;
  age_range: string | null;
  capacity: number | null;
};

type ClassroomNormalized = {
  id: string;
  name: string;
  minAgeMonths: number;
  maxAgeMonths: number;
  capacity: number;
};

type ChildRecord = {
  id: string;
  dob: string;
};

type BaseAssignment = {
  child_id: string;
  classroom_id: string | null;
  schedule: string | null;
};

type AssignmentInsert = {
  child_id: string;
  classroom_id: string | null;
  month: string;
  schedule: string;
  user_id: string;
};

const parseMonthKey = (key: string) => new Date(`${key}T00:00:00Z`);

type DraftChild = {
  id: string;
  days: DayKey[];
  ageMonths: number;
  previousRoomId: string | null;
  eligible: ClassroomNormalized[];
  room: ClassroomNormalized | null;
};

const preferOlderChildren = (a: DraftChild, b: DraftChild) =>
  b.ageMonths - a.ageMonths || b.days.length - a.days.length || a.id.localeCompare(b.id);

type OptimizeOptions = {
  currentMonthOverride?: string; // yyyy-mm-dd string aligned to DB storage
};

export async function optimizeFutureClassrooms(
  supabase: SupabaseClient,
  userId: string,
  options: OptimizeOptions = {}
) {
  const currentMonthKey = options.currentMonthOverride ?? `${new Date().toISOString().slice(0, 7)}-01`;

  const [classroomsRes, childrenRes, baseAssignmentsRes] = await Promise.all([
    supabase
      .from('classrooms')
      .select('id, name, age_range, capacity')
      .eq('user_id', userId),
    supabase.from('children').select('id, dob').eq('user_id', userId),
    supabase
      .from('classroom_assignments')
      .select('child_id, classroom_id, schedule')
      .eq('user_id', userId)
      .eq('month', currentMonthKey),
  ]);

  if (classroomsRes.error) throw classroomsRes.error;
  if (childrenRes.error) throw childrenRes.error;
  if (baseAssignmentsRes.error) throw baseAssignmentsRes.error;

  const classrooms: ClassroomNormalized[] = (classroomsRes.data ?? [])
    .map((row: ClassroomRecord) => {
      const parsed = parseAgeRange(row.age_range);
      if (!parsed || typeof row.capacity !== 'number' || row.capacity <= 0)
        return null;
      return {
        id: row.id,
        name: row.name,
        minAgeMonths: parsed.min,
        maxAgeMonths: parsed.max,
        capacity: row.capacity,
      };
    })
    .filter(Boolean) as ClassroomNormalized[];

  if (classrooms.length === 0) {
    return; // nothing to optimize
  }

  const maxAgeByClassroom = new Map<string, number>();
  classrooms.forEach((c) => maxAgeByClassroom.set(c.id, c.maxAgeMonths));

  const children: ChildRecord[] = childrenRes.data ?? [];
  const baseAssignments: BaseAssignment[] = baseAssignmentsRes.data ?? [];
  const baseByChild = new Map<string, BaseAssignment>();
  baseAssignments.forEach((row) => baseByChild.set(row.child_id, row));

  const highestMaxAgeByChild = new Map<string, number>();
  const rememberPlacements = (rows: BaseAssignment[]) => {
    for (const row of rows) {
      const max = row.classroom_id ? maxAgeByClassroom.get(row.classroom_id) : undefined;
      if (max !== undefined && max > (highestMaxAgeByChild.get(row.child_id) ?? -1)) {
        highestMaxAgeByChild.set(row.child_id, max);
      }
    }
  };
  rememberPlacements(baseAssignments);

  const targetMonths = futureSchoolMonths(currentMonthKey);
  let previousMonthAssignments = baseByChild;
  const forecast: AssignmentInsert[] = [];

  for (const month of targetMonths) {
    const { data: existingRows, error } = await supabase
      .from('classroom_assignments')
      .select('child_id, classroom_id, schedule')
      .eq('user_id', userId)
      .eq('month', month);
    if (error) throw error;
    if (existingRows?.length) {
      const rows: BaseAssignment[] = existingRows;
      rememberPlacements(rows);
      previousMonthAssignments = new Map(rows.map((row) => [row.child_id, row]));
      continue;
    }

    const monthDate = parseMonthKey(month);

    // enrollment counters per classroom/day
    const enrolled: Record<string, Record<DayKey, number>> = {};
    classrooms.forEach((c) => {
      enrolled[c.id] = { M: 0, T: 0, W: 0, Th: 0, F: 0 };
    });

    const childMeta = children.map<DraftChild>((child) => {
      const prev = previousMonthAssignments.get(child.id);
      const ageMonths = ageInMonthsOn(child.dob, monthDate);
      const highestReached = highestMaxAgeByChild.get(child.id) ?? 0;
      return {
        id: child.id,
        days: parseScheduleDays(prev?.schedule),
        ageMonths,
        previousRoomId: prev?.classroom_id ?? null,
        eligible: classrooms.filter((c) =>
          ageMonths >= c.minAgeMonths && ageMonths <= c.maxAgeMonths && c.maxAgeMonths >= highestReached
        ),
        room: null,
      };
    });

    const fits = (room: ClassroomNormalized, days: DayKey[]) =>
      days.every((day) => enrolled[room.id][day] + 1 <= room.capacity);

    const place = (child: DraftChild, room: ClassroomNormalized) => {
      for (const day of child.days) {
        if (child.room) enrolled[child.room.id][day] -= 1;
        enrolled[room.id][day] += 1;
      }
      child.room = room;
    };

    const planned: DraftChild[] = [];
    const movable: DraftChild[] = [];
    for (const child of childMeta.sort(preferOlderChildren)) {
      const previousRoom = child.eligible.find((room) => room.id === child.previousRoomId);
      if (previousRoom && child.days.length > 0 && fits(previousRoom, child.days)) {
        place(child, previousRoom);
        planned.push(child);
      } else {
        movable.push(child);
      }
    }

    movable.sort((a, b) => a.eligible.length - b.eligible.length || preferOlderChildren(a, b));
    for (const child of movable) {
      if (child.days.length > 0) {
        let best: ClassroomNormalized | undefined;
        let bestScore = Infinity;
        for (const room of child.eligible) {
          if (!fits(room, child.days)) continue;
          const score = child.days.reduce((sum, day) => sum + room.capacity - enrolled[room.id][day], 0);
          if (!best || score < bestScore || (score === bestScore && room.id < best.id)) {
            best = room;
            bestScore = score;
          }
        }
        if (best) place(child, best);
      }
      planned.push(child);
    }

    // Give an unplaced child a room if at most one draft placement needs to move.
    for (const child of movable) {
      if (child.room || child.days.length === 0) continue;
      const openRoom = child.eligible.find((room) => fits(room, child.days));
      if (openRoom) {
        place(child, openRoom);
        continue;
      }

      for (const room of child.eligible) {
        const fullDays = child.days.filter((day) => enrolled[room.id][day] + 1 > room.capacity);
        for (const occupant of planned) {
          if (occupant.room !== room || !fullDays.every((day) => occupant.days.includes(day))) continue;
          const destination = occupant.eligible.find((other) => other !== room && fits(other, occupant.days));
          if (!destination) continue;
          place(occupant, destination);
          place(child, room);
          break;
        }
        if (child.room) break;
      }
    }

    const results: AssignmentInsert[] = planned.map((child) => ({
      child_id: child.id,
      classroom_id: child.room?.id ?? null,
      month,
      schedule: child.days.join(','),
      user_id: userId,
    }));
    // Only finalized placements should constrain the following month.
    rememberPlacements(results);
    forecast.push(...results);
    previousMonthAssignments = new Map(results.map((row) => [row.child_id, row]));
  }

  if (forecast.length > 0) {
    const { error } = await supabase.from('classroom_assignments').insert(forecast);
    if (error) throw error;
  }
}
