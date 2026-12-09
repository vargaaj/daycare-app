import type { Metadata } from 'next';
import { auth } from '@clerk/nextjs/server';
import { ClassroomConfigurationForm } from '@/components/configuration/ClassroomConfigurationForm';
import { getSupabaseAdminClient } from '@/lib/supabaseAdmin';

export const metadata: Metadata = {
  title: 'Configure Classrooms | Daycare Optimizer',
  description:
    'Set up your daycare classrooms before uploading your roster to get personalized optimization insights.',
};

export default async function ConfigurePage() {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) return redirectToSignIn();

  const { data, error } = await getSupabaseAdminClient()
    .from('classrooms')
    .select('id, name, age_range, capacity, sort_order')
    .eq('user_id', userId)
    .order('sort_order', { ascending: true });

  if (error) console.error('Failed to load classrooms', error);

  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50 via-white to-slate-100 py-28">
      <section className="px-4">
        {error ? (
          <p role="alert" className="mx-auto max-w-4xl text-center text-rose-700">
            We could not load your classrooms. Refresh the page to try again.
          </p>
        ) : (
          <ClassroomConfigurationForm initialClassrooms={data ?? []} />
        )}
      </section>
    </div>
  );
}

