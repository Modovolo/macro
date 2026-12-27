import { useHotKeyRoot } from '@core/hotkey/hotkeys';
import { createSignal, For, onCleanup, onMount } from 'solid-js';
import { render } from 'solid-js/web';
import {
  ChatHost,
  ServiceTile,
  WorkflowSearch,
} from '../../../src/features/orchestrator/controls';
import { services } from '../../../src/features/orchestrator/core/agents';
import { mountChat } from '../../../vendor/large-marg';
import '../../../src/features/orchestrator/workspace.css';

function Fixture() {
  const [hits, setHits] = createSignal(0);
  const [search, setSearch] = createSignal('');
  const [sent, setSent] = createSignal('');
  useHotKeyRoot()?.addHotkeyInterceptor(({ event }) => {
    if (event.type !== 'keydown' || event.key !== 'c') return false;
    setHits((n) => n + 1);
    return true;
  });
  let host!: HTMLDivElement;
  onMount(() => {
    const chat = mountChat(host, {
      title: 'Large Marg',
      greeting: 'Hello',
      placeholder: 'Message',
      features: { game: false },
      messages: [],
      onNew() {},
      onBusy() {},
      async *transport({ message }) {
        setSent(message);
        yield { type: 'done' };
      },
    });
    onCleanup(() => chat.destroy());
  });
  return (
    <main class="lm-frame" style={{ height: '850px' }}>
      <button type="button">Outside</button>
      <output id="hits">{hits()}</output>
      <WorkflowSearch value={search()} onInput={setSearch} />
      <ChatHost
        mount={(node) => {
          host = node;
        }}
      />
      <output id="sent">{sent()}</output>
      <ul class="lm-agents">
        <For each={services}>{(spec) => <ServiceTile spec={spec} />}</For>
      </ul>
    </main>
  );
}
render(Fixture, document.body);
