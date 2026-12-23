import { expect, test } from '@playwright/test';

const TOKEN =
  'fixture.' +
  Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64') +
  '.fixture';

test.beforeEach(async ({ page }) => {
  await page.route('**/jwt/macro_api_token', (route) =>
    route.fulfill({ json: { macro_api_token: TOKEN } })
  );
  await page.route('**/discord-export/**', (route) => {
    if (
      new URL(route.request().url()).pathname === '/discord-export/connection'
    ) {
      return route.fulfill({ json: { connected: false } });
    }
    if (new URL(route.request().url()).pathname === '/discord-export/jobs') {
      return route.fulfill({ json: { job: null } });
    }
    return route.continue();
  });
});

test('preview a Discord export, save a month and draft an agent review', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto('/tests/functional/discord-archive/index.html');
  await expect(
    page.getByLabel('Choose a DiscordChatExporter JSON file')
  ).toBeVisible({ timeout: 60_000 });
  const author = { id: '42', name: 'Member' };
  const messages = [
    {
      id: '10',
      timestamp: '2026-01-31T23:59:00Z',
      author,
      content: 'Need offline mode',
    },
    {
      id: '11',
      timestamp: '2026-02-01T07:00:00Z',
      author,
      content: 'Need audit logs',
    },
  ];
  await page
    .getByLabel('Choose a DiscordChatExporter JSON file')
    .setInputFiles({
      name: 'channel.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          guild: { id: '1', name: 'Server' },
          channel: { id: '2', name: 'support' },
          messages: [...messages, messages[0]],
        })
      ),
    });
  const january = page.getByRole('article').filter({ hasText: '2026-01' });
  await expect(page.getByRole('article')).toHaveCount(2);
  await january.getByRole('button', { name: 'Save document' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-saved-transcript',
    /discord.com\/channels\/1\/2\/10/
  );
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-saved-transcript',
    /audit logs/
  );
  await january.getByRole('button', { name: 'Enrich a customer' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-agent-draft',
    /^archive-doc: .*CRM/
  );
  await january.getByRole('button', { name: 'Summarize decisions' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-agent-draft',
    /Summarize the decisions/
  );
  await january.getByRole('button', { name: 'Find follow-ups' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-agent-draft',
    /Find outstanding follow-ups/
  );
});

test('exports through a private saved connection and loads the archive preview', async ({
  page,
}) => {
  test.setTimeout(90_000);
  let connected = false;
  let current: {
    id: string;
    state: string;
    error: null;
    batches: {
      id: string;
      after: string;
      before: string;
      state: string;
      error: null;
    }[];
  } | null = null;
  let delivered = false;
  let released = false;
  const archive = JSON.stringify({
    guild: { id: '1', name: 'Server' },
    channel: { id: '2', name: 'support' },
    messages: [
      {
        id: '3',
        timestamp: '2026-01-01T12:00:00Z',
        author: { id: '4', name: 'Member' },
        content: 'Need an offline option',
      },
    ],
  });
  await page.route('**/discord-export/**', async (route) => {
    const request = route.request();
    if (!new URL(request.url()).pathname.startsWith('/discord-export/')) {
      await route.continue();
      return;
    }
    expect(request.headers().authorization).toBe('Bearer ' + TOKEN);
    const path = new URL(request.url()).pathname;
    let body: unknown;
    if (path.endsWith('/connection')) {
      if (request.method() === 'PUT') {
        expect(request.postDataJSON()).toEqual({
          token: 'fixture-bot-token-not-real',
        });
        connected = true;
      }
      body = { connected };
    } else if (path.endsWith('/release')) {
      if (!current) throw new Error('No export job to release');
      released = true;
      current = {
        ...current,
        batches: current.batches.map((batch) => ({
          ...batch,
          state: 'released',
        })),
      };
      body = current;
    } else if (path.endsWith('/result')) {
      delivered = true;
      body = { archive };
    } else if (path.endsWith('/jobs')) {
      if (request.method() === 'POST') {
        const value = request.postDataJSON();
        expect(value.channelId).toBe('2');
        expect(value.after).toBe('2026-01-01');
        expect(value.before).toBe('2026-01-08');
        current = {
          id: value.requestId,
          state: 'running',
          error: null,
          batches: [
            {
              id: '00000000-0000-4000-8000-000000000002',
              after: value.after,
              before: value.before,
              state: 'queued',
              error: null,
            },
          ],
        };
        body = current;
      } else body = { job: current };
    } else {
      current = {
        id: current?.id ?? '',
        state: 'completed',
        error: null,
        batches: (current?.batches ?? []).map((batch) => ({
          ...batch,
          state: 'ready',
        })),
      };
      body = current;
    }
    await route.fulfill({ json: body });
  });
  await page.goto('/tests/functional/discord-archive/index.html');
  const token = page.getByLabel('Bot token', { exact: true });
  await expect(token).toBeVisible({ timeout: 60_000 });
  await token.fill('fixture-bot-token-not-real');
  await page.getByRole('button', { name: 'Save bot connection' }).click();
  await expect(token).toHaveCount(0);
  await page.getByLabel('Channel ID', { exact: true }).fill('2');
  await page.getByLabel('Start date', { exact: true }).fill('2026-01-01');
  await page
    .getByLabel('End date (excluded)', { exact: true })
    .fill('2026-01-08');
  await page
    .getByRole('button', { name: 'Export from Discord', exact: true })
    .click();
  await page.getByRole('button', { name: 'Preview batch' }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  expect(delivered).toBe(true);
  await page
    .getByRole('button', { name: 'Save document', exact: true })
    .click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-saved-transcript',
    /Need an offline option/
  );
  await page.reload();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Discard raw batch' }).click();
  expect(released).toBe(true);
  await expect(page.getByRole('button', { name: 'Preview batch' })).toHaveCount(
    0
  );
});
