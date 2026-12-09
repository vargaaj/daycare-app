'use client';

import { useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ageInMonthsOn, parseScheduleDays, type DayKey } from '@/lib/optimization/schedule';

type Classroom = {
  id: string;
  name: string;
  capacity: number | null;
  ageRange: string | null;
};

type Child = {
  id: string;
  firstName: string;
  lastName: string;
  dob: string;
  notes: string | null;
};

const DAY_KEYS = ['M', 'T', 'W', 'Th', 'F'] as const;

type Assignment = {
  childId: string;
  classroomId: string | null;
  days: DayKey[];
};

type DashboardData = {
  classrooms: Classroom[];
  children: Child[];
  assignments: {
    childId: string;
    classroomId: string | null;
    schedule: string | null;
  }[];
};

type Props = {
  data: DashboardData;
  month: string;
  currentMonth: string;
  lastMonth: string;
};

const padMonth = (value: number) => value.toString().padStart(2, '0');

const firstOfMonthKey = (date: Date) =>
  `${date.getFullYear()}-${padMonth(date.getMonth() + 1)}-01`;

const parseMonthKey = (key: string) => {
  const [yearStr, monthStr] = key.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr) - 1;
  return new Date(year, month, 1);
};

const formatMonthLabel = (key: string) => {
  const d = parseMonthKey(key);
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

export function ClassroomDashboard({ data, month, currentMonth, lastMonth }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const monthOptions = useMemo(() => {
    const options: { key: string; label: string }[] = [];
    const end = parseMonthKey(lastMonth);
    for (const date = parseMonthKey(currentMonth); date <= end; date.setMonth(date.getMonth() + 1)) {
      const key = firstOfMonthKey(date);
      options.push({ key, label: formatMonthLabel(key) });
    }
    return options;
  }, [currentMonth, lastMonth]);

  const { classrooms } = data;
  const [selectedClassroomId, setSelectedClassroomId] = useState<string>();
  const noteDialog = useRef<HTMLDialogElement>(null);
  const [selectedNote, setSelectedNote] = useState<Child | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [sortKey, setSortKey] = useState<'firstName' | 'lastName' | 'age'>('age');
  const [sortDirection, setSortDirection] = useState<'ascending' | 'descending'>('descending');
  const [newChildren, setNewChildren] = useState<Child[]>([]);
  const children = useMemo(
    () => newChildren.length ? [...data.children, ...newChildren] : data.children,
    [data.children, newChildren]
  );
  const initialAssignments = useMemo(
    () => data.assignments.map(({ childId, classroomId, schedule }) => ({
      childId, classroomId, days: parseScheduleDays(schedule),
    })),
    [data.assignments]
  );
  const [draftAssignments, setDraftAssignments] = useState<Assignment[] | null>(null);
  const currentMonthAssignments = draftAssignments ?? initialAssignments;
  const [newFirst, setNewFirst] = useState('');
  const [newLast, setNewLast] = useState('');
  const [newAge, setNewAge] = useState<string>('');
  const [newDays, setNewDays] = useState<DayKey[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);

  const resetLocalChanges = () => {
    setNewChildren([]);
    setDraftAssignments(null);
    setNewFirst('');
    setNewLast('');
    setNewAge('');
    setNewDays([]);
    setShowAddForm(false);
  };

  const confirmDiscardChanges = () =>
    window.confirm(
      'You have unsaved changes.\nAre you sure you want to leave without saving?'
    );

  const handleMonthChange = (value: string) => {
    if (draftAssignments && !confirmDiscardChanges()) return;
    startTransition(() => router.push(`/dashboard?month=${value}`));
  };

  const handleClassroomChange = (value: string) => {
    if (draftAssignments && !confirmDiscardChanges()) return;
    resetLocalChanges();
    setSelectedClassroomId(value);
  };

  const firstClassroomId = classrooms[0]?.id ?? '';
  const resolvedSelectedClassroomId =
    selectedClassroomId ??
    (initialAssignments.some((a) => a.classroomId === firstClassroomId)
      ? firstClassroomId
      : initialAssignments.find((a) => a.classroomId)?.classroomId ?? firstClassroomId);

  const classroomAssignments = useMemo(
    () =>
      currentMonthAssignments.filter(
        (a) => a.classroomId === resolvedSelectedClassroomId
      ),
    [currentMonthAssignments, resolvedSelectedClassroomId]
  );

  const enrolledCount = classroomAssignments.length;
  const selectedClassroom = classrooms.find(
    (c) => c.id === resolvedSelectedClassroomId
  );
  const capacity = selectedClassroom?.capacity ?? null;
  const ageRange = selectedClassroom?.ageRange ?? null;

  const dayCountsByClassroom = useMemo(() => {
    const counts: Record<string, Record<DayKey, number>> = {};
    currentMonthAssignments.forEach((a) => {
      const classroomId = a.classroomId;
      if (!classroomId) return;
      if (!counts[classroomId]) {
        counts[classroomId] = { M: 0, T: 0, W: 0, Th: 0, F: 0 };
      }
      a.days.forEach((d) => {
        counts[classroomId][d] += 1;
      });
    });
    return counts;
  }, [currentMonthAssignments]);

  const dayCounts = useMemo(
    () =>
      dayCountsByClassroom[resolvedSelectedClassroomId] ?? {
        M: 0,
        T: 0,
        W: 0,
        Th: 0,
        F: 0,
      },
    [dayCountsByClassroom, resolvedSelectedClassroomId]
  );

  const capacityByClassroom = useMemo(() => {
    const map = new Map<string, number>();
    classrooms.forEach((c) => {
      if (typeof c.capacity === 'number') {
        map.set(c.id, c.capacity);
      }
    });
    return map;
  }, [classrooms]);

  const dayAtCapacity = useMemo(() => {
    const status: Record<DayKey, boolean> = {
      M: false,
      T: false,
      W: false,
      Th: false,
      F: false,
    };
    if (typeof capacity === 'number') {
      DAY_KEYS.forEach((d) => {
        status[d] = dayCounts[d] >= capacity;
      });
    }
    return status;
  }, [capacity, dayCounts]);

  const childById = useMemo(() => {
    const map = new Map<string, Child>();
    children.forEach((c) => map.set(c.id, c));
    return map;
  }, [children]);

  const monthDate = new Date(`${month}T00:00:00Z`);
  const rows = classroomAssignments
    .map((a) => {
      const child = childById.get(a.childId);
      if (!child) return null;
      const ageMonths = ageInMonthsOn(child.dob, monthDate);
      return { assignment: a, child, ageMonths };
    })
    .filter(
      (r): r is { assignment: Assignment; child: Child; ageMonths: number } =>
        Boolean(r)
    );
  rows.sort(({ child: left }, { child: right }) => {
    const comparison = sortKey === 'age'
      ? right.dob.localeCompare(left.dob)
      : left[sortKey].localeCompare(right[sortKey]);
    return sortDirection === 'ascending' ? comparison : -comparison;
  });
  const toggleSort = (key: 'firstName' | 'lastName' | 'age') => {
    if (sortKey === key) {
      setSortDirection((direction) => direction === 'ascending' ? 'descending' : 'ascending');
    } else {
      setSortKey(key);
      setSortDirection(key === 'age' ? 'descending' : 'ascending');
    }
  };

  const setDay = (childId: string, day: DayKey, enabled: boolean) => {
    setDraftAssignments((prev) =>
      (prev ?? initialAssignments).map((a) => {
        if (a.childId !== childId) return a;
        const has = a.days.includes(day);
        if (enabled && !has) {
          return { ...a, days: [...a.days, day] };
        }
        if (!enabled && has) {
          return { ...a, days: a.days.filter((d) => d !== day) };
        }
        return a;
      })
    );
  };

  const updateClassroom = (childId: string, classroomId: string) => {
    const nextClassroomId = classroomId || null;
    const current = currentMonthAssignments.find((a) => a.childId === childId);
    if (!current || current.classroomId === nextClassroomId) return;
    if (nextClassroomId) {
      const cap = capacityByClassroom.get(nextClassroomId);
      if (typeof cap === 'number' && current.days.length > 0) {
        const counts = dayCountsByClassroom[nextClassroomId] ?? {
          M: 0,
          T: 0,
          W: 0,
          Th: 0,
          F: 0,
        };
        const violatingDays = current.days.filter((d) => counts[d] + 1 > cap);
        if (violatingDays.length > 0) {
          const className =
            classrooms.find((c) => c.id === nextClassroomId)?.name ??
            'Selected classroom';
          const confirmMove = window.confirm(
            `${className} is at capacity on ${violatingDays.join(
              ', '
            )}. Move this child anyway?`
          );
          if (!confirmMove) return;
        }
      }
    }
    setDraftAssignments((prev) =>
      (prev ?? initialAssignments).map((a) =>
        a.childId === childId ? { ...a, classroomId: nextClassroomId } : a
      )
    );
  };

  const onSave = () => {
    if (!draftAssignments || isPending) return;
    const initialByChild = new Map(initialAssignments.map((a) => [a.childId, a]));
    const assignments: Assignment[] = [];
    const newChildrenPayload: (Pick<Child, 'firstName' | 'lastName' | 'dob'> &
      Omit<Assignment, 'childId'> & { tempId: string })[] = [];
    for (const assignment of draftAssignments) {
      const { childId, classroomId, days } = assignment;
      const initial = initialByChild.get(childId);
      if (!initial) {
        const { firstName, lastName, dob } = childById.get(childId)!;
        newChildrenPayload.push({ tempId: childId, firstName, lastName, dob, classroomId, days });
      } else if (
        initial.classroomId !== classroomId ||
        initial.days.length !== days.length ||
        days.some((day) => !initial.days.includes(day))
      ) {
        assignments.push(assignment);
      }
    }
    if (!assignments.length && !newChildrenPayload.length) {
      resetLocalChanges();
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch('/dashboard/api', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ month, assignments, newChildren: newChildrenPayload }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error?.error ?? 'Failed to save');
        }
        startTransition(() => {
          resetLocalChanges();
          router.refresh();
        });
      } catch (error) {
        alert(
          'Failed to save changes: ' +
            (error instanceof Error ? error.message : 'Unknown error')
        );
      }
    });
  };
  const onSaveNote = () => {
    if (!selectedNote || isPending) return;
    const notes = noteDraft.trim() ? noteDraft : null;

    startTransition(async () => {
      try {
        const response = await fetch('/dashboard/api', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update-note',
            childId: selectedNote.id,
            notes,
          }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error?.error ?? 'Failed to save note');
        }
        noteDialog.current?.close();
        router.refresh();
      } catch (error) {
        alert(
          'Failed to save note: ' +
            (error instanceof Error ? error.message : 'Unknown error')
        );
      }
    });
  };

  const toggleNewDay = (day: DayKey) => {
    setNewDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const missingFirst = newFirst.trim().length === 0;
  const missingLast = newLast.trim().length === 0;
  const ageNum = Number(newAge);
  const invalidAge =
    newAge.trim().length === 0 ||
    !(Number.isFinite(ageNum) && Number.isInteger(ageNum) && ageNum >= 0);
  const noDays = newDays.length === 0;
  const capacityViolations = useMemo(() => {
    if (typeof capacity !== 'number') return [];
    return newDays.filter((d) => dayAtCapacity[d]);
  }, [capacity, newDays, dayAtCapacity]);

  const canAddNewChild = useMemo(() => {
    const validName = !missingFirst && !missingLast;
    const validAge = !invalidAge;
    const hasDays = !noDays;
    return validAge && validName && hasDays;
  }, [missingFirst, missingLast, invalidAge, noDays]);

  const onAddChild = () => {
    if (!canAddNewChild) return;
    if (capacityViolations.length > 0) {
      const confirmAdd = window.confirm(
        `The following days are already at capacity: ${capacityViolations.join(
          ', '
        )}. Add this child anyway?`
      );
      if (!confirmAdd) return;
    }
    const ageNumParsed = Number(newAge);
    const id = `temp-${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    const dob = (() => {
      const today = new Date();
      const yearsAgo = Math.floor(ageNumParsed / 12);
      const monthsAgo = ageNumParsed % 12;
      return new Date(
        today.getFullYear() - yearsAgo,
        today.getMonth() - monthsAgo,
        today.getDate()
      ).toISOString();
    })();
    const child: Child = {
      id,
      firstName: newFirst.trim(),
      lastName: newLast.trim(),
      dob,
      notes: null,
    };
    setNewChildren((prev) => [...prev, child]);
    setDraftAssignments((prev) => [
      ...(prev ?? initialAssignments),
      {
        childId: id,
        classroomId: resolvedSelectedClassroomId || null,
        days: newDays,
      },
    ]);
    setNewFirst('');
    setNewLast('');
    setNewAge('');
    setNewDays([]);
    setShowAddForm(false);
  };

  return (
    <section className="px-4">
      <fieldset disabled={isPending} className="mx-auto w-full min-w-0 max-w-6xl">
        <header className="mb-6 flex flex-col justify-between gap-4 sm:mb-8 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-3xl font-semibold text-slate-900 sm:text-4xl">
              Classroom Dashboard
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              View and edit monthly classroom assignments.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <span className="font-medium">Month</span>
              <select
                value={month}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              >
                {monthOptions.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <span className="font-medium">Classroom</span>
              <select
                value={resolvedSelectedClassroomId}
                onChange={(e) => handleClassroomChange(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              >
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </header>

        <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Daily capacity
              </p>
              <p className="text-xs text-slate-600">
                Each day is checked against capacity; total headcount may exceed
                capacity if days differ.
              </p>
            </div>
            <div className="text-xs text-slate-600">
              <span className="font-semibold">Age range:</span>{' '}
              {ageRange ?? '—'}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {DAY_KEYS.map((d) => {
              const count = dayCounts[d];
              const cap = capacity;
              const isFull = typeof cap === 'number' ? count >= cap : false;
              const label =
                d === 'M'
                  ? 'Mon'
                  : d === 'T'
                  ? 'Tue'
                  : d === 'W'
                  ? 'Wed'
                  : d === 'Th'
                  ? 'Thu'
                  : 'Fri';
              return (
                <div
                  key={d}
                  className={`rounded-lg border px-3 py-2 text-sm shadow-sm ${
                    isFull
                      ? 'border-rose-200 bg-rose-50'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {label}
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        isFull ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {typeof cap === 'number' ? `${count}/${cap}` : count}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {typeof cap === 'number'
                      ? isFull
                        ? 'At capacity'
                        : `${cap - count} open`
                      : 'No capacity set'}
                  </p>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-slate-600">
            Total enrolled: {enrolledCount}
          </p>
        </div>

        <div className="mb-3 flex items-center justify-between sm:mb-4">
          <button
            type="button"
            onClick={() => {
              if (!showAddForm) {
                setNewFirst('');
                setNewLast('');
                setNewAge('');
                setNewDays([]);
              }
              setShowAddForm((v) => !v);
            }}
            className="inline-flex items-center rounded-full bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-indigo-300"
          >
            {showAddForm ? 'Close' : 'Add Child'}
          </button>
        </div>

        {showAddForm ? (
          <div className="mb-4 grid grid-cols-1 items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:mb-6 sm:grid-cols-[1fr,1fr,140px,auto]">
            <label className="flex flex-col text-sm text-slate-700">
              <span className="font-medium">
                First Name <span className="text-rose-600">*</span>
              </span>
              <input
                type="text"
                value={newFirst}
                onChange={(e) => setNewFirst(e.target.value)}
                placeholder="e.g., Maya"
                required
                aria-invalid={missingFirst}
                className={
                  `mt-1 rounded-lg border bg-white px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 ` +
                  (missingFirst
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100'
                    : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100')
                }
              />
            </label>
            <label className="flex flex-col text-sm text-slate-700">
              <span className="font-medium">
                Last Name <span className="text-rose-600">*</span>
              </span>
              <input
                type="text"
                value={newLast}
                onChange={(e) => setNewLast(e.target.value)}
                placeholder="e.g., Lopez"
                required
                aria-invalid={missingLast}
                className={
                  `mt-1 rounded-lg border bg-white px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 ` +
                  (missingLast
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100'
                    : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100')
                }
              />
            </label>
            <label className="flex flex-col text-sm text-slate-700">
              <span className="font-medium">
                Age (months) <span className="text-rose-600">*</span>
              </span>
              <input
                type="number"
                min={0}
                value={newAge}
                onChange={(e) => setNewAge(e.target.value)}
                placeholder="e.g., 30"
                required
                aria-invalid={invalidAge}
                className={
                  `mt-1 rounded-lg border bg-white px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 ` +
                  (invalidAge
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100'
                    : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100')
                }
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {DAY_KEYS.map((d) => {
                const checked = newDays.includes(d);
                const isFull = dayAtCapacity[d];
                return (
                  <label
                    key={d}
                    title={isFull ? 'At capacity' : 'Available'}
                    className={
                      `inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition ` +
                      (checked
                        ? isFull
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : 'border-indigo-200 bg-indigo-50 text-indigo-700'
                        : isFull
                        ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')
                    }
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleNewDay(d)}
                      className="sr-only"
                    />
                    {d}
                  </label>
                );
              })}
              {noDays ? (
                <span className="text-xs font-medium text-rose-600">
                  Select at least one day
                </span>
              ) : null}
              {capacityViolations.length > 0 ? (
                <span className="text-xs font-medium text-amber-700">
                  Selected days at capacity: {capacityViolations.join(', ')}
                </span>
              ) : null}
              <button
                type="button"
                onClick={onAddChild}
                disabled={!canAddNewChild}
                className="ml-2 inline-flex items-center rounded-full bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-indigo-300"
              >
                Add to Classroom
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(false);
                  setNewFirst('');
                  setNewLast('');
                  setNewAge('');
                  setNewDays([]);
                }}
                className="inline-flex items-center rounded-full border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50/80">
              <tr>
                <th
                  aria-sort={sortKey === 'firstName' ? sortDirection : undefined}
                  className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 sm:px-6"
                >
                  <button type="button" className="cursor-pointer" onClick={() => toggleSort('firstName')}>
                    First Name
                    {sortKey === 'firstName' && (
                      <span aria-hidden="true">{sortDirection === 'ascending' ? ' ↑' : ' ↓'}</span>
                    )}
                  </button>
                </th>
                <th
                  aria-sort={sortKey === 'lastName' ? sortDirection : undefined}
                  className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 sm:px-6"
                >
                  <button type="button" className="cursor-pointer" onClick={() => toggleSort('lastName')}>
                    Last Name
                    {sortKey === 'lastName' && (
                      <span aria-hidden="true">{sortDirection === 'ascending' ? ' ↑' : ' ↓'}</span>
                    )}
                  </button>
                </th>
                <th
                  aria-sort={sortKey === 'age' ? sortDirection : undefined}
                  className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 sm:px-6"
                >
                  <button type="button" className="cursor-pointer" onClick={() => toggleSort('age')}>
                    Age (months)
                    {sortKey === 'age' && (
                      <span aria-hidden="true">{sortDirection === 'ascending' ? ' ↑' : ' ↓'}</span>
                    )}
                  </button>
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 sm:px-6">
                  Days
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 sm:px-6">
                  Classroom
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 sm:px-6">
                  Notes
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 sm:px-6">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td
                    className="px-4 py-6 text-center text-sm text-slate-500 sm:px-6"
                    colSpan={7}
                  >
                    No children assigned to this classroom for{' '}
                    {formatMonthLabel(month)}.
                  </td>
                </tr>
              ) : (
                rows.map(({ assignment, child, ageMonths }) => {
                  const isDraftChild = newChildren.some((draftChild) => draftChild.id === child.id);
                  return (
                  <tr key={child.id} className="hover:bg-slate-50/50">
                    <td className="px-4 py-3 text-sm text-slate-900 sm:px-6">
                      {child.firstName}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-900 sm:px-6">
                      {child.lastName}
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-700 sm:px-6">
                      {ageMonths}
                    </td>
                    <td className="px-4 py-3 sm:px-6">
                      <div className="flex flex-wrap gap-1.5">
                        {DAY_KEYS.map((d) => {
                          const checked = assignment.days.includes(d);
                          return (
                            <label
                              key={d}
                              className={
                                `inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition ` +
                                (checked
                                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')
                              }
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setDay(child.id, d, e.target.checked)
                                }
                                className="sr-only"
                              />
                              {d}
                            </label>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-3 sm:px-6">
                      <select
                        value={assignment.classroomId ?? ''}
                        onChange={(e) =>
                          updateClassroom(child.id, e.target.value)
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                      >
                        {classrooms.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                        <option value="">Unassigned</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-sm sm:px-6">
                      <button
                        type="button"
                        disabled={isDraftChild}
                        onClick={() => {
                          setSelectedNote(child);
                          setNoteDraft(child.notes ?? '');
                          noteDialog.current?.showModal();
                        }}
                        className="text-xs font-semibold text-indigo-600 transition hover:text-indigo-700"
                      >
                        View Note(s)
                      </button>
                      {isDraftChild && (
                        <span className="ml-2 text-xs text-slate-500">
                          Save the child before adding notes
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm sm:px-6">
                      <button
                        type="button"
                        onClick={() => updateClassroom(child.id, '')}
                        className="text-xs font-semibold text-rose-600 transition hover:text-rose-700"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onSave}
            disabled={!draftAssignments}
            className="inline-flex items-center rounded-full bg-indigo-600 px-6 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-indigo-300"
          >
            Save Changes
          </button>
        </div>
      </fieldset>
      <dialog
        ref={noteDialog}
        aria-labelledby="child-note-title"
        onClose={() => {
          setSelectedNote(null);
          setNoteDraft('');
        }}
        className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-2xl border border-slate-200 p-0 shadow-xl backdrop:bg-slate-900/40"
      >
        {selectedNote && (
          <div className="p-6">
            <h2 id="child-note-title" className="text-lg font-semibold text-slate-900">
              Notes for {selectedNote.firstName} {selectedNote.lastName}
            </h2>
            <label className="mt-4 block text-sm font-medium text-slate-700">
              Notes
              <textarea
                rows={8}
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                disabled={isPending}
                className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </label>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => noteDialog.current?.close()}
                disabled={isPending}
                className="rounded-full border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onSaveNote}
                disabled={isPending}
                className="rounded-full bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
