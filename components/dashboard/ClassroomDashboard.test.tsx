import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClassroomDashboard } from './ClassroomDashboard';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));

const month = '2026-09-01';
const data = {
  classrooms: [{ id: 'room', name: 'Owls', capacity: 10, ageRange: null }],
  children: ['Ada', 'Jo', 'Kim'].map((firstName) => ({
    id: firstName.toLowerCase(), firstName, lastName: 'Lee', dob: '2024-01-01',
  })),
  assignments: ['ada', 'jo', 'kim'].map((childId) => ({
    childId, classroomId: 'room', schedule: 'M Th',
  })),
};
const dashboard = (selectedMonth = month) => (
  <ClassroomDashboard data={data} month={selectedMonth} currentMonth={month} lastMonth="2027-08-01" />
);
const day = (name: string, key: string) => within(screen.getByRole('row', { name: new RegExp(name) }))
  .getByRole('checkbox', { name: key });

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 8, 10));
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('submits only net assignment changes and locks editing until the save completes', async () => {
  const user = userEvent.setup();
  const response = Promise.withResolvers<Response>();
  const post = vi.fn<typeof fetch>(() => response.promise);
  vi.stubGlobal('fetch', post);
  render(dashboard());

  await user.click(day('Jo', 'M'));
  await user.click(day('Jo', 'M')); // Return to the original days in a different order.
  await user.click(day('Ada', 'T'));
  const save = screen.getByRole('button', { name: 'Save Changes' });
  await user.click(save);

  expect(post).toHaveBeenCalledWith('/dashboard/api', expect.objectContaining({ method: 'POST' }));
  expect(JSON.parse(post.mock.calls[0][1]?.body as string)).toEqual({
    month,
    assignments: [{ childId: 'ada', classroomId: 'room', days: ['M', 'Th', 'T'] }],
    newChildren: [],
  });
  expect(save).toBeDisabled();
  expect(day('Ada', 'T')).toBeDisabled();
  expect(screen.getByLabelText('Month')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Add Child' })).toBeDisabled();
  await user.click(save);
  expect(post).toHaveBeenCalledTimes(1);
  await act(async () => response.resolve(Response.json({ success: true, childIdMap: {} })));
  expect(refresh).toHaveBeenCalledOnce();
  expect(day('Ada', 'T')).toBeEnabled();
});

it('submits a manual placement only under newChildren and refreshes the same month', async () => {
  const user = userEvent.setup();
  const post = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true, childIdMap: {} }));
  vi.stubGlobal('fetch', post);
  render(dashboard('2027-02-01'));

  await user.click(screen.getByRole('button', { name: 'Add Child' }));
  await user.type(screen.getByLabelText(/First Name/), 'Bea');
  await user.type(screen.getByLabelText(/Last Name/), 'Cole');
  await user.type(screen.getByLabelText(/Age \(months\)/), '24');
  const add = screen.getByRole('button', { name: 'Add to Classroom' });
  await user.click(within(add.parentElement!).getByRole('checkbox', { name: 'W' }));
  await user.click(add);
  await user.click(screen.getByRole('button', { name: 'Save Changes' }));

  expect(JSON.parse(post.mock.calls[0][1]?.body as string)).toEqual({
    month: '2027-02-01', assignments: [],
    newChildren: [{ tempId: expect.stringMatching(/^temp-/), firstName: 'Bea', lastName: 'Cole',
      dob: expect.stringMatching(/^2024-09-(09|10|11)T/), classroomId: 'room', days: ['W'] }],
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Month')).toHaveValue('2027-02-01');
});

it('keeps the active month until navigation succeeds and asks before discarding edits', async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(dashboard());
  await user.click(day('Ada', 'T'));
  const selector = screen.getByLabelText('Month');

  await user.selectOptions(selector, '2027-08-01');
  expect(confirm).toHaveBeenCalledOnce();
  expect(push).not.toHaveBeenCalled();
  expect(day('Ada', 'T')).toBeChecked();
  await user.selectOptions(selector, '2027-08-01');
  expect(push).toHaveBeenCalledWith('/dashboard?month=2027-08-01');
  expect(selector).toHaveValue(month);
});
