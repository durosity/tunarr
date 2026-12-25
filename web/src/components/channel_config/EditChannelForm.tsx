import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { toChannelUpdateRequest } from '@/helpers/channelUpdateRequest.ts';
import { DefaultChannel } from '@/helpers/constants.ts';
import { useLingui } from '@lingui/react/macro';
import { DefaultGuideBlocks } from '@tunarr/types/schemas';
import { Badge } from '@mui/material';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type {
  Channel,
  SaveableChannel,
  SubtitlePreference,
} from '@tunarr/types';
import { isEmpty, isNil, keys, map, reject, some } from 'lodash-es';
import { useCallback, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  FormProvider,
  useForm,
  type SubmitErrorHandler,
  type SubmitHandler,
} from 'react-hook-form';
import type { DeepRequired, NonEmptyArray } from 'ts-essentials';
import { invalidateTaggedQueries } from '../../helpers/queryUtil.ts';
import { isNonEmptyString } from '../../helpers/util.ts';
import { useCreateChannel } from '../../hooks/useCreateChannel.ts';
import { useUpdateChannel } from '../../hooks/useUpdateChannel.ts';
import ChannelEditActions from './ChannelEditActions.tsx';
import ChannelEpgConfig from './ChannelEpgConfig.tsx';
import { ChannelFlexConfig } from './ChannelFlexConfig.tsx';
import { ChannelAdBreakConfig } from './ChannelAdBreakConfig.tsx';
import { ChannelAlternateBanner } from './ChannelAlternateBanner.tsx';
import { canHaveAlternates } from '../../helpers/alternates.ts';
import { ChannelAlternatesConfig } from './ChannelAlternatesConfig.tsx';
import { ChannelMusicRuleConfig } from './ChannelMusicRuleConfig.tsx';
import { ChannelPropertiesEditor } from './ChannelPropertiesEditor.tsx';
import ChannelTranscodingConfig from './ChannelTranscodingConfig.tsx';
import {
  EditChannelTabPanel,
  type EditChannelTabProps,
  type EditChannelTabs,
} from './EditChannelTabPanel.tsx';
import {
  firstErrorPath,
  firstTabWithError,
  focusField,
  tabId,
  tabPanelId,
} from './editChannelTabs.ts';

function getDefaultFormValues(channel: Channel): DeepRequired<SaveableChannel> {
  return {
    ...channel,
    streamMode: channel.streamMode ?? 'hls',
    fillerCollections: channel.fillerCollections ?? [],
    fillerRepeatCooldown:
      (!isNil(channel.fillerRepeatCooldown)
        ? channel.fillerRepeatCooldown
        : DefaultChannel.fillerRepeatCooldown!) / 1000,
    guideFlexTitle: channel.guideFlexTitle ?? '',
    guideMinimumDuration: channel.guideMinimumDuration / 1000,
    offline: {
      ...channel.offline,
      picture: channel.offline.picture ?? DefaultChannel.offline.picture ?? '',
      soundtrack:
        channel.offline.soundtrack ?? DefaultChannel.offline.soundtrack ?? '',
    },
    watermark: {
      ...(channel.watermark ?? {}),
      enabled: channel.watermark?.enabled ?? false,
      url: channel.watermark?.url ?? '',
      width: channel.watermark?.width ?? 10,
      horizontalMargin: channel.watermark?.horizontalMargin ?? 1,
      verticalMargin: channel.watermark?.verticalMargin ?? 1,
      fixedSize: channel.watermark?.fixedSize ?? false,
      animated: channel.watermark?.animated ?? false,
      duration: channel.watermark?.duration ?? 0,
      position: channel.watermark?.position ?? 'bottom-right',
      opacity: channel.watermark?.opacity ?? 100,
      fadeConfig: channel.watermark?.fadeConfig?.map((conf) => ({
        ...conf,
        leadingEdge: conf.leadingEdge ?? false,
        programType: conf.programType ?? 'episode',
      })) ?? [
        {
          periodMins: 0,
          leadingEdge: true,
          programType: 'episode', // Unused
        },
      ],
    },
    adBreakConfig: channel.adBreakConfig
      ? {
          ...channel.adBreakConfig,
          target:
            channel.adBreakConfig.target.mode === 'count'
              ? channel.adBreakConfig.target
              : {
                  mode: 'duration' as const,
                  breakDurationMs:
                    channel.adBreakConfig.target.breakDurationMs ?? 30_000,
                  breakDurationMinMs:
                    channel.adBreakConfig.target.breakDurationMinMs ?? 30_000,
                  breakDurationMaxMs:
                    channel.adBreakConfig.target.breakDurationMaxMs ?? 30_000,
                },
        }
      : {
          enabled: false,
          fillerListId: '',
          everyNItems: 3,
          target: { mode: 'count', adCount: 1 },
        },
    // Off, with nothing written, for a channel that has none, so saving it
    // stores nothing.
    // Blocks saved before staggering existed are staggered too.
    guideBlocks: {
      ...(channel.guideBlocks ?? DefaultGuideBlocks),
      stagger: channel.guideBlocks?.stagger ?? true,
    },
    // Off by default, and always a valid window, so saving a channel that has
    // no date range can't be rejected. The dates are only what is offered when
    // someone turns it on.
    visibilityWindow: channel.visibilityWindow ?? {
      enabled: false,
      startMonth: 12,
      startDay: 1,
      endMonth: 12,
      endDay: 26,
    },
    // An empty rule means "no rule": the server treats it that way, so a
    // channel without one can be saved without becoming a rule channel.
    musicRule: {
      decades: channel.musicRule?.decades ?? [],
      genres: channel.musicRule?.genres ?? [],
      pathIncludes: channel.musicRule?.pathIncludes ?? [],
      pathExcludes: channel.musicRule?.pathExcludes ?? [],
    },
    icon: {
      ...channel.icon,
      useDefaultIconFallback: channel.icon?.useDefaultIconFallback ?? true,
    },
    onDemand: {
      enabled: channel.onDemand.enabled,
    },
    subtitlesEnabled: channel.subtitlesEnabled,
    useEtvNext: channel.useEtvNext,
    subtitlePreferences: channel.subtitlePreferences ?? [],
    streamSelectionProfileId: channel.streamSelectionProfileId ?? null,
  };
}

const EditChannelTabsProps: EditChannelTabProps[] = [
  {
    value: 'properties',
    description: 'Properties',
    fields: ['number', 'name', 'groupTitle', 'icon'],
  },
  {
    value: 'flex',
    description: 'Flex',
    fields: ['offline', 'fillerCollections', 'fillerRepeatCooldown'],
  },
  {
    value: 'epg',
    description: 'EPG',
    fields: [
      'stealth',
      'visibilityWindow',
      'guideBlocks',
      'guideFlexTitle',
      'guideMinimumDuration',
    ],
  },
  {
    value: 'ffmpeg',
    description: 'Streaming',
    fields: [
      'watermark',
      'streamMode',
      'useEtvNext',
      'streamSelectionProfileId',
    ],
  },
  {
    value: 'adBreaks',
    description: 'Ad Breaks',
    fields: ['adBreakConfig'],
  },
  {
    value: 'musicRule',
    description: 'Music Rule',
    fields: ['musicRule'],
  },
  {
    // Not part of the form: alternates are added, changed and deleted
    // straight away, each being a channel of its own.
    value: 'alternates',
    description: 'Alternates',
    fields: [],
  },
];

export function EditChannelForm({
  channel,
  isNew,
  initialTab,
}: EditChannelFormProps) {
  const { t } = useLingui();
  const navigate = useNavigate({
    from: isNew ? '/channels/new' : '/channels/$channelId/edit',
  });
  // A mirror has no alternates (it just follows its source), so a link
  // straight to that tab opens Properties instead of a blank page.
  const showAlternates = !isNew && canHaveAlternates(channel);
  const [currentTab, setCurrentTab] = useState<EditChannelTabs>(
    initialTab === 'alternates' && !showAlternates
      ? 'properties'
      : (initialTab ?? 'properties'),
  );

  const formMethods = useForm<SaveableChannel>({
    mode: 'onChange',
    // Change this so we only load the form on initial...
    defaultValues: getDefaultFormValues(channel),
  });

  const queryClient = useQueryClient();

  const createUpdateSuccessCallback = useCallback(
    async (data: Channel) => {
      formMethods.reset(getDefaultFormValues(data), {
        keepDefaultValues: false,
        keepDirty: false,
      });

      await queryClient.invalidateQueries({
        predicate: invalidateTaggedQueries('Channels'),
      });

      if (isNew) {
        navigate({
          to: `/channels/$channelId/programming`,
          params: { channelId: data.id },
        }).catch(console.warn);
      }
    },
    [formMethods, isNew, navigate, queryClient],
  );

  const updateChannelMutation = useUpdateChannel({
    onSuccess: createUpdateSuccessCallback,
  });

  const createChannelMutation = useCreateChannel({
    onSuccess: createUpdateSuccessCallback,
  });

  const formIsValid = formMethods.formState.isValid;
  const formErrorKeys = keys(
    formMethods.formState.errors,
  ) as (keyof SaveableChannel)[];
  const formIsDirty = formMethods.formState.isDirty;

  const onSubmit: SubmitHandler<SaveableChannel> = (data) => {
    const fadeConfigs = reject(
      data.watermark?.fadeConfig,
      (conf) => conf.periodMins <= 0,
    );

    const preferences =
      !data.subtitlePreferences || data.subtitlePreferences.length === 0
        ? undefined
        : map(data.subtitlePreferences, (pref, idx) => ({
            ...pref,
            priority: idx,
          }));

    const dataTransform = {
      ...data,
      // Transform this to milliseconds before we send it over
      guideMinimumDuration: data.guideMinimumDuration * 1000,
      fillerRepeatCooldown: !isNil(data.fillerRepeatCooldown)
        ? data.fillerRepeatCooldown * 1000
        : undefined,
      guideFlexTitle: isNonEmptyString(data.guideFlexTitle)
        ? data.guideFlexTitle
        : undefined,
      fillerCollections: data.fillerCollections,
      watermark: data.watermark
        ? {
            ...data.watermark,
            enabled: !!data.watermark.enabled,
            fadeConfig: isEmpty(fadeConfigs) ? undefined : fadeConfigs,
          }
        : undefined,
      subtitlePreferences: preferences as NonEmptyArray<SubtitlePreference>,
    } satisfies SaveableChannel;

    if (isNew) {
      createChannelMutation.mutate({
        body: {
          type: 'new',
          channel: dataTransform,
        },
      });
    } else {
      updateChannelMutation.mutate({
        path: { id: channel.id },
        body: toChannelUpdateRequest(
          dataTransform,
          formMethods.formState.defaultValues?.startTime,
        ),
      });
    }
  };

  const switchTab = (newValue: EditChannelTabs) => {
    if (newValue !== currentTab) {
      setCurrentTab(newValue);
      // Don't enable routing for new channel, yet.
      if (!isNew) {
        navigate({
          replace: true,
          search: { tab: newValue === 'properties' ? undefined : newValue },
        }).catch(console.warn);
      }
    }
  };

  const handleChange = (_: React.SyntheticEvent, newValue: EditChannelTabs) =>
    switchTab(newValue);

  // Visited tabs stay mounted, so an error can sit in a hidden tab. Show that
  // tab, then focus the field, because focus does nothing inside a hidden panel.
  const onInvalid: SubmitErrorHandler<SaveableChannel> = (errors) => {
    const tab = firstTabWithError(EditChannelTabsProps, keys(errors));
    const fields = EditChannelTabsProps.find((t) => t.value === tab)?.fields;
    if (tab === undefined || fields === undefined) {
      return;
    }

    flushSync(() => switchTab(tab));
    const path = firstErrorPath(errors, fields);
    const panel = document.getElementById(tabPanelId(tab));
    if (path !== undefined && panel) {
      focusField(panel, path);
    }
  };

  const tabDescriptions: Record<string, string> = {
    Properties: t`Properties`,
    Flex: t`Flex`,
    EPG: t`EPG`,
    Streaming: t`Streaming`,
  };

  const renderTab = (tab: EditChannelTabProps) => {
    const hasError = some(formErrorKeys, (k) => tab.fields.includes(k));
    return (
      <Tab
        key={tab.value}
        id={tabId(tab.value)}
        aria-controls={tabPanelId(tab.value)}
        disabled={isNew && tab.value !== currentTab && !formIsValid}
        value={tab.value}
        label={
          <Badge
            color="error"
            variant="dot"
            slotProps={{ badge: { style: { right: -3, top: -3 } } }}
            invisible={!hasError}
          >
            {tabDescriptions[tab.description] ?? tab.description}
          </Badge>
        }
      />
    );
  };

  // An alternate can't have alternates of its own, nor can a mirror, and a
  // channel that hasn't been saved yet has nothing to attach them to.
  const visibleTabs = EditChannelTabsProps.filter(
    (tab) => tab.value !== 'alternates' || showAlternates,
  );

  return (
    <Paper sx={{ p: 2 }}>
      {!isNew && <ChannelAlternateBanner channel={channel} />}
      <Box sx={{ borderColor: 'primary', borderBottom: 1 }}>
        <Tabs
          value={currentTab}
          onChange={handleChange}
          variant="scrollable"
          allowScrollButtonsMobile
        >
          {visibleTabs.map(renderTab)}
        </Tabs>
      </Box>
      <FormProvider {...formMethods}>
        <Box
          component="form"
          onSubmit={formMethods.handleSubmit(onSubmit, onInvalid)}
        >
          <EditChannelTabPanel value="properties" currentValue={currentTab}>
            <ChannelPropertiesEditor isNew={isNew} />
          </EditChannelTabPanel>
          <EditChannelTabPanel value="flex" currentValue={currentTab}>
            <ChannelFlexConfig />
          </EditChannelTabPanel>
          <EditChannelTabPanel value="epg" currentValue={currentTab}>
            <ChannelEpgConfig />
          </EditChannelTabPanel>
          <EditChannelTabPanel value="ffmpeg" currentValue={currentTab}>
            <ChannelTranscodingConfig />
          </EditChannelTabPanel>
          <EditChannelTabPanel value="adBreaks" currentValue={currentTab}>
            <ChannelAdBreakConfig />
          </EditChannelTabPanel>
          <EditChannelTabPanel value="musicRule" currentValue={currentTab}>
            <ChannelMusicRuleConfig />
          </EditChannelTabPanel>
          {showAlternates && (
            <EditChannelTabPanel value="alternates" currentValue={currentTab}>
              <ChannelAlternatesConfig channelId={channel.id} />
            </EditChannelTabPanel>
          )}
          {/* Alternates are changed straight away, so there is nothing to save. */}
          {currentTab !== 'alternates' && (
            <ChannelEditActions isNewChannel={isNew} />
          )}
        </Box>
      </FormProvider>
      {!isNew && (
        <UnsavedNavigationAlert
          isDirty={formIsDirty}
          // Switching tabs only rewrites `?tab=` on this route.
          exceptTargetPaths={['/channels/$channelId/edit']}
        />
      )}
    </Paper>
  );
}
type EditChannelFormProps = {
  channel: Channel;
  isNew: boolean;
  initialTab?: EditChannelTabs;
};
