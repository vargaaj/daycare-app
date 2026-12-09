import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClassroomDashboard } from './ClassroomDashboard';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));

const month = '2026-09-01';
const data = {
  classrooms: [{ id: 'room', name: 'Owls', capacity: 10, ageRange: null }],
  children: ['Ada', 'Jo', 'Kim'].map((firstName) => ({
    id: firstName.toLowerCase(), firstName, lastName: 'Lee', dob: '2024-01-01', notes: null,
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
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) {
      this.setAttribute('open', '');
      this.focus();
      this.addEventListener('keydown', (event) => {
        if ((event as KeyboardEvent).key === 'Escape') this.close();
      });
    } },
    close: { configurable: true, value(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    } },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  vi.unstubAllGlobals();
});
it('sorts the roster by exact age date and toggles accessible name and age sorting', async () => {
  const user = userEvent.setup();
  const sortedData = {
    ...data,
    children: [
      { id: 'young', firstName: 'Zoe', lastName: 'Zulu', dob: '2024-01-30', notes: null },
      { id: 'middle', firstName: 'Ava', lastName: 'Mike', dob: '2024-01-15', notes: null },
      { id: 'old', firstName: 'Mia', lastName: 'Alpha', dob: '2024-01-02', notes: null },
    ],
    assignments: ['young', 'middle', 'old'].map((childId) => ({
      childId, classroomId: 'room', schedule: 'M Th',
    })),
  };
  render(<ClassroomDashboard
    data={sortedData}
    month={month}
    currentMonth={month}
    lastMonth="2027-08-01"
  />);
  const table = screen.getByRole('table');
  const names = () => within(table).getAllByRole('row').slice(1)
    .map((row) => row.querySelector('td')?.textContent);
  const firstNameHeader = screen.getByRole('columnheader', { name: /First Name/ });
  const lastNameHeader = screen.getByRole('columnheader', { name: /Last Name/ });
  const ageHeader = screen.getByRole('columnheader', { name: /Age/ });

  expect(names()).toEqual(['Mia', 'Ava', 'Zoe']);
  expect(within(table).getAllByRole('row').slice(1)
    .map((row) => within(row).getAllByRole('cell')[2].textContent)).toEqual(['31', '31', '31']);
  expect(ageHeader).toHaveAttribute('aria-sort', 'descending');
  expect(firstNameHeader).not.toHaveAttribute('aria-sort');
  expect(lastNameHeader).not.toHaveAttribute('aria-sort');
  expect(within(ageHeader).getByRole('button', { name: 'Age (months)' })).toBeInTheDocument();
  expect(within(ageHeader).getByText('↓')).toHaveAttribute('aria-hidden', 'true');

  await user.click(within(firstNameHeader).getByRole('button'));
  expect(names()).toEqual(['Ava', 'Mia', 'Zoe']);
  expect(firstNameHeader).toHaveAttribute('aria-sort', 'ascending');
  expect(ageHeader).not.toHaveAttribute('aria-sort');
  expect(within(firstNameHeader).getByRole('button')).toHaveTextContent('↑');

  await user.click(within(firstNameHeader).getByRole('button'));
  expect(names()).toEqual(['Zoe', 'Mia', 'Ava']);
  expect(firstNameHeader).toHaveAttribute('aria-sort', 'descending');
  expect(within(firstNameHeader).getByRole('button')).toHaveTextContent('↓');

  await user.click(within(lastNameHeader).getByRole('button'));
  expect(names()).toEqual(['Mia', 'Ava', 'Zoe']);
  expect(lastNameHeader).toHaveAttribute('aria-sort', 'ascending');
  expect(firstNameHeader).not.toHaveAttribute('aria-sort');
  expect(ageHeader).not.toHaveAttribute('aria-sort');
  await user.click(within(lastNameHeader).getByRole('button'));
  expect(names()).toEqual(['Zoe', 'Ava', 'Mia']);
  expect(lastNameHeader).toHaveAttribute('aria-sort', 'descending');
  expect(within(lastNameHeader).getByRole('button')).toHaveTextContent('↓');

  await user.click(within(ageHeader).getByRole('button'));
  expect(names()).toEqual(['Mia', 'Ava', 'Zoe']);
  expect(ageHeader).toHaveAttribute('aria-sort', 'descending');
  expect(lastNameHeader).not.toHaveAttribute('aria-sort');
  expect(within(ageHeader).getByText('↓')).toHaveAttribute('aria-hidden', 'true');

  await user.click(within(ageHeader).getByRole('button'));
  expect(names()).toEqual(['Zoe', 'Ava', 'Mia']);
  expect(ageHeader).toHaveAttribute('aria-sort', 'ascending');
  expect(within(ageHeader).getByText('↑')).toHaveAttribute('aria-hidden', 'true');
});

it('saves edited notes and discards canceled changes', async () => {
  const user = userEvent.setup();
  const notes = 'First line.\nSecond line.';
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true }));
  vi.stubGlobal('fetch', fetchMock);
  render(<ClassroomDashboard
    data={{
      ...data,
      children: data.children.map((child) => ({
        ...child, notes: child.id === 'ada' ? notes : child.id === 'jo' ? '  \n ' : null,
      })),
    }}
    month={month}
    currentMonth={month}
    lastMonth="2027-08-01"
  />);

  const kimRow = screen.getByRole('row', { name: /Kim Lee/ });
  await user.click(within(kimRow).getByRole('button', { name: 'View Note(s)' }));
  let dialog = screen.getByRole('dialog', { name: 'Notes for Kim Lee' });
  let editor = within(dialog).getByRole('textbox', { name: 'Notes' });
  expect(editor).toHaveValue('');
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

  const adaRow = screen.getByRole('row', { name: /Ada Lee/ });
  expect(within(adaRow).getByRole('button', { name: 'View Note(s)' })).toBeInTheDocument();
  await user.click(within(adaRow).getByRole('button', { name: 'View Note(s)' }));
  dialog = screen.getByRole('dialog', { name: 'Notes for Ada Lee' });
  editor = within(dialog).getByRole('textbox', { name: 'Notes' });
  await user.clear(editor);
  await user.type(editor, 'Discard this');
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();

  await user.click(within(adaRow).getByRole('button', { name: 'View Note(s)' }));
  dialog = screen.getByRole('dialog', { name: 'Notes for Ada Lee' });
  editor = within(dialog).getByRole('textbox', { name: 'Notes' });
  expect(editor).toHaveValue(notes);
  fireEvent.change(editor, { target: { value: 'Updated note\nSecond line' } });
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));

  expect(fetchMock).toHaveBeenCalledWith('/dashboard/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update-note', childId: 'ada', notes: 'Updated note\nSecond line' }),
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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

it('keeps notes disabled for a child until its draft is saved', async () => {
  const user = userEvent.setup();
  render(dashboard());

  await user.click(screen.getByRole('button', { name: 'Add Child' }));
  await user.type(screen.getByLabelText(/First Name/), 'Bea');
  await user.type(screen.getByLabelText(/Last Name/), 'Cole');
  await user.type(screen.getByLabelText(/Age \(months\)/), '24');
  const add = screen.getByRole('button', { name: 'Add to Classroom' });
  await user.click(within(add.parentElement!).getByRole('checkbox', { name: 'W' }));
  await user.click(add);

  const row = screen.getByRole('row', { name: /Bea Cole/ });
  const noteButton = within(row).getByRole('button', { name: 'View Note(s)' });
  expect(noteButton).toBeDisabled();
  expect(within(row).getByText('Save the child before adding notes')).toBeInTheDocument();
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
