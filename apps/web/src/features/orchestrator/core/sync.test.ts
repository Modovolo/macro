import { createRoot } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newThread } from './plan';
import { createSync } from './sync';

const api = vi.hoisted(() => ({ workspace: vi.fn(), saveWorkspace: vi.fn() }));
vi.mock('@queries/orchestration', () => ({
  orchestration: api,
}));
const ok = (value: unknown) => ({ isErr: () => false, value });
let dispose: () => void;
afterEach(() => {
  dispose();
  vi.resetAllMocks();
});

function init(owner = 'owner') {
  const apply = vi.fn();
  const sync = createRoot((end) => {
    dispose = end;
    return createSync('owner', apply, () => true);
  });
  api.workspace.mockResolvedValue(
    ok({ owner, revision: 3, threads: [], templates: [] })
  );
  sync.refresh();
  return { sync, apply };
}
describe('private workspace sync', () => {
  it('never restores or writes a response from another account', async () => {
    const { sync, apply } = init('another');
    await vi.waitFor(() => expect(sync.status()).toContain('unavailable'));
    expect(apply).not.toHaveBeenCalled();
    expect(await sync.flush()).toBe(false);
  });
  it('coalesces edits and waits for a durable session reservation', async () => {
    const { sync, apply } = init();
    await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
    api.saveWorkspace.mockResolvedValueOnce(ok({ revision: 4 }));
    const thread = newThread();
    sync.save([], []);
    sync.save([thread], []);
    expect(await sync.flush()).toBe(true);
    expect(api.saveWorkspace).toHaveBeenCalledOnce();
    expect(JSON.parse(api.saveWorkspace.mock.calls[0][0])).toMatchObject({
      owner: 'owner',
      revision: 3,
      threads: [thread],
    });
  });
  it('blocks launches after a rejected write', async () => {
    const { sync, apply } = init();
    await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
    api.saveWorkspace.mockResolvedValueOnce({ isErr: () => true });
    sync.save([newThread()], []);
    expect(await sync.flush()).toBe(false);
    expect(await sync.flush()).toBe(false);
    expect(api.saveWorkspace).toHaveBeenCalledOnce();
  });
});
