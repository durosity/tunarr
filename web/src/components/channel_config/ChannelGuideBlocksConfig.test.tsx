// The store has to load before its action modules, which import it back
// through a cycle, the way the app's entry point loads it.
import useStore from '../../store/index.ts';
import { renderWithProviders, screen, waitFor } from '@/test/utils';
import type { SaveableChannel } from '@tunarr/types';
import { DefaultGuideBlocks } from '@tunarr/types/schemas';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, test, vi } from 'vitest';
import { ChannelGuideBlocksConfig } from './ChannelGuideBlocksConfig.tsx';
import { previewBlockTimes } from './guideBlockTimes.ts';

void useStore;

type Blocks = NonNullable<SaveableChannel['guideBlocks']>;

const Form = ({
  blocks,
  onValid,
}: {
  blocks: Blocks;
  onValid: (values: SaveableChannel) => void;
}) => {
  const methods = useForm<SaveableChannel>({
    defaultValues: { guideBlocks: blocks },
  });
  return (
    <FormProvider {...methods}>
      <ChannelGuideBlocksConfig />
      <button type="button" onClick={methods.handleSubmit(onValid)}>
        Save
      </button>
    </FormProvider>
  );
};

function render(blocks: Blocks = DefaultGuideBlocks) {
  const onValid = vi.fn();
  return {
    onValid,
    ...renderWithProviders(<Form blocks={blocks} onValid={onValid} />),
  };
}

const savedBlocks = async (onValid: ReturnType<typeof vi.fn>) => {
  await waitFor(() => expect(onValid).toHaveBeenCalled());
  return (onValid.mock.calls.at(-1)![0] as SaveableChannel).guideBlocks;
};

describe('ChannelGuideBlocksConfig', () => {
  test('is off by default, with nothing else to fill in', () => {
    render();

    expect(
      screen.getByRole('checkbox', {
        name: /Show long blocks in the TV guide/,
      }),
    ).not.toBeChecked();
    expect(screen.queryByLabelText('Block length')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
  });

  test('turning it on shows the length and the first title and description', async () => {
    const { user } = render();

    await user.click(
      screen.getByRole('checkbox', { name: /Show long blocks in the TV guide/ }),
    );

    expect(screen.getByRole('combobox', { name: 'Block length' })).toHaveTextContent('2 hours');
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toBeInTheDocument();
  });

  test('what is typed, and the length chosen, is what gets saved', async () => {
    const { user, onValid } = render();
    await user.click(
      screen.getByRole('checkbox', { name: /Show long blocks in the TV guide/ }),
    );

    await user.type(screen.getByLabelText('Title'), '90s Music');
    await user.type(screen.getByLabelText('Description'), 'The best of 90s music');
    await user.click(screen.getByRole('combobox', { name: 'Block length' }));
    await user.click(await screen.findByRole('option', { name: '3 hours' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await savedBlocks(onValid)).toEqual({
      enabled: true,
      hours: 3,
      stagger: true,
      entries: [{ title: '90s Music', description: 'The best of 90s music' }],
    });
  });

  test('blocks are staggered by default, and that can be switched off', async () => {
    const { user, onValid } = render({ ...DefaultGuideBlocks, enabled: true });

    const stagger = screen.getByRole('checkbox', { name: 'Stagger the blocks' });
    expect(stagger).toBeChecked();
    expect(screen.getByText(/They start at times of their own/)).toBeInTheDocument();

    await user.click(stagger);
    expect(screen.getByText(/starting from midnight/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect((await savedBlocks(onValid))?.stagger).toBe(false);
  });

  test('blocks saved before the option existed show as staggered', () => {
    render({ enabled: true, hours: 2, entries: [{ title: '', description: 'x' }] });

    expect(screen.getByRole('checkbox', { name: 'Stagger the blocks' })).toBeChecked();
  });

  test('more texts can be added and removed, but there is always one', async () => {
    const { user, onValid } = render({ ...DefaultGuideBlocks, enabled: true });

    expect(screen.getByRole('button', { name: 'Remove this text' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Add another' }));
    expect(screen.getAllByLabelText('Title')).toHaveLength(2);
    await user.type(screen.getAllByLabelText('Title')[1]!, 'Evening');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await savedBlocks(onValid))?.entries).toEqual([
      { title: '', description: '' },
      { title: 'Evening', description: '' },
    ]);

    await user.click(screen.getAllByRole('button', { name: 'Remove this text' })[0]!);
    expect(screen.getAllByLabelText('Title')).toHaveLength(1);
    expect(screen.getByLabelText('Title')).toHaveValue('Evening');
    expect(screen.getByRole('button', { name: 'Remove this text' })).toBeDisabled();
  });

  test('shows existing blocks as they were saved', () => {
    render({
      enabled: true,
      hours: 6,
      entries: [
        { title: 'Morning', description: 'Wake up to hits' },
        { title: 'Night', description: '' },
      ],
    });

    expect(screen.getByRole('combobox', { name: 'Block length' })).toHaveTextContent('6 hours');
    expect(screen.getAllByLabelText('Title').map((e) => (e as HTMLInputElement).value)).toEqual(['Morning', 'Night']);
    expect(screen.getAllByLabelText('Description')[0]).toHaveValue('Wake up to hits');
  });
});

describe('previewBlockTimes', () => {
  test('lists the first blocks of the day from midnight', () => {
    expect(previewBlockTimes(2)).toEqual(['00:00-02:00', '02:00-04:00', '04:00-06:00', '06:00-08:00']);
    expect(previewBlockTimes(6)).toEqual(['00:00-06:00', '06:00-12:00', '12:00-18:00', '18:00-00:00']);
  });

  test('a block that does not divide the day ends at midnight', () => {
    expect(previewBlockTimes(5, 5)).toEqual(['00:00-05:00', '05:00-10:00', '10:00-15:00', '15:00-20:00', '20:00-00:00']);
  });

  test('a whole day is one block', () => {
    expect(previewBlockTimes(24)).toEqual(['00:00-00:00']);
  });
});
