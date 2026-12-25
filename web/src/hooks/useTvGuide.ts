import type { UseQueryResult } from '@tanstack/react-query';
import {
  queryOptions,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query';
import type { ChannelLineup } from '@tunarr/types';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useEffect } from 'react';
import type { StrictOmit } from 'ts-essentials';
import {
  getApiChannelsAllLineupsOptions,
  getApiChannelsByIdLineupOptions,
  getApiChannelsByIdNowPlayingOptions,
} from '../generated/@tanstack/react-query.gen.ts';

// A channel can show its guide as a few long blocks of text instead of what is
// really playing (see GuideBlocksSchema). That is for the Guide page, which is
// shown to a person; the channel cards' "now playing" must see the real thing,
// so they leave `blocks` off.
function lineupQueryOpts(channelId: string, range: { from: Dayjs; to: Dayjs }) {
  return queryOptions({
    ...getApiChannelsByIdLineupOptions({
      path: { id: channelId },
      query: {
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        blocks: true,
      },
    }),
    select: (lineup) => [lineup],
    staleTime: dayjs.duration(5, 'minutes').asMilliseconds(),
  });
}

const allLineupsQueryOpts = (
  params: { from: Dayjs; to: Dayjs },
  blocks = false,
) => ({
  ...getApiChannelsAllLineupsOptions({
    query: {
      from: params.from.toISOString(),
      to: params.to.toISOString(),
      ...(blocks ? { blocks: true } : {}),
    },
  }),
  staleTime: dayjs.duration(5, 'minutes').asMilliseconds(),
});

type UseTvGuideOpts = {
  channelId: string;
  from: Dayjs;
  to: Dayjs;
};

export const useTvGuide = (params: UseTvGuideOpts) => {
  return useQuery(
    lineupQueryOpts(params.channelId, {
      from: params.from,
      to: params.to,
    }),
  );
};

export const useChannelNowPlaying = (channelId: string) => {
  return useSuspenseQuery({
    ...getApiChannelsByIdNowPlayingOptions({ path: { id: channelId } }),
  });
};

export const useTvGuides = (
  channelId: string,
  params: { from: Dayjs; to: Dayjs },
): UseQueryResult<ChannelLineup[]> => {
  const singleChannelResult = useQuery({
    ...lineupQueryOpts(channelId, params),
    enabled: channelId !== 'all',
  });

  const allChannelsResult = useAllTvGuides(
    params,
    { enabled: channelId === 'all' },
    true,
  );

  return channelId === 'all' ? allChannelsResult : singleChannelResult;
};

export const useTvGuidesPrefetch = (
  channelId: string,
  params: { from: Dayjs; to: Dayjs },
) => {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (channelId === 'all') {
      queryClient
        .prefetchQuery(allLineupsQueryOpts(params, true))
        .catch(console.error);
    } else {
      queryClient
        .prefetchQuery({
          ...lineupQueryOpts(channelId, params),
        })
        .catch(console.error);
    }
  }, [channelId, params, queryClient]);
};

export const useAllTvGuides = (
  params: { from: Dayjs; to: Dayjs },
  extraOpts: Partial<
    StrictOmit<
      ReturnType<typeof getApiChannelsAllLineupsOptions>,
      'queryFn' | 'queryKey'
    >
  > = {},
  blocks = false,
) => {
  return useQuery({
    ...allLineupsQueryOpts(params, blocks),
    ...extraOpts,
  });
};
