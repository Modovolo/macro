import { SplitLayoutContext } from '@components/app/split-layout/context';
import { useSplitPanelOrThrow } from '@components/app/split-layout/layoutUtils';
import { withAuth } from '@components/app/split-layout/split-router/app-route-shell';
import { createEffect, createMemo, onCleanup, useContext } from 'solid-js';
import { PageTarget } from './shell';

export const OrchestratorRouteView = withAuth(() => {
  const register = useContext(PageTarget);
  let node!: HTMLDivElement;
  const panel = useSplitPanelOrThrow();
  const layout = useContext(SplitLayoutContext);
  const live = createMemo(() =>
    layout?.manager.splits().some((s) => s.id === panel.handle.id)
  );
  createEffect(() => {
    if (register && live()) onCleanup(register(node));
  });
  return <div ref={node} class="h-full min-h-0 w-full overflow-hidden" />;
});
