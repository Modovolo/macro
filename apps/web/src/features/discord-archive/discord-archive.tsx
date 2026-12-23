import { openChatWithAgent } from '@app/features/chat/ChatWithAgentButton';
import { t } from '@app/lib/i18n';
import { globalSplitManager } from '@app/signal/splitLayout';
import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { useUserId } from '@core/context/user';
import { createMarkdownFile } from '@core/util/create';
import { Button } from '@ui';
import { Show } from 'solid-js';
import ArchiveView from './archive-view';

/** The legacy Customers tab remains a shortcut; archived documents stay independent of CRM. */
export default function DiscordArchiveShortcut() {
  return (
    <div class="flex flex-col items-start gap-3 p-5">
      <p class="text-sm text-ink-muted">{t('crm.discordShortcutHelp')}</p>
      <Button
        onClick={() =>
          globalSplitManager()?.openWithSplit(
            { type: 'component', id: 'discord-archive' },
            { activate: true }
          )
        }
      >
        {t('crm.discordOpen')}
      </Button>
    </div>
  );
}

export const DiscordArchiveRouteView = withAuth(() => {
  usePageViewTracking('discord-archive');
  const userId = useUserId();
  return (
    <Show when={userId()} keyed>
      {(_id) => (
        <main class="flex h-full min-h-0 flex-col bg-panel text-ink">
          <header class="border-b border-edge-muted px-5 py-3">
            <h1 class="text-sm font-semibold">{t('crm.discordArchive')}</h1>
          </header>
          <ArchiveView
            createDocument={createMarkdownFile}
            openAgent={openChatWithAgent}
          />
        </main>
      )}
    </Show>
  );
});
