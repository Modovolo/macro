import { useSettingsState } from '@core/constant/SettingsState';
import { useSettingsTabAvailable } from '@core/constant/settingsTabsConfig';
import { createSignal, Show } from 'solid-js';
import { GovLovePage } from './connections/govlove-page';
import { IntegrationsView } from './connections/integrations-view';
import { Harness } from './Harness';

/** Personal accounts, team imports and agent tools share one Integrations settings page. */
export function IntegrationsPage() {
  const isTabAvailable = useSettingsTabAvailable();
  const { openSettings } = useSettingsState();
  const [showLocalAgents, setShowLocalAgents] = createSignal(false);
  const [showGovLove, setShowGovLove] = createSignal(false);
  return (
    <Show
      when={!showGovLove()}
      fallback={<GovLovePage onBack={() => setShowGovLove(false)} />}
    >
      <Show
        when={showLocalAgents() && isTabAvailable('Harness')}
        fallback={
          <IntegrationsView
            onOpenEmailSettings={() => openSettings('Email')}
            onOpenMacroMcp={() => openSettings('Agent')}
            onOpenGovLove={
              import.meta.env.VITE_ENABLE_GOVLOVE === 'true'
                ? () => setShowGovLove(true)
                : undefined
            }
            onOpenLocalAgents={
              isTabAvailable('Harness')
                ? () => setShowLocalAgents(true)
                : undefined
            }
          />
        }
      >
        <Harness
          onBack={() => setShowLocalAgents(false)}
          backLabel="Integrations"
        />
      </Show>
    </Show>
  );
}
