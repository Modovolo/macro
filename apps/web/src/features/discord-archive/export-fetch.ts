import { Telemetry } from '@macro-inc/observability';
import { getMacroApiToken } from '@service-auth/fetch';

export class DiscordExportError extends Error {
  constructor(readonly code: string) {
    super('Discord export request failed');
  }
}

/** The export service accepts Macro bearer tokens, never browser cookies as identity. */
export async function exportFetch<T>(
  url: string,
  options: RequestInit
): Promise<T> {
  return Telemetry.span('discord.export.request', async (span) => {
    const token = await getMacroApiToken();
    const headers = Object.fromEntries(new Headers(options.headers).entries());
    headers.Authorization = 'Bearer ' + token;
    span.injectTraceHeaders(headers);
    const response = await fetch(url, {
      ...options,
      headers,
      credentials: 'same-origin',
    });
    if (!response.ok) {
      const error: unknown = await response.json().catch(() => ({}));
      throw new DiscordExportError(
        typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          typeof error.code === 'string'
          ? error.code
          : 'unavailable'
      );
    }
    return response.json();
  });
}
