import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import type {
  ClassroomRequestPayload,
  ClassroomSubmission,
} from '@/types/classroom';
import { getSupabaseAdminClient } from '@/lib/supabaseAdmin';

const isValidPayload = (
  payload: unknown
): payload is ClassroomRequestPayload => {
  if (
    !payload ||
    typeof payload !== 'object' ||
    !Array.isArray((payload as ClassroomRequestPayload).classrooms)
  ) {
    return false;
  }

  const { classrooms } = payload as ClassroomRequestPayload;

  if (classrooms.length === 0) {
    return false;
  }

  return classrooms.every((classroom) => {
    if (!classroom || typeof classroom !== 'object') {
      return false;
    }

    const { id, name, age_range, capacity } = classroom as ClassroomSubmission;

    return (
      typeof name === 'string' &&
      name.trim().length > 0 &&
      typeof age_range === 'string' &&
      age_range.trim().length > 0 &&
      Number.isInteger(capacity) &&
      capacity > 0 &&
      (typeof id === 'undefined' ||
        (typeof id === 'string' && id.trim().length > 0))
    );
  });
};

export async function POST(request: Request) {
  const user = await auth();
  const userId = user.userId;
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = getSupabaseAdminClient();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!isValidPayload(body)) {
    return NextResponse.json(
      { error: 'Invalid classroom payload.' },
      { status: 400 }
    );
  }

  const rows = body.classrooms.map((classroom, sort_order) => ({
    id: classroom.id?.trim() ?? null,
    name: classroom.name.trim(),
    age_range: classroom.age_range.trim(),
    capacity: classroom.capacity,
    sort_order,
  }));

  const { error } = await supabase.rpc('save_daycare_classrooms', {
    p_user_id: userId,
    p_classrooms: rows,
  });
  if (error) {
    const invalidClassrooms = error.code === '22023';
    console.error('Supabase request failed', error);
    return NextResponse.json(
      {
        error: invalidClassrooms
          ? 'One or more classrooms are unavailable or duplicated.'
          : 'We could not save your classrooms right now. Please try again in a moment.',
      },
      { status: invalidClassrooms ? 400 : 502 }
    );
  }

  return NextResponse.json({ success: true }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const classroomIds =
    body && typeof body === 'object' && 'classroomIds' in body
      ? body.classroomIds
      : undefined;
  if (
    !Array.isArray(classroomIds) ||
    classroomIds.length === 0 ||
    !classroomIds.every((id): id is string =>
      typeof id === 'string' && id.length > 0 && id.trim() === id
    ) ||
    new Set(classroomIds).size !== classroomIds.length
  ) {
    return NextResponse.json({ error: 'Invalid classroom order.' }, { status: 400 });
  }

  const { error } = await getSupabaseAdminClient().rpc('reorder_daycare_classrooms', {
    p_user_id: userId,
    p_classroom_ids: classroomIds,
  });
  if (error) {
    console.error('Failed to reorder classrooms', error);
    return NextResponse.json(
      { error: 'We could not save the classroom order. Please try again.' },
      { status: 502 }
    );
  }

  return NextResponse.json({ success: true });
}

export async function DELETE(request: Request) {
  const user = await auth();
  const userId = user.userId;
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const classroomId = searchParams.get('id');

  if (!classroomId) {
    return NextResponse.json(
      { error: 'Missing classroom identifier.' },
      { status: 400 }
    );
  }

  const supabase = getSupabaseAdminClient();

  const { error } = await supabase
    .from('classrooms')
    .delete()
    .eq('id', classroomId)
    .eq('user_id', userId);

  if (error) {
    console.error('Failed to delete classroom', error);
    return NextResponse.json(
      { error: 'We could not remove that classroom. Please try again later.' },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
