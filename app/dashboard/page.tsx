import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@clerk/nextjs/server';
import { ClassroomDashboard } from '@/components/dashboard/ClassroomDashboard';
import { getSupabaseAdminClient } from '@/lib/supabaseAdmin';
import { loadAllRows } from '@/lib/supabaseRows';

export const metadata: Metadata = {
  title: 'Classroom Dashboard | Daycare Optimizer',
  description:
    'View classroom capacity, manage monthly assignments, and edit schedules inline.',
};

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  const { userId } = await auth();
  if (!userId) {
    redirect('/sign-in');
  }

  const { month: requestedMonth } = await searchParams;
  const today = new Date();
  const year = today.getUTCFullYear();
  const currentMonth = `${today.toISOString().slice(0, 7)}-01`;
  const lastMonth = `${today.getUTCMonth() >= 8 ? year + 1 : year}-08-01`;
  const month =
    typeof requestedMonth === 'string' &&
    /^\d{4}-(0[1-9]|1[0-2])-01$/.test(requestedMonth) &&
    requestedMonth >= currentMonth &&
    requestedMonth <= lastMonth
      ? requestedMonth
      : currentMonth;

  const supabase = getSupabaseAdminClient();

  const [classroomsRes, childrenRes, assignmentsRes] = await Promise.all([
    loadAllRows(
      supabase
        .from('classrooms')
        .select('id, name, age_range, capacity')
        .eq('user_id', userId)
        .order('created_at')
        .order('id')
    ),
    loadAllRows(
      supabase
        .from('children')
        .select('id, first_name, last_name, dob, notes')
        .eq('user_id', userId)
        .order('created_at')
        .order('id')
    ),
    loadAllRows(
      supabase
        .from('classroom_assignments')
        .select('child_id, classroom_id, schedule')
        .eq('user_id', userId)
        .eq('month', month)
        .order('child_id')
    ),
  ]);

  if (classroomsRes.error || childrenRes.error || assignmentsRes.error) {
    console.error('Failed to load dashboard data', {
      classroomsError: classroomsRes.error,
      childrenError: childrenRes.error,
      assignmentsError: assignmentsRes.error,
    });
    redirect('/upload');
  }

  const data = {
    classrooms: classroomsRes.data.map((c) => ({
      id: c.id,
      name: c.name,
      ageRange: c.age_range ?? null,
      capacity: typeof c.capacity === 'number' ? c.capacity : null,
    })),
    children: childrenRes.data.map((c) => ({
      id: c.id,
      firstName: c.first_name,
      lastName: c.last_name,
      dob: c.dob,
      notes: c.notes,
    })),
    assignments: assignmentsRes.data.map((a) => ({
      childId: a.child_id,
      classroomId: a.classroom_id,
      schedule: a.schedule,
    })),
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-slate-100 py-28">
      <ClassroomDashboard
        key={month}
        data={data}
        month={month}
        currentMonth={currentMonth}
        lastMonth={lastMonth}
      />
    </div>
  );
}
