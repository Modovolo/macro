import { useIsAuthenticated, useUserId } from '@core/context/user';
import {
  createContext,
  createEffect,
  createSignal,
  lazy,
  onCleanup,
  type ParentProps,
  Show,
  Suspense,
} from 'solid-js';
import { Portal } from 'solid-js/web';

const Workspace = lazy(() => import('./workspace'));
export const PageTarget = createContext<(node: HTMLElement) => () => void>();

export function OrchestratorShell(props: ParentProps) {
  const viewer = useUserId();
  const authenticated = useIsAuthenticated();
  const [target, setTarget] = createSignal<HTMLElement>();
  const [open, setOpen] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);
  const [width, setWidth] = createSignal(440);
  const host = document.createElement('div');
  host.style.cssText = 'height:100%;min-height:0;width:100%';
  let dock!: HTMLDivElement;
  function register(node: HTMLElement) {
    setTarget(node);
    setLoaded(true);
    setOpen(false);
    return () => {
      if (target() === node) setTarget(undefined);
    };
  }
  createEffect(() => {
    (target() ?? dock).appendChild(host);
  });
  createEffect(() => {
    viewer();
    setOpen(false);
  });
  onCleanup(() => host.remove());
  return (
    <PageTarget.Provider value={register}>
      {props.children}
      <div
        ref={dock}
        hidden={!open() || !!target() || !authenticated()}
        class="fixed right-0 top-0 z-40 h-dvh max-w-full bg-page shadow-xl"
        style={{ width: width() + 'px' }}
      />
      <Show when={authenticated() && viewer()} keyed>
        {(owner) => (
          <>
            <Show when={!target() && !open()}>
              <button
                type="button"
                aria-label="Open Large Marg"
                class="fixed right-0 top-1/2 z-30 rounded-l-lg border border-edge-muted bg-panel p-2 font-semibold text-ink shadow-md"
                onClick={() => {
                  setLoaded(true);
                  setOpen(true);
                }}
              >
                LM
              </button>
            </Show>
            <Show when={loaded()}>
              <Portal
                mount={host}
                ref={(el) => {
                  el.style.height = '100%';
                }}
              >
                <Suspense fallback={<div class="p-4">Loading Large Marg…</div>}>
                  <Workspace
                    owner={owner}
                    full={!!target()}
                    visible={!!target() || open()}
                    close={() => setOpen(false)}
                    resize={(n) => setWidth(Math.max(340, Math.min(760, n)))}
                    width={width()}
                  />
                </Suspense>
              </Portal>
            </Show>
          </>
        )}
      </Show>
    </PageTarget.Provider>
  );
}
