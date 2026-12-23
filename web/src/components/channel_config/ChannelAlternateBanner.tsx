import { useChannelAlternates } from '@/hooks/useChannelAlternates.ts';
import { useChannel } from '@/hooks/useChannels.ts';
import { Trans } from '@lingui/react/macro';
import { Alert } from '@mui/material';
import { RouterButtonLink } from '../base/RouterButtonLink.tsx';
import type { Channel } from '@tunarr/types';

/**
 * Says what is going on when a page is about alternate programming.
 *
 *  - On an alternate (a hidden channel that belongs to another): what it is
 *    and where it fits, with a way back to that channel.
 *  - On a channel that is showing one of its alternates: that its own
 *    programming isn't what's on air, and how to change what is.
 *
 * Nothing on any other channel.
 */
export function ChannelAlternateBanner({ channel }: { channel: Channel }) {
  const parentId = channel.alternateOfChannelId ?? '';
  const isAlternate = parentId.length > 0;
  const { data: parent } = useChannel(parentId, isAlternate);
  const { data: alternates } = useChannelAlternates(channel.id, !isAlternate);

  if (isAlternate) {
    return (
      <Alert
        severity="info"
        sx={{ mb: 2 }}
        action={
          <RouterButtonLink
            to="/channels/$channelId/edit"
            params={{ channelId: parentId }}
            search={{ tab: 'alternates' }}
            size="small"
            color="inherit"
          >
            {parent ? (
              <Trans>Back to channel {parent.number}</Trans>
            ) : (
              <Trans>Back to the channel</Trans>
            )}
          </RouterButtonLink>
        }
      >
        {/* The channel is named by number, not name: while this is showing,
            the channel has this alternate's name, so its name would only
            confuse. */}
        {parent ? (
          <Trans>
            This is alternate programming for channel {parent.number}. It isn't
            a channel of its own: on its dates that channel shows this name and
            these programmes, then goes back to its own afterwards.
          </Trans>
        ) : (
          <Trans>
            This is alternate programming for another channel. It isn't a
            channel of its own: on its dates it takes over that channel, and
            gives it back afterwards.
          </Trans>
        )}
      </Alert>
    );
  }

  const showing = alternates?.showing;
  if (!showing) {
    return null;
  }

  return (
    <Alert
      severity="info"
      sx={{ mb: 2 }}
      action={
        <RouterButtonLink
          to="/channels/$channelId/programming"
          params={{ channelId: showing.alternateId }}
          size="small"
          color="inherit"
        >
          <Trans>Edit it</Trans>
        </RouterButtonLink>
      }
    >
      <Trans>
        This channel is showing its alternate "{showing.name}" until the dates
        end, so its programming can't be changed here: edit the alternate
        instead, or wait until it ends. The channel's own name and other
        settings are unchanged and can be edited as usual; the alternate's name
        is what shows in the guide, Plex and the playlist.
      </Trans>
    </Alert>
  );
}
