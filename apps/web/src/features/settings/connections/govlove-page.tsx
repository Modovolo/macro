import { t } from '@app/lib/i18n';
import BuildingsIcon from '@icon/system/regular/buildings.svg';
import { useGovLoveConfigurationQuery } from '@queries/govlove';
import { Button } from '@ui';
import { Show } from 'solid-js';
import { ConnectAction } from '../integration-ui';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '../primitives';

export function GovLovePage(props: { onBack?: () => void }) {
  const configuration = useGovLoveConfigurationQuery();
  return (
    <SettingsPage
      title="GovLove"
      icon={<BuildingsIcon />}
      description={t('settingsIntegrations.govloveDescription')}
      onBack={props.onBack}
      backLabel={t('settingsIntegrations.govloveBack')}
    >
      <SettingsSection title={t('settingsIntegrations.govloveSetup')}>
        <Show
          when={!configuration.isPending}
          fallback={
            <p role="status" class="text-sm text-ink-muted">
              {t('settingsIntegrations.govloveLoading')}
            </p>
          }
        >
          <Show
            when={!configuration.isError}
            fallback={
              <div
                role="alert"
                class="flex flex-wrap items-center gap-3 text-sm text-ink-muted"
              >
                <p>{t('settingsIntegrations.govloveError')}</p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void configuration.refetch()}
                >
                  {t('settingsIntegrations.govloveRetry')}
                </Button>
              </div>
            }
          >
            <p class="text-sm text-ink-muted">
              {configuration.data?.team_id && configuration.data?.project_id
                ? t('settingsIntegrations.govloveConfigured')
                : t('settingsIntegrations.govloveUnconfigured')}
            </p>
            <SettingsCard>
              <SettingsRow
                label={t('settingsIntegrations.govloveTeam')}
                stackOnNarrow
              >
                <span class="text-sm text-ink-muted">
                  {configuration.data?.team_id ??
                    t('settingsIntegrations.govloveMissing')}
                </span>
              </SettingsRow>
              <SettingsRow
                label={t('settingsIntegrations.govloveProject')}
                description={
                  configuration.data?.project_id ??
                  t('settingsIntegrations.govloveMissing')
                }
                stackOnNarrow
              >
                <Show when={configuration.data?.project_id}>
                  {(id) => (
                    <ConnectAction
                      label={t('settingsIntegrations.govloveOpenProject')}
                      href={`/app/project/${encodeURIComponent(id())}`}
                    />
                  )}
                </Show>
              </SettingsRow>
            </SettingsCard>
            <p class="text-sm text-ink-muted">
              {t('settingsIntegrations.govloveAccess')}
            </p>
          </Show>
        </Show>
      </SettingsSection>
      <SettingsSection title={t('settingsIntegrations.govloveWorkflow')}>
        <p class="text-sm text-ink-muted">
          {t('settingsIntegrations.govloveWorkflowDescription')}
        </p>
      </SettingsSection>
      <SettingsSection title={t('settingsIntegrations.govloveSearches')}>
        <p class="text-sm text-ink-muted">
          {t('settingsIntegrations.govloveSearchesDescription')}
        </p>
        <Show when={configuration.data?.govlove_url}>
          {(url) => (
            <div class="flex flex-wrap gap-2">
              <ConnectAction
                label={t('settingsIntegrations.govloveOpenSearch')}
                href={new URL('/search', url()).href}
              />
              <ConnectAction
                label={t('settingsIntegrations.govloveOpenSettings')}
                href={new URL('/settings', url()).href}
              />
            </div>
          )}
        </Show>
        <p class="text-sm text-ink-muted">
          {t('settingsIntegrations.govloveSettingsHint')}
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
