import type { JSX } from 'solid-js';
import type { services } from './core/agents';

export function ServiceTile(props: {
  spec: (typeof services)[number];
  children?: JSX.Element;
}) {
  return (
    <li data-agent={props.spec.id}>
      <strong>{props.spec.name}</strong>
      <small>{props.spec.description}</small>
      {props.children}
    </li>
  );
}

export function WorkflowSearch(props: {
  value: string;
  onInput: (value: string) => void;
}) {
  return (
    <input
      data-owns-keyboard=""
      type="search"
      aria-label="Search workflows"
      placeholder="Find a workflow"
      value={props.value}
      onInput={(e) => props.onInput(e.currentTarget.value)}
    />
  );
}

export function ChatHost(props: { mount: (node: HTMLDivElement) => void }) {
  // Shadow DOM retargets composer keystrokes to the chat host.
  return <div class="lm-messages" data-owns-keyboard="" ref={props.mount} />;
}
