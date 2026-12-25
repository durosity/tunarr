const pad = (n: number) => String(n).padStart(2, '0');

/** The first few blocks of a day of `hours`-long blocks, as "00:00-02:00". */
export function previewBlockTimes(hours: number, count = 4): string[] {
  const times: string[] = [];
  for (let start = 0; start < 24 && times.length < count; start += hours) {
    const end = Math.min(start + hours, 24);
    times.push(`${pad(start)}:00-${pad(end % 24)}:00`);
  }
  return times;
}
