/**
 * The name a MIRROR is shown under while the channel it follows is shown under
 * a different name: its own name with the followed channel's own name swapped
 * for the one it is shown under.
 *
 * "Music Mix 2" following "Music Mix", while that is showing as "Christmas Music
 * Mix", is shown as "Christmas Music Mix 2". The mirror only has to be named
 * after the channel it follows. A mirror whose name doesn't contain the followed
 * channel's own name is shown under its own name throughout.
 *
 * Returns null when the mirror is shown under its own name: nothing to swap, or
 * nothing to swap in.
 */
export function mirrorShownName(
  mirrorName: string,
  sourceName: string,
  sourceShownName: string,
): string | null {
  const own = sourceName.trim();
  const shown = sourceShownName.trim();
  if (own === '' || shown === '' || shown === own) {
    return null;
  }
  const at = mirrorName.toLowerCase().indexOf(own.toLowerCase());
  if (at < 0) {
    return null;
  }
  return mirrorName.slice(0, at) + shown + mirrorName.slice(at + own.length);
}
