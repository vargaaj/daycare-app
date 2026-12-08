// `xlsx` provides both workbook parsing and utilities for reading rows.
import { read, utils } from 'xlsx';
import { parseScheduleDays } from '@/lib/optimization/schedule';
import { UPLOAD_REQUIRED_COLUMNS } from '@/lib/upload/shared';
// Normalized row shape returned from the parser.
import type { WorksheetChildRow } from '@/types/upload';
// Structured error used to carry a user-facing message and HTTP status.
import { UploadRouteError } from '@/lib/upload/server/errors';

const headerLabels = new Map<string, string>(
  UPLOAD_REQUIRED_COLUMNS.map((name) => [name.toLowerCase(), name])
);
headerLabels.set('dob', 'Date Of Birth').set('notes', 'Notes');

// Excel serial dates are counted from this epoch in the workbook parser.
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

// Tiny formatter helper used by the ISO date builder below.
const pad = (value: number) => value.toString().padStart(2, '0');

/**
 * Formats a date as a calendar-only ISO string using UTC getters so workbook
 * parsing stays stable across server time zones.
 */
const formatDate = (date: Date) =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate()
  )}`;

/**
 * Builds a calendar date from explicit year/month/day parts and rejects values
 * that overflow into a different month.
 */
const buildDateFromParts = (
  year: number,
  month: number,
  day: number
): string | null => {
  // Create a UTC date so the result does not shift across server time zones.
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    // Reject invalid dates by verifying the constructed date still matches the
    // requested year, month, and day parts exactly.
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return formatDate(date);
};

/**
 * Normalizes common typed and string DOB values from the spreadsheet into the
 * ISO format expected by the rest of the upload pipeline.
 */
export const normalizeWorksheetDob = (value: unknown): string | null => {
  // `xlsx` can already give us real Date objects when the workbook metadata
  // marks the cell as a date, so this is the cleanest happy path.
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : formatDate(value);
  }

  // Excel sometimes stores dates as serial day counts. Convert them back to a
  // real JS Date relative to Excel's epoch before formatting.
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = Math.round(value * 24 * 60 * 60 * 1000);
    const date = new Date(EXCEL_EPOCH + milliseconds);
    return Number.isNaN(date.getTime()) ? null : formatDate(date);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    // Handle ISO strings explicitly so we reject invalid dates such as
    // `2019-02-31` instead of letting the Date constructor overflow them.
    const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (isoMatch) {
      return buildDateFromParts(
        Number(isoMatch[1]),
        Number(isoMatch[2]),
        Number(isoMatch[3])
      );
    }

    // Accept the common spreadsheet-style `M/D/YYYY` and `M.D.YYYY` variants.
    const slashMatch = trimmed.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
    if (slashMatch) {
      return buildDateFromParts(
        Number(slashMatch[3]),
        Number(slashMatch[1]),
        Number(slashMatch[2])
      );
    }

    // Fall back to the platform parser for any other date-like string the user
    // may have in the sheet, but only if the result is a real date.
    const parsedDate = new Date(trimmed.replace(/[.]/g, '/'));
    if (!Number.isNaN(parsedDate.getTime())) {
      return formatDate(parsedDate);
    }
  }

  return null;
};

/**
 * Parses the first worksheet in the uploaded workbook and enforces the
 * spreadsheet contract used by the upload flow.
 */
export function parseUploadedWorkbook(buffer: Buffer): WorksheetChildRow[] {
  // Parse the uploaded workbook once and let `xlsx` produce Date objects when possible.
  const workbook = read(buffer, { type: 'buffer', cellDates: true });

  if (workbook.SheetNames.length === 0) {
    throw new UploadRouteError(
      'The uploaded file does not contain any sheets.',
      400
    );
  }

  // Read physical rows to preserve spreadsheet row numbers and typed dates.
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const worksheetRows = utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: null,
    raw: true,
    blankrows: true,
  });
  const headers = worksheetRows[0]?.map((value) =>
    String(value ?? '').trim().toLowerCase()
  );

  if (!headers) {
    throw new UploadRouteError(
      'Unable to read the header row from the uploaded file.',
      400
    );
  }

  const columns = new Map<string, number>();
  const duplicates = new Set<string>();
  headers.forEach((header, index) => {
    const key = header === 'date of birth' ? 'dob' : header === 'note' ? 'notes' : header;
    if (!headerLabels.has(key)) return;
    if (columns.has(key)) duplicates.add(key);
    else columns.set(key, index);
  });

  if (duplicates.size > 0) {
    const names = [...duplicates].map((key) => headerLabels.get(key));
    throw new UploadRouteError(
      `The uploaded spreadsheet contains duplicate recognized columns: ${names.join(', ')}.`,
      400
    );
  }

  const missingColumns = UPLOAD_REQUIRED_COLUMNS.filter((name) => !columns.has(name.toLowerCase()));
  if (missingColumns.length > 0) {
    throw new UploadRouteError(
      `Missing required columns: ${missingColumns.join(', ')}. Please update the spreadsheet and try again.`,
      400
    );
  }

  const invalidRows: number[] = [];
  const invalidSchedules: number[] = [];
  const rows: WorksheetChildRow[] = [];
  const notesColumn = columns.get('notes');
  for (let index = 1; index < worksheetRows.length; index++) {
    const record = worksheetRows[index];
    const firstName = String(record[columns.get('first name')!] ?? '').trim();
    const lastName = String(record[columns.get('last name')!] ?? '').trim();
    const classroom = String(record[columns.get('classroom')!] ?? '').trim();
    const schedule = String(record[columns.get('schedule')!] ?? '').trim();
    const dob = normalizeWorksheetDob(record[columns.get('dob')!]);
    const notes = notesColumn === undefined ? null : String(record[notesColumn] ?? '').trim() || null;

    if (!firstName && !lastName && !classroom && !schedule && !dob && !notes) continue;
    if (!firstName || !lastName || !classroom || !schedule || !dob) {
      invalidRows.push(index + 1);
      continue;
    }

    const days = parseScheduleDays(schedule);
    if (days.length === 0) {
      invalidSchedules.push(index + 1);
      continue;
    }
    rows.push({ firstName, lastName, classroom, schedule: days.join(','), dob, notes });
  }

  if (invalidSchedules.length > 0) {
    throw new UploadRouteError(
      `Rows ${invalidSchedules.join(', ')} contain an unsupported schedule. Use weekdays such as M,W,F or Mon-Fri.`,
      400
    );
  }
  if (rows.length === 0) {
    throw new UploadRouteError(
      'No classroom data found in the uploaded spreadsheet.',
      400
    );
  }
  if (invalidRows.length > 0) {
    throw new UploadRouteError(
      `Rows ${invalidRows.join(', ')} are missing required values. Please fix them and re-upload the file.`,
      400
    );
  }
  return rows;
}
