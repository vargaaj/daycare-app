import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClassroomConfigurationForm } from '@/components/configuration/ClassroomConfigurationForm';

const routerMocks = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: routerMocks.refresh }),
}));

const classroom = (id: string, name: string) => ({
  id,
  name,
  age_range: '12-24',
  capacity: 10,
});

describe('ClassroomConfigurationForm', () => {
  beforeEach(() => {
    routerMocks.refresh.mockReset();
  });

  it('removes the rows whose deletes succeeded when responses arrive out of order', async () => {
    const pending: Array<(response: Response) => void> = [];
    vi.stubGlobal('fetch', vi.fn(() => {
      const { promise, resolve } = Promise.withResolvers<Response>();
      pending.push(resolve);
      return promise;
    }));
    const { unmount } = render(
      <ClassroomConfigurationForm
        initialClassrooms={[
          classroom('a', 'Room A'),
          classroom('b', 'Room B'),
          classroom('c', 'Room C'),
        ]}
      />
    );

    const removeButtons = screen.getAllByRole('button', { name: 'Remove' });
    fireEvent.click(removeButtons[0]);
    fireEvent.click(removeButtons[1]);

    await act(async () => {
      pending[1](new Response(null, { status: 200 }));
    });
    expect(screen.queryByDisplayValue('Room B')).not.toBeInTheDocument();
    await act(async () => {
      pending[0](new Response(null, { status: 200 }));
    });

    expect(screen.queryByDisplayValue('Room A')).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('Room C')).toBeInTheDocument();
    unmount();
  });

  it('does not render numbered classroom headers', () => {
    render(
      <ClassroomConfigurationForm
        initialClassrooms={[classroom('a', 'Room A'), classroom('b', 'Room B')]}
      />
    );

    expect(screen.queryByRole('heading', { name: 'Classroom 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Classroom 2' })).not.toBeInTheDocument();
  });

  it('persists dragged classroom order immediately', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ClassroomConfigurationForm
        initialClassrooms={[
          classroom('a', 'Room A'),
          classroom('b', 'Room B'),
          classroom('c', 'Room C'),
        ]}
      />
    );
    const roomA = screen.getByRole('group', { name: 'Classroom Room A' });
    const roomC = screen.getByRole('group', { name: 'Classroom Room C' });

    await act(async () => {
      fireEvent.dragStart(roomA);
      fireEvent.dragOver(roomC);
      fireEvent.drop(roomC);
    });

    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Classroom Name' })
        .map((input) => input.value)
    ).toEqual(['Room B', 'Room C', 'Room A']);
    expect(fetchMock).toHaveBeenCalledWith('/configure/api/classrooms', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ classroomIds: ['b', 'c', 'a'] }),
    });
  });

  it('disables classroom fields during reorder and preserves edits after failure', async () => {
    let resolvePatch!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolvePatch = resolve;
          })
      )
    );
    render(
      <ClassroomConfigurationForm
        initialClassrooms={[classroom('a', 'Room A'), classroom('b', 'Room B')]}
      />
    );

    fireEvent.change(screen.getAllByRole('textbox', { name: 'Classroom Name' })[0], {
      target: { value: 'Edited Room A' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Move Edited Room A down' }));

    const fields = screen.getAllByRole('textbox');
    expect(fields).toHaveLength(4);
    expect(fields.every((field) => (field as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getAllByRole('spinbutton').every((field) => (field as HTMLInputElement).disabled)).toBe(true);

    await act(async () => {
      resolvePatch(Response.json({ error: 'Could not save order' }, { status: 500 }));
    });

    expect(screen.getAllByRole('textbox', { name: 'Classroom Name' })[0]).toHaveValue('Edited Room A');
    expect(screen.getAllByRole('textbox').every((field) => !field.hasAttribute('disabled'))).toBe(true);
    expect(screen.getAllByRole('spinbutton').every((field) => !field.hasAttribute('disabled'))).toBe(true);
  });

  afterEach(() => vi.unstubAllGlobals());
});
