import { throwOnErr } from '@core/util/result';
import { agentHarnessServiceClient as sessions } from '@service-agent-harness/client';
import { cognitionApiServiceClient as core } from '@service-cognition/client';

// Workspace and plan responses are private. Keep them out of shared query caches.
export const orchestration = {
  harness: core.harness,
  directory: core.agentDirectory,
  verifyAgent: core.verifyAgent,
  workspace: (signal: AbortSignal, revision: number) =>
    core.workspace(signal, revision),
  saveWorkspace: (body: string, signal: AbortSignal) =>
    core.saveWorkspace(body, signal),
  planWork: (payload: string, signal: AbortSignal) =>
    core.planWork(payload, signal),
  async launch(id: string, botId: string, prompt: string) {
    const result = await throwOnErr(() =>
      sessions.create({ id, botId, prompt })
    );
    if (result.session.id !== id) throw Error('Unconfirmed session');
  },
  async verifySession(id: string, owner: string) {
    const session = await throwOnErr(() => sessions.get(id));
    if (session.ownerId !== owner || !session.canEdit)
      throw Error('Session unavailable');
  },
  log: (id: string, signal: AbortSignal) =>
    throwOnErr(() => sessions.foldedLog(id, signal)),
};
