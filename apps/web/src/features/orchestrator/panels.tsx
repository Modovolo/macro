import {
  createEmptyDraft,
  withNewDraftSteps,
} from '@app/features/routines/core/routine-draft';
import {
  agentStep,
  validateSteps,
} from '@app/features/routines/core/routine-steps';
import { loadRoutineComposerDraft } from '@app/features/routines/draft-storage';
import { startRoutineDraft } from '@app/features/routines/routine-draft-start';
import { useNavigate } from '@app/lib/split-router';
import { useHasPaidAccess } from '@core/auth/license';
import { defaultModelForPlan } from '@core/component/AI/constant';
import { fireAndForget } from '@core/util/fireAndForget';
import { useGeneratedParts } from '@queries/fleet';
import { createSignal, For, Show } from 'solid-js';
import type { Thread } from './core/plan';
import {
  advance,
  copyPlan,
  instantiate,
  type Template,
  title,
} from './core/workflows';

export function Schedules(props: {
  eligible: (id: string) => boolean;
  templates: Template[];
  thread: Thread;
  save: (templates: Template[]) => void;
  open: (t: Thread) => void;
  disabled: boolean;
}) {
  const navigate = useNavigate();
  const paid = useHasPaidAccess();
  const [problem, setProblem] = createSignal('');
  function routine(t: Template) {
    setProblem('');
    if (t.tasks.some((a) => !props.eligible(a.bot))) {
      setProblem(
        'Assign eligible agents to every task before saving a routine template.'
      );
      return;
    }
    const steps = t.tasks.map((a) =>
      agentStep({ kind: 'agent', agentId: a.bot }, a.prompt)
    );
    const issue = validateSteps(steps);
    if (issue) {
      setProblem(issue);
      return;
    }
    if (
      loadRoutineComposerDraft() &&
      !window.confirm('Replace the existing local routine draft?')
    )
      return;
    const draft = withNewDraftSteps(
      createEmptyDraft(defaultModelForPlan(paid())),
      steps
    );
    startRoutineDraft({ ...draft, name: t.name, enabled: false, triggers: [] });
    fireAndForget(navigate('/routines/new'), 'orchestrator.routine');
  }
  const [date, setDate] = createSignal('');
  const [cadence, setCadence] = createSignal<Template['cadence']>('once');
  const [name, setName] = createSignal('');
  const due = () => (date() ? new Date(date()).getTime() : undefined);
  function submit() {
    const time = due();
    if (time !== undefined && (!Number.isFinite(time) || time <= Date.now()))
      return;
    props.save([
      ...props.templates,
      {
        id: crypto.randomUUID(),
        name: name().trim() || title(props.thread),
        tasks: copyPlan(props.thread.tasks),
        cadence: cadence(),
        due: time,
      },
    ]);
    setDate('');
    setName('');
  }
  function settle(t: Template, open: boolean) {
    props.save(
      props.templates.map((a) => (a.id === t.id ? advance(t, Date.now()) : a))
    );
    if (open) props.open(instantiate(t));
  }
  return (
    <>
      <h3>Workflow templates</h3>
      <p>
        Save the current task prompts and dependencies. Each use requires fresh
        approvals. Remove private data from prompts before saving.
      </p>
      <input
        data-owns-keyboard=""
        placeholder="Template name"
        aria-label="Template name"
        maxlength={160}
        value={name()}
        onInput={(e) => setName(e.currentTarget.value)}
      />
      <label>
        Optional first review · local time
        <input
          data-owns-keyboard=""
          type="datetime-local"
          value={date()}
          onInput={(e) => setDate(e.currentTarget.value)}
        />
      </label>
      <select
        data-owns-keyboard=""
        aria-label="Repeat"
        value={cadence()}
        disabled={!date()}
        onChange={(e) => {
          const v = e.currentTarget.value;
          if (v === 'once' || v === 'daily' || v === 'weekly') setCadence(v);
        }}
      >
        <option value="once">Once</option>
        <option value="daily">Every 24 hours</option>
        <option value="weekly">Every 7 days</option>
      </select>
      <button
        type="button"
        class="lm-primary"
        disabled={
          props.disabled ||
          !props.thread.tasks.length ||
          props.templates.length >= 100 ||
          (!!date() && !(Number(due()) > Date.now()))
        }
        onClick={submit}
      >
        Save template
      </button>
      <p>
        Scheduled reviews appear in Needs me. Draft routine opens a separate,
        disabled automation with steps in list order. Review permissions,
        dependencies and triggers in Routines before enabling it. Manual
        approval gates do not transfer.
      </p>
      <Show when={problem()}>
        <p role="alert">{problem()}</p>
      </Show>
      <For each={props.templates}>
        {(t) => (
          <article class="lm-task">
            <b>{t.name}</b>
            <small>
              {t.pending
                ? 'Review due'
                : t.due
                  ? new Date(t.due).toLocaleString()
                  : 'Manual'}{' '}
              · {t.tasks.length} tasks · {t.due ? t.cadence : 'Reusable'}
            </small>
            <details>
              <summary>Preview instructions</summary>
              <For each={t.tasks}>
                {(a) => (
                  <pre>
                    {a.title}
                    {'\n'}
                    {a.prompt}
                  </pre>
                )}
              </For>
            </details>
            <button
              type="button"
              disabled={props.disabled}
              onClick={() => settle(t, true)}
            >
              Create draft
            </button>
            <button
              type="button"
              disabled={props.disabled}
              onClick={() => routine(t)}
            >
              Draft routine
            </button>
            <Show when={t.pending}>
              <button
                type="button"
                disabled={props.disabled}
                onClick={() => settle(t, false)}
              >
                Skip occurrence
              </button>
            </Show>
            <button
              type="button"
              disabled={props.disabled}
              onClick={() => {
                if (window.confirm('Remove template and its schedule?'))
                  props.save(props.templates.filter((a) => a.id !== t.id));
              }}
            >
              Remove template
            </button>
          </article>
        )}
      </For>
    </>
  );
}

export function Artifacts(props: {
  thread: Thread;
  link: (project: string, entry: string) => void;
  children: (text: string) => import('solid-js').JSX.Element;
}) {
  const [project, setProject] = createSignal(props.thread.project ?? '');
  const [entry, setEntry] = createSignal(props.thread.entry ?? '');
  const valid = (s: string) => /^[a-zA-Z0-9_-]{1,128}$/.test(s);
  return (
    <>
      <h3>Generated parts</h3>
      <p>
        Look up a Project Dex entry in your Fleet account. Only the reference
        and measurements can be attached.
      </p>
      <input
        data-owns-keyboard=""
        aria-label="Project ID"
        placeholder="Project ID"
        value={project()}
        onInput={(e) => setProject(e.currentTarget.value)}
      />
      <input
        data-owns-keyboard=""
        aria-label="Entry ID"
        placeholder="Entry ID"
        value={entry()}
        onInput={(e) => setEntry(e.currentTarget.value)}
      />
      <button
        type="button"
        disabled={!valid(project()) || !valid(entry())}
        onClick={() => props.link(project(), entry())}
      >
        Link entry
      </button>
      <Show
        when={
          props.thread.project &&
          props.thread.entry &&
          valid(props.thread.project) &&
          valid(props.thread.entry) &&
          props.thread.project + '/' + props.thread.entry
        }
        keyed
      >
        {(key) => <Parts path={key} attach={props.children} />}
      </Show>
    </>
  );
}
function Parts(props: {
  path: string;
  attach: (s: string) => import('solid-js').JSX.Element;
}) {
  const [project, entry] = props.path.split('/');
  const [offset, setOffset] = createSignal(0);
  const parts = useGeneratedParts(
    () => project,
    () => entry,
    offset
  );
  return (
    <>
      <a href={'/project-dex/' + props.path}>Open {props.path} ↗</a>
      <Show when={parts.isError}>
        <p>Check the entry and your Fleet connection.</p>
      </Show>
      <Show when={parts.isFetching}>
        <progress aria-label="Fetching saved parts" />
      </Show>
      <Show when={parts.data?.parts.length === 0}>
        <p>No saved parts here.</p>
      </Show>
      <For each={parts.data?.parts}>
        {(part) => {
          const reference = JSON.stringify(
            {
              mesh_id: part.mesh_id,
              filename: part.filename,
              source: part.source,
              size_mm: part.size_mm,
              sha256: part.sha256,
            },
            null,
            2
          );
          return (
            <article class="lm-task">
              <b>{part.filename}</b>
              <span>{part.size_mm.join(' × ')} mm</span>
              <details>
                <summary>Preview handoff</summary>
                <pre>{reference}</pre>
              </details>
              {props.attach(reference)}
            </article>
          );
        }}
      </For>
      <Show when={offset() > 0}>
        <button type="button" onClick={() => setOffset((n) => n - 50)}>
          Previous
        </button>
      </Show>
      <Show when={parts.data?.more}>
        <button type="button" onClick={() => setOffset((n) => n + 50)}>
          More parts
        </button>
      </Show>
    </>
  );
}
