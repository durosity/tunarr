import { fireEvent, renderWithProviders, screen } from '@/test/utils';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { useState } from 'react';
import { describe, expect, test } from 'vitest';
import { ChannelCard } from './ChannelCard.tsx';
import { makeStoryChannel } from './channelStoryFixtures.ts';
import type { NowPlayingSummary } from './channelSummary.ts';

const playing = (artworkUrl: string): NowPlayingSummary => ({
  kind: 'content',
  title: artworkUrl,
  progress: 0.5,
  artworkUrl,
});

const Harness = () => {
  const [nowPlaying, setNowPlaying] = useState(playing('/art/first.jpg'));
  return (
    <>
      <button onClick={() => setNowPlaying(playing('/art/second.jpg'))}>
        next program
      </button>
      <ChannelCard
        channel={makeStoryChannel()}
        status={{ status: 'idle', connections: 0, sessions: 0 }}
        nowPlaying={nowPlaying}
      />
    </>
  );
};

const artwork = (container: HTMLElement, src: string) =>
  container.querySelector(`img[src="${src}"]`);

describe('ChannelCard', () => {
  test('shows artwork again for the next program after a load failure', async () => {
    const router = createRouter({
      routeTree: createRootRoute({ component: Harness }),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    const { container, user } = renderWithProviders(
      <RouterProvider router={router} />,
    );
    await screen.findByRole('button', { name: 'next program' });
    const first = artwork(container, '/art/first.jpg');
    if (!first) {
      throw new Error('first artwork did not render');
    }

    fireEvent.error(first);
    expect(artwork(container, '/art/first.jpg')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'next program' }));
    expect(artwork(container, '/art/second.jpg')).not.toBeNull();
  });

  describe('while an alternate is on the channel', () => {
    const renderCard = async (overrides: Parameters<typeof makeStoryChannel>[0]) => {
      const router = createRouter({
        routeTree: createRootRoute({
          component: () => (
            <ChannelCard
              channel={makeStoryChannel(overrides)}
              status={{ status: 'idle', connections: 0, sessions: 0 }}
              nowPlaying={{ kind: 'flex', progress: 0 } as NowPlayingSummary}
            />
          ),
        }),
        history: createMemoryHistory({ initialEntries: ['/'] }),
      });
      renderWithProviders(<RouterProvider router={router} />);
    };

    test('is titled by the alternate\'s name, and says what the channel normally is', async () => {
      await renderCard({ name: 'Music Mix', alternateName: 'Christmas Music Mix' });

      expect(await screen.findByText('Christmas Music Mix')).toBeInTheDocument();
      expect(screen.getByText('Normally: Music Mix')).toBeInTheDocument();
      // The channel's own name is not the title.
      expect(screen.queryByText('Music Mix')).not.toBeInTheDocument();
    });

    test("shows the alternate's thumbnail while it is on, and the channel's own otherwise", async () => {
      const icon = (path: string) => ({ path, width: 100, duration: 0, position: 'bottom-right' as const });
      await renderCard({
        name: 'Music Mix',
        alternateName: 'Christmas Music Mix',
        icon: icon('https://example.com/own.png'),
        alternateOverlay: { icon: icon('https://example.com/christmas.png') },
      });
      await screen.findByText('Christmas Music Mix');
      expect(document.querySelector('img[src="https://example.com/christmas.png"]')).not.toBeNull();
      expect(document.querySelector('img[src="https://example.com/own.png"]')).toBeNull();
    });

    test("a mirror is titled by the name worked out for it, and says what it normally is", async () => {
      await renderCard({ name: 'Music Mix 2', mirrorShownName: 'Christmas Music Mix 2', mirrorOfChannelId: 'source-1' });

      expect(await screen.findByText('Christmas Music Mix 2')).toBeInTheDocument();
      expect(screen.getByText('Normally: Music Mix 2')).toBeInTheDocument();
    });

    test('a channel with no alternate is titled by its own name and has no such note', async () => {
      await renderCard({ name: 'Music Mix' });

      expect(await screen.findByText('Music Mix')).toBeInTheDocument();
      expect(screen.queryByText(/Normally:/)).not.toBeInTheDocument();
    });
  });
});
