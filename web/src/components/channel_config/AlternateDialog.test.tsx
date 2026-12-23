// The store has to load before its action modules, which import it back
// through a cycle, the way the app's entry point loads it.
import useStore from '../../store/index.ts';
import { renderWithProviders, screen, waitFor } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import { AlternateDialog } from './AlternateDialog.tsx';

void useStore;

const christmasWindow = {
  enabled: true,
  startMonth: 12,
  startDay: 1,
  endMonth: 12,
  endDay: 25,
};

const baseProps = {
  open: true,
  mode: 'add' as const,
  mirrorChoices: [
    { id: 'src-1', name: 'Christmas Music Videos', number: 10 },
    { id: 'src-2', name: 'Movies', number: 17 },
  ],
  copyChoices: [
    { id: 'src-1', name: 'Christmas Music Videos', number: 29 },
    { id: 'mir-1', name: 'Christmas Music Videos 2', number: 26 },
  ],
  canCopy: true,
  onClose: vi.fn(),
};

describe('AlternateDialog (adding)', () => {
  test('cannot be added without a name', async () => {
    renderWithProviders(<AlternateDialog {...baseProps} onSubmit={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  });

  test('starts with the Christmas dates, and a copy of the channel when that is possible', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} onSubmit={onSubmit} />,
    );

    await user.type(screen.getByLabelText(/Name while it's showing/), 'Christmas Comedy');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Christmas Comedy',
      window: christmasWindow,
      start: { type: 'copy' },
    });
  });

  test('the name is trimmed', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} onSubmit={onSubmit} />,
    );

    await user.type(screen.getByLabelText(/Name while it's showing/), '   Easter   ');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0].name).toBe('Easter');
  });

  test('copying is not offered while the channel is showing an alternate, and blank is chosen instead', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} canCopy={false} onSubmit={onSubmit} />,
    );

    expect(screen.getByRole('radio', { name: /A copy of this channel's programming/ })).toBeDisabled();

    await user.type(screen.getByLabelText(/Name while it's showing/), 'Promo');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0].start).toEqual({ type: 'blank' });
  });

  test('a mirror needs a channel chosen before it can be added', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} onSubmit={onSubmit} />,
    );

    await user.type(screen.getByLabelText(/Name while it's showing/), 'Christmas Movies');
    await user.click(screen.getByRole('radio', { name: /shuffled mirror/ }));

    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

    await user.click(screen.getByLabelText('Channel to mirror'));
    await user.click(await screen.findByRole('option', { name: /Christmas Music Videos/ }));
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0].start).toEqual({ type: 'mirror', channelId: 'src-1' });
  });

  test('a copy of another channel needs a channel chosen, and says it is independent', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} onSubmit={onSubmit} />,
    );

    await user.type(screen.getByLabelText(/Name while it's showing/), 'Christmas Music Mix');
    await user.click(screen.getByRole('radio', { name: /copy of another channel's programming, independent/ }));

    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

    await user.click(screen.getByLabelText('Channel to copy'));
    // Mirrors can be copied too (the list, unlike the mirror choice, includes them).
    expect(await screen.findByRole('option', { name: /Christmas Music Videos 2/ })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /29\. Christmas Music Videos/ }));
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0].start).toEqual({ type: 'copyOf', channelId: 'src-1' });
  });

  test('a refusal from the server is shown and the dialog stays open', async () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn().mockRejectedValue(new Error('refused'));
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} onClose={onClose} onSubmit={onSubmit} />,
    );

    await user.type(screen.getByLabelText(/Name while it's showing/), 'Christmas');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('closes after a successful add', async () => {
    const onClose = vi.fn();
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} onClose={onClose} onSubmit={vi.fn().mockResolvedValue(undefined)} />,
    );

    await user.type(screen.getByLabelText(/Name while it's showing/), 'Christmas');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('AlternateDialog (editing)', () => {
  const initial = {
    name: 'Easter Comedy',
    window: { enabled: false, startMonth: 4, startDay: 1, endMonth: 4, endDay: 20 },
  };

  test('shows the current name and offers no choice of starting point', () => {
    renderWithProviders(
      <AlternateDialog {...baseProps} mode="edit" initial={initial} onSubmit={vi.fn()} />,
    );

    expect(screen.getByLabelText(/Name while it's showing/)).toHaveValue('Easter Comedy');
    expect(screen.queryByText('Start from')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('keeps it switched off if it was switched off: changing a name must not turn it on', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { user } = renderWithProviders(
      <AlternateDialog {...baseProps} mode="edit" initial={initial} onSubmit={onSubmit} />,
    );

    await user.type(screen.getByLabelText(/Name while it's showing/), ' 2027');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]![0].window).toEqual(initial.window);
    expect(onSubmit.mock.calls[0]![0].name).toBe('Easter Comedy 2027');
  });
});
