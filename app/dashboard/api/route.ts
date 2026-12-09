import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getSupabaseAdminClient } from '@/lib/supabaseAdmin';
import { ageInMonthsOn, futureSchoolMonths, parseAgeRange, parseScheduleDays, type DayKey } from '@/lib/optimization/schedule';
import { loadAllRows } from '@/lib/supabaseRows';

type IncomingAssignment = {
  childId: string;
  classroomId: string | null;
  days: DayKey[];
};

type IncomingNewChild = {
  tempId: string;
  firstName: string;
  lastName: string;
  dob: string; // ISO date
  classroomId: string | null;
  days: DayKey[];
};

type ChildRow = {
  id: string;
  dob: string;
};

type AssignmentInsert = {
  child_id: string;
  classroom_id: string | null;
  month: string;
  schedule: string;
};

const DAY_KEYS: DayKey[] = ['M', 'T', 'W', 'Th', 'F'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isDayKeyArray = (value: unknown): value is DayKey[] =>
  Array.isArray(value) && value.every((v) => DAY_KEYS.includes(v as DayKey));

const isValidPayload = (
  body: unknown
): body is {
  month: string;
  assignments: IncomingAssignment[];
  newChildren?: IncomingNewChild[];
} => {
  if (!isRecord(body)) return false;
  if (typeof body.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(body.month)) {
    return false;
  }
  if (!Array.isArray(body.assignments)) return false;
  const validAssignments = body.assignments.every((a) => {
    if (!isRecord(a)) return false;
    return (
      typeof a.childId === 'string' &&
      (typeof a.classroomId === 'string' || a.classroomId === null) &&
      isDayKeyArray(a.days)
    );
  });
  if (!validAssignments) return false;
  if (body.newChildren !== undefined) {
    if (!Array.isArray(body.newChildren)) return false;
    const validNew = body.newChildren.every((c) => {
      if (!isRecord(c)) return false;
      return (
        typeof c.tempId === 'string' && c.tempId.length > 0 &&
        typeof c.firstName === 'string' && c.firstName.trim().length > 0 &&
        typeof c.lastName === 'string' && c.lastName.trim().length > 0 &&
        typeof c.dob === 'string' && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(c.dob) &&
        (typeof c.classroomId === 'string' || c.classroomId === null) &&
        isDayKeyArray(c.days)
      );
    });
    if (!validNew) return false;
    if (new Set(body.newChildren.map((child) => child.tempId)).size !== body.newChildren.length) return false;
  }
  return true;
};

const parseMonthKey = (key: string) => new Date(`${key}T00:00:00Z`);

export async function POST(request: Request) {
  const user = await auth();
  if (!user || !user.userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const userId = user.userId;
  const supabase = getSupabaseAdminClient();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (isRecord(body) && body.action === 'update-note') {
    if (
      typeof body.childId !== 'string' ||
      !body.childId.trim() ||
      (typeof body.notes !== 'string' && body.notes !== null)
    ) {
      return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('children')
      .update({ notes: body.notes })
      .eq('id', body.childId)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: 'Failed to save note' }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: 'Child not found' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  }

  if (!isValidPayload(body)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const { month, assignments, newChildren = [] } = body;

  // Load classrooms (for age/monotonic and capacity)
  const { data: classroomsData, error: classroomsError } = await supabase
    .from('classrooms')
    .select('id, name, age_range, capacity')
    .eq('user_id', userId);
  if (classroomsError) {
    console.error('Failed to load classrooms', classroomsError);
    return NextResponse.json(
      { error: 'Failed to load classrooms' },
      { status: 500 }
    );
  }
  const classrooms = (classroomsData ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    capacity: typeof c.capacity === 'number' ? c.capacity : null,
    age: parseAgeRange(c.age_range),
  }));

  const newChildRecords: ChildRow[] = newChildren.map((child) => ({
    id: child.tempId,
    dob: child.dob.slice(0, 10),
  }));
  const allAssignmentsMap = new Map<string, AssignmentInsert>();
  for (const change of assignments) {
    allAssignmentsMap.set(change.childId, {
      child_id: change.childId,
      classroom_id: change.classroomId,
      month,
      schedule: change.days.join(','),
    });
  }
  for (const child of newChildren) {
    allAssignmentsMap.set(child.tempId, {
      child_id: child.tempId,
      classroom_id: child.classroomId,
      month,
      schedule: child.days.join(','),
    });
  }
  const rowsToSave = [...allAssignmentsMap.values()];
  const childIdsToProject = new Set(allAssignmentsMap.keys());

  if (childIdsToProject.size > 0) {
    const targetMonths = futureSchoolMonths(month);
    if (targetMonths.length > 0) {
      const maxAge = Math.max(
        ...classrooms.map((c) => (c.age ? c.age.max : 0))
      );
      const oldestClassrooms = classrooms
        .filter((c) => c.age && c.age.max === maxAge)
        .map((c) => c.id);
      const maxAgeByClassroom = new Map<string, number>();
      classrooms.forEach((c) => {
        if (c.age) maxAgeByClassroom.set(c.id, c.age.max);
      });

      const existingChildIds = Array.from(childIdsToProject).filter(
        (id) => !newChildRecords.find((c) => c.id === id)
      );
      const { data: existingChildrenRows, error: childrenFetchError } =
        existingChildIds.length > 0
          ? await supabase
              .from('children')
              .select('id, dob')
              .eq('user_id', userId)
              .in('id', existingChildIds)
          : { data: [], error: null };
      if (childrenFetchError) {
        console.error('Failed to load child records', childrenFetchError);
        return NextResponse.json(
          { error: 'Failed to load child records' },
          { status: 500 }
        );
      }

      const childRecords: ChildRow[] = [
        ...newChildRecords,
        ...(existingChildrenRows ?? []),
      ];
      const childDobById = new Map<string, string>();
      childRecords.forEach((c) => childDobById.set(c.id, c.dob));

      const [historyRes, futureRes] = await Promise.all([
        existingChildIds.length > 0
          ? loadAllRows(supabase
            .from('classroom_assignments')
            .select('child_id, classroom_id')
            .eq('user_id', userId)
            .in('child_id', existingChildIds)
            .lte('month', month)
            .order('month')
            .order('child_id'))
          : { data: [], error: null },
        loadAllRows(supabase
          .from('classroom_assignments')
          .select('child_id, classroom_id, schedule, month')
          .eq('user_id', userId)
          .in('month', targetMonths)
          .order('month')
          .order('child_id')),
      ]);
      if (historyRes.error || futureRes.error) {
        console.error('Failed to load projection data', historyRes.error ?? futureRes.error);
        return NextResponse.json({ error: 'Failed to load future assignments' }, { status: 500 });
      }

      const highestReachedByChild = new Map<string, number>();
      historyRes.data.forEach((row) => {
        if (!row.classroom_id) return;
        const classMax = maxAgeByClassroom.get(row.classroom_id);
        if (typeof classMax !== 'number') return;
        const prev = highestReachedByChild.get(row.child_id) ?? 0;
        if (classMax > prev) highestReachedByChild.set(row.child_id, classMax);
      });

      allAssignmentsMap.forEach((a) => {
        if (!a.classroom_id) return;
        const classMax = maxAgeByClassroom.get(a.classroom_id);
        if (typeof classMax !== 'number') return;
        const prev = highestReachedByChild.get(a.child_id) ?? 0;
        if (classMax > prev) highestReachedByChild.set(a.child_id, classMax);
      });

      const baselineCounts = new Map<
        string,
        Record<string, Record<DayKey, number>>
      >();
      targetMonths.forEach((m) => {
        baselineCounts.set(m, {});
      });

      futureRes.data.forEach((a) => {
        if (childIdsToProject.has(a.child_id)) return;
        if (!a.classroom_id) return;
        const monthBucket = baselineCounts.get(a.month);
        if (!monthBucket) return;
        if (!monthBucket[a.classroom_id]) {
          monthBucket[a.classroom_id] = { M: 0, T: 0, W: 0, Th: 0, F: 0 };
        }
        const days = parseScheduleDays(a.schedule);
        days.forEach((d) => {
          monthBucket[a.classroom_id][d] += 1;
        });
      });

      for (const childId of childIdsToProject) {
        const dob = childDobById.get(childId);
        if (!dob) continue;
        const currentAssign = allAssignmentsMap.get(childId);
        if (!currentAssign) continue;

        const scheduleDays = parseScheduleDays(currentAssign.schedule);
        let highestReached = highestReachedByChild.get(childId) ?? 0;
        let prevClassroomId = currentAssign.classroom_id;

        if (!currentAssign.classroom_id) {
          for (const targetMonth of targetMonths) {
            rowsToSave.push({
              child_id: childId,
              classroom_id: null,
              month: targetMonth,
              schedule: currentAssign.schedule,
            });
          }
          continue;
        }

        for (const targetMonth of targetMonths) {
          const targetDate = parseMonthKey(targetMonth);
          const ageMonths = ageInMonthsOn(dob, targetDate);
          const monthBucket = baselineCounts.get(targetMonth) ?? {};

          if (scheduleDays.length === 0) {
            rowsToSave.push({
              child_id: childId,
              classroom_id: null,
              month: targetMonth,
              schedule: '',
            });
            prevClassroomId = null;
            continue;
          }

          const eligible = classrooms.filter((c) => {
            if (!c.age) return false;
            const inRange = ageMonths >= c.age.min && ageMonths <= c.age.max;
            const monotonic = c.age.max >= highestReached;
            return inRange && monotonic;
          });

          const isAtOldest =
            highestReached >= maxAge ||
            (prevClassroomId && oldestClassrooms.includes(prevClassroomId));
          const filteredEligible = isAtOldest
            ? eligible.filter((c) => oldestClassrooms.includes(c.id))
            : eligible;

          let chosen: string | null = null;

          if (prevClassroomId) {
            const current = filteredEligible.find(
              (c) => c.id === prevClassroomId
            );
            if (current && typeof current.capacity === 'number') {
              const counts = monthBucket[current.id] ?? {
                M: 0,
                T: 0,
                W: 0,
                Th: 0,
                F: 0,
              };
              const fitsCurrent = scheduleDays.every(
                (d) => counts[d] + 1 <= current.capacity!
              );
              if (fitsCurrent) {
                chosen = current.id;
              }
            }
          }

          if (!chosen) {
            let best: { id: string | null; score: number } = {
              id: null,
              score: Infinity,
            };
            for (const c of filteredEligible) {
              if (typeof c.capacity !== 'number') continue;
              const counts = monthBucket[c.id] ?? {
                M: 0,
                T: 0,
                W: 0,
                Th: 0,
                F: 0,
              };
              const fits = scheduleDays.every(
                (d) => counts[d] + 1 <= c.capacity!
              );
              if (!fits) continue;
              const score = scheduleDays.reduce(
                (acc, d) => acc + (c.capacity! - counts[d]),
                0
              );
              if (
                score < best.score ||
                (score === best.score && best.id && c.id < best.id)
              ) {
                best = { id: c.id, score };
              }
            }
            chosen = best.id;
          }

          if (chosen) {
            const counts = monthBucket[chosen] ?? {
              M: 0,
              T: 0,
              W: 0,
              Th: 0,
              F: 0,
            };
            scheduleDays.forEach((d) => {
              counts[d] += 1;
            });
            monthBucket[chosen] = counts;
            const assignedMax = maxAgeByClassroom.get(chosen);
            if (
              typeof assignedMax === 'number' &&
              assignedMax > highestReached
            ) {
              highestReached = assignedMax;
            }
            prevClassroomId = chosen;
          } else {
            prevClassroomId = null;
          }

          rowsToSave.push({
            child_id: childId,
            classroom_id: chosen,
            month: targetMonth,
            schedule: scheduleDays.join(','),
          });
        }
      }
    }
  }

  if (rowsToSave.length === 0) {
    return NextResponse.json({ success: true, childIdMap: {} });
  }

  // Current edits, new children, and their forecast land together or not at all.
  const { data: childIdMap, error } = await supabase.rpc('save_daycare_assignments', {
    p_user_id: userId,
    p_assignments: rowsToSave,
    p_new_children: newChildren.map((child) => ({
      temp_id: child.tempId,
      first_name: child.firstName.trim(),
      last_name: child.lastName.trim(),
      dob: child.dob.slice(0, 10),
    })),
  });
  if (error) {
    console.error('Failed to save assignments', error);
    return NextResponse.json(
      { error: error.code === '22023' ? error.message : 'Failed to save assignments' },
      { status: error.code === '22023' ? 400 : 500 }
    );
  }

  return NextResponse.json({ success: true, childIdMap });
}
