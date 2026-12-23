import useStore from '../../store/index.ts';
import { renderWithProviders, screen } from '@/test/utils';
import { describe, expect, test, vi } from 'vitest';
import { MonthDayRangePicker } from './MonthDayRangePicker.tsx';

void useStore;

describe('MonthDayRangePicker', () => {
  test('the Christmas button sets 1 December to 25 December', async () => {
    const onChange = vi.fn();
    const { user } = renderWithProviders(
      <MonthDayRangePicker
        value={{ startMonth: 4, startDay: 1, endMonth: 4, endDay: 20 }}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Use Christmas dates/ }));

    expect(onChange).toHaveBeenCalledWith({
      startMonth: 12,
      startDay: 1,
      endMonth: 12,
      endDay: 25,
    });
  });

  test('moving to a shorter month pulls the day back so no impossible date can be made', async () => {
    const onChange = vi.fn();
    const { user } = renderWithProviders(
      <MonthDayRangePicker
        value={{ startMonth: 1, startDay: 31, endMonth: 1, endDay: 31 }}
        onChange={onChange}
      />,
    );

    // The first Month select (From): choose February.
    const [fromMonth] = screen.getAllByRole('combobox', { name: /Month/ });
    await user.click(fromMonth!);
    await user.click(await screen.findByRole('option', { name: 'February' }));

    // 31 February doesn't exist: it becomes 29, the most February can have.
    expect(onChange).toHaveBeenCalledWith({
      startMonth: 2,
      startDay: 29,
      endMonth: 1,
      endDay: 31,
    });
  });
});
