// Supabase client type used by the persistence helpers.
import type { SupabaseClient } from '@supabase/supabase-js';
// Shared upload types used by the persistence result and parser input.
import type { UploadSuccessCounts, WorksheetChildRow } from '@/types/upload';
// Structured error used to map helper failures back to HTTP responses.
import { UploadRouteError } from '@/lib/upload/server/errors';

// Input shape for the persistence helper.
type PersistUploadedWorkbookRowsArgs = {
  // Shared Supabase admin client passed in from the route.
  supabase: SupabaseClient;
  // Signed-in user id used to scope all queries.
  userId: string;
  // Parsed worksheet rows ready for database persistence.
  rows: WorksheetChildRow[];
  month: string;
};

// Minimal classroom record shape needed for name-to-id resolution.
type ClassroomRow = {
  id: string;
  name: string;
};

const buildChildKey = (firstName: string, lastName: string, dob: string) =>
  `${firstName.toLowerCase()}|${lastName.toLowerCase()}|${dob}`;

const buildClassroomKey = (name: string) => name.toLowerCase();

/**
 * Loads the classroom ids needed to turn workbook classroom names into foreign
 * keys during assignment creation.
 */
const loadClassroomMap = async (
  supabase: SupabaseClient,
  userId: string
): Promise<Map<string, string>> => {
  // Load every classroom for the signed-in user so workbook classroom names can
  // be resolved into foreign keys during assignment creation.
  const { data, error } = await supabase
    .from('classrooms')
    .select('id, name')
    .eq('user_id', userId);

  if (error) {
    throw new UploadRouteError(
      'Failed to load existing classrooms. Please try again.',
      500
    );
  }

  // Store the classroom ids in a case-insensitive lookup keyed by classroom name.
  const classroomMap = new Map<string, string>();
  (data as ClassroomRow[] | null)?.forEach((classroom) => {
    classroomMap.set(buildClassroomKey(classroom.name), classroom.id);
  });

  return classroomMap;
};

export async function persistUploadedWorkbookRows({
  supabase,
  userId,
  rows,
  month,
}: PersistUploadedWorkbookRowsArgs): Promise<UploadSuccessCounts> {
  // Resolve every classroom name up front so we can fail before destructive
  // deletes if the workbook references classrooms the user has not configured.
  const classroomMap = await loadClassroomMap(supabase, userId);
  const classroomNames = Array.from(
    // Trim and deduplicate the classroom names referenced by the workbook rows.
    new Set(rows.map((row) => row.classroom.trim()).filter(Boolean))
  );
  const missingClassrooms = classroomNames.filter(
    (name) => !classroomMap.has(buildClassroomKey(name))
  );

  if (missingClassrooms.length > 0) {
    throw new UploadRouteError(
      `The following classrooms do not exist for your account: ${missingClassrooms.join(
        ', '
      )}. Please create them before uploading.`,
      400
    );
  }

  const roster = new Map<string, {
    first_name: string;
    last_name: string;
    dob: string;
    notes: string | null;
    classroom_id: string;
    schedule: string;
  }>();
  for (const row of rows) {
    roster.set(buildChildKey(row.firstName, row.lastName, row.dob), {
      first_name: row.firstName,
      last_name: row.lastName,
      dob: row.dob,
      notes: row.notes ?? null,
      classroom_id: classroomMap.get(buildClassroomKey(row.classroom))!,
      schedule: row.schedule,
    });
  }
  // A single database call keeps the old roster intact if any insert fails.
  const { error } = await supabase.rpc('replace_daycare_roster', {
    p_user_id: userId,
    p_month: month,
    p_rows: [...roster.values()],
  });
  if (error) {
    console.error('Failed to replace roster', error);
    throw new UploadRouteError(
      error.code === '22023'
        ? error.message
        : 'We could not confirm the roster replacement. Check your roster before trying again.',
      error.code === '22023' ? 400 : 500
    );
  }

  return {
    childrenCreated: roster.size,
    childrenReused: 0,
    assignmentsProcessed: roster.size,
  };
}
