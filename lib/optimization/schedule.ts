export type DayKey = 'M' | 'T' | 'W' | 'Th' | 'F';

const weekdays: DayKey[] = ['M', 'T', 'W', 'Th', 'F'];

const aliases = new Map<string, DayKey[]>([
  ...['mon', 'monday', 'm'].map((day): [string, DayKey[]] => [day, ['M']]),
  ...['tue', 'tues', 'tuesday', 'tu', 't'].map((day): [string, DayKey[]] => [day, ['T']]),
  ...['wed', 'weds', 'wednesday', 'w'].map((day): [string, DayKey[]] => [day, ['W']]),
  ...['thu', 'thur', 'thurs', 'thursday', 'th'].map((day): [string, DayKey[]] => [day, ['Th']]),
  ...['fri', 'friday', 'f'].map((day): [string, DayKey[]] => [day, ['F']]),
  ['mwf', ['M', 'W', 'F']],
  ['tth', ['T', 'Th']],
  ['tthh', ['T', 'Th']],
  ['weekday', weekdays],
  ['weekdays', weekdays],
]);

export function parseScheduleDays(schedule: string | null | undefined): DayKey[] {
  if (!schedule) return [];
  const result = new Set<DayKey>();
  const tokens = schedule.toLowerCase().match(/[a-z]+(?:\s*[-–—]\s*[a-z]+)?/g) ?? [];
  for (const token of tokens) {
    const days = aliases.get(token);
    if (days) {
      days.forEach((day) => result.add(day));
      continue;
    }
    const [start, end] = token.split(/\s*[-–—]\s*/);
    if (!end) continue;
    const from = aliases.get(start);
    const to = aliases.get(end);
    if (from?.length !== 1 || to?.length !== 1) continue;
    const first = weekdays.indexOf(from[0]);
    const last = weekdays.indexOf(to[0]);
    for (let index = first; index <= last; index++) result.add(weekdays[index]);
  }
  return [...result];
}

export function parseAgeRange(value: string | null): { min: number; max: number } | null {
  const match = value?.match(/(\d+)\s*[-–—]\s*(\d+)\s*(years?\b)?/i);
  if (!match) return null;
  const multiplier = match[3] ? 12 : 1;
  const min = Number(match[1]) * multiplier;
  const max = Number(match[2]) * multiplier;
  return Number.isFinite(max) && max >= min ? { min, max } : null;
}

// The target calendar date is represented by its UTC fields.
export function ageInMonthsOn(dobISO: string, onDate: Date): number {
  const [year, month, day] = dobISO.slice(0, 10).split('-').map(Number);
  return (onDate.getUTCFullYear() - year) * 12 + onDate.getUTCMonth() + 1 - month -
    Number(onDate.getUTCDate() < day);
}

export function futureSchoolMonths(currentMonth: string): string[] {
  const cursor = new Date(`${currentMonth}T00:00:00Z`);
  const end = Date.UTC(cursor.getUTCFullYear() + Number(cursor.getUTCMonth() >= 8), 7, 1);
  const months: string[] = [];
  cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  while (cursor.getTime() <= end) {
    months.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}
