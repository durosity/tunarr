// The store has to load before its action modules, which import it back
// through a cycle, the way the app's entry point loads it.
import useStore from '../../store/index.ts';
import { renderWithProviders, screen, waitFor } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import { ChangeMirrorSourceDialog } from './ChangeMirrorSourceDialog.tsx';

void useStore;

const choices = [
  { id: 'mix', name: 'Christmas Music Mix', number: 25 },
  { id: 'old', name: 'to delete', number: 29 },
  { id: 'movies', name: 'Movies', number: 50 },
];

const render = (over: Partial<React.ComponentProps<typeof ChangeMirrorSourceDialog>> = {}) =>
  renderWithProviders(
    <ChangeMirrorSourceDialog
      open
      onClose={vi.fn()}
      currentSourceId="old"
      choices={choices}
      onSubmit={vi.fn().mockResolvedValue(undefined)}
      {...over}
    />,
  );

describe('ChangeMirrorSourceDialog', () => {
  test('starts on the channel it follows now, so there is nothing to change yet', () => {
    render();

    expect(screen.getByRole('combobox', { name: 'Channel to follow' })).toHaveTextContent('29. to delete');
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
  });

  test('choosing a different channel changes the source to it and closes', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    const { user } = render({ onSubmit, onClose });

    await user.click(screen.getByRole('combobox', { name: 'Channel to follow' }));
    await user.click(await screen.findByRole('option', { name: '25. Christmas Music Mix' }));
    expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Change' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledExactlyOnceWith('mix'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test('lists the channels it was given', async () => {
    const { user } = render();

    await user.click(screen.getByRole('combobox', { name: 'Channel to follow' }));

    for (const name of ['25. Christmas Music Mix', '29. to delete', '50. Movies']) {
      expect(await screen.findByRole('option', { name })).toBeInTheDocument();
    }
  });

  test('stays open when the change is refused, so it can be tried again', async () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn().mockRejectedValue(new Error('refused'));
    const { user } = render({ onClose, onSubmit });

    await user.click(screen.getByRole('combobox', { name: 'Channel to follow' }));
    await user.click(await screen.findByRole('option', { name: '50. Movies' }));
    await user.click(screen.getByRole('button', { name: 'Change' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Change' })).toBeEnabled();
  });

  test('cannot be submitted with nothing chosen', () => {
    render({ currentSourceId: undefined });

    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
  });
});
