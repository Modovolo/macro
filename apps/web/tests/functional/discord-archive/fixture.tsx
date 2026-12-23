import '../../../src/index.css';
import ArchiveView from '@app/features/discord-archive/archive-view';
import { applyTheme } from '@app/features/theme/utils/themeUtils';
import { render } from 'solid-js/web';

applyTheme('macro-light');
render(
  () => (
    <main class="flex h-dvh min-h-0 bg-panel text-ink">
      <ArchiveView
        createDocument={async (input) => {
          document.body.dataset.savedTranscript = input?.content ?? '';
          return 'archive-doc';
        }}
        openAgent={async (entity, prompt) => {
          document.body.dataset.agentDraft = entity.id + ': ' + prompt;
          return true;
        }}
      />
    </main>
  ),
  document.getElementById('root')!
);
