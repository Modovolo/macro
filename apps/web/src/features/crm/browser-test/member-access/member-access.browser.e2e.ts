import { expect, type Page, test } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  await context.route('https://**', (route) => route.abort());
  await context.routeWebSocket('**/*', (socket) => socket.close());
});

async function openFixture(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByTestId('record-mounts')).toBeAttached({
    timeout: 30_000,
  });
}

test('a failed first proof shows the existing retry state and recovers locally', async ({
  page,
}, info) => {
  let available = false;
  await page.route('**/fixture-authority', (route) =>
    route.fulfill({
      status: available ? 200 : 503,
      headers: available
        ? {
            'x-macro-crm-access':
              '00000000-0000-7000-8000-000000000001:allowed',
          }
        : {},
      body: '{}',
    })
  );
  await openFixture(page, '/');
  await expect(
    page.getByRole('button', { name: 'Try again', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);
  await expect(page.getByText("You don't have access to CRM")).toHaveCount(0);
  const navigation =
    info.project.name === 'phone'
      ? page.getByRole('navigation', { name: 'CRM views' })
      : page.locator('aside[data-view-sidebar]');
  await expect(
    navigation.getByRole('button', { name: 'People', exact: true })
  ).toBeVisible();
  available = true;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByText('Private record content')).toBeVisible();
});

test('revokes real workspace records, retains a shared pipeline, and restores access', async ({
  context,
  page,
}, info) => {
  let allowed = true;
  await context.route('**/fixture-authority', (route) =>
    route.fulfill({
      status: 200,
      headers: {
        'x-macro-crm-access': `00000000-0000-7000-8000-000000000001:${allowed ? 'allowed' : 'denied'}`,
      },
      body: '{}',
    })
  );
  await openFixture(page, '/');
  await expect(page.getByText('Private record content')).toBeVisible();
  const pipeline = await context.newPage();
  await openFixture(pipeline, '/?view=pipeline');
  await expect(pipeline.getByTestId('shared-pipeline')).toBeVisible();
  await pipeline
    .getByRole('button', { name: 'Open referenced record' })
    .click();
  await expect(pipeline.getByText('Private record detail')).toBeVisible();
  await expect(pipeline.getByTestId('record-mounts')).toHaveText('1');

  allowed = false;
  for (const current of [page, pipeline]) {
    await current
      .getByRole('button', { name: 'Check access', exact: true })
      .click();
    await expect(
      current.getByText("You don't have access to CRM").first()
    ).toBeVisible();
  }
  await expect(page.getByText('Private record content')).toHaveCount(0);
  await expect(pipeline.getByText('Private record detail')).toHaveCount(0);
  await expect(pipeline.getByTestId('record-disposals')).toHaveText('1');
  const directory = process.env.CRM_ACCESS_SCREENSHOTS;
  if (directory)
    await pipeline.screenshot({
      path: `${directory}/record-denied-${info.project.name}.png`,
      fullPage: true,
    });

  for (const current of [page, pipeline]) {
    const navigation =
      info.project.name === 'phone'
        ? current.getByRole('navigation', { name: 'CRM views' })
        : current.locator('aside[data-view-sidebar]');
    await expect(
      navigation.getByRole('button', { name: 'Companies', exact: true })
    ).toHaveCount(0);
    await expect(
      navigation.getByRole('button', { name: /Private collection/ })
    ).toHaveCount(0);
    await navigation.getByRole('button', { name: /Shared pipeline/ }).click();
    await expect(current.getByTestId('shared-pipeline')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Open records route' }).click();
  await expect(
    page.getByText("You don't have access to CRM").first()
  ).toBeVisible();
  // The real workspace receives the pipeline editor's record action and rejects it.
  await pipeline
    .getByRole('button', { name: 'Open referenced record' })
    .click();
  await expect(pipeline.getByTestId('shared-pipeline')).toBeVisible();
  await expect(pipeline.getByTestId('record-mounts')).toHaveText('1');
  await expect(pipeline.getByText("You don't have access to CRM")).toHaveCount(
    0
  );

  allowed = true;
  for (const current of [page, pipeline]) {
    await current
      .getByRole('button', { name: 'Check access', exact: true })
      .click();
  }
  await expect(page.getByText('Private record content')).toBeVisible();
  await pipeline
    .getByRole('button', { name: 'Open referenced record' })
    .click();
  await expect(pipeline.getByText('Private record detail')).toBeVisible();
  for (const current of [page, pipeline]) {
    expect(
      await current.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
  }
});

test('the denied real workspace can reopen collapsed navigation and return to a shared pipeline', async ({
  page,
}, info) => {
  let allowed = true;
  await page.route('**/fixture-authority', (route) =>
    route.fulfill({
      status: 200,
      headers: {
        'x-macro-crm-access': `00000000-0000-7000-8000-000000000001:${allowed ? 'allowed' : 'denied'}`,
      },
      body: '{}',
    })
  );
  await openFixture(page, '/?view=pipeline&collapsed');
  await page.getByRole('button', { name: 'Open referenced record' }).click();
  await expect(page.getByText('Private record detail')).toBeVisible();
  allowed = false;
  await page.getByRole('button', { name: 'Check access', exact: true }).click();
  await expect(
    page.getByText("You don't have access to CRM").first()
  ).toBeVisible();
  await page
    .getByRole('button', {
      name: info.project.name === 'phone' ? 'Show sidebar' : 'Show navigation',
      exact: true,
    })
    .click();
  const sidebar = page.locator('aside[data-view-sidebar]');
  await sidebar.getByRole('button', { name: /Shared pipeline/ }).click();
  await expect(page.getByTestId('shared-pipeline')).toBeVisible();
  await expect(page.getByText('Private record detail')).toHaveCount(0);
});

test('a team-less proof preserves Customers navigation and the existing join-team empty state', async ({
  page,
}, info) => {
  await page.route('**/fixture-authority', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'x-macro-crm-access': 'none' },
      body: '{}',
    })
  );
  await openFixture(page, '/?no-team');
  await expect(page.getByText('Join a team to enable CRM')).toBeVisible();
  await expect(page.getByText("You don't have access to CRM")).toHaveCount(0);
  const navigation =
    info.project.name === 'phone'
      ? page.getByRole('navigation', { name: 'CRM views' })
      : page.locator('aside[data-view-sidebar]');
  await expect(
    navigation.getByRole('button', { name: 'People', exact: true })
  ).toBeVisible();
});

test('a cold deep link waits for proof and an allowed view survives a transient outage', async ({
  page,
}, info) => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let offline = false;
  let proofs = 0;
  await page.route('**/fixture-authority', async (route) => {
    proofs++;
    await ready;
    if (offline) return route.abort();
    await route.fulfill({
      status: 200,
      headers: {
        'x-macro-crm-access': '00000000-0000-7000-8000-000000000001:allowed',
      },
      body: '{}',
    });
  });
  await openFixture(page, '/');
  await expect(page.getByRole('status', { name: 'Loading…' })).toBeVisible();
  const navigation =
    info.project.name === 'phone'
      ? page.getByRole('navigation', { name: 'CRM views' })
      : page.locator('aside[data-view-sidebar]');
  await expect(
    navigation.getByRole('button', { name: 'People', exact: true })
  ).toBeVisible();
  await expect(page.getByText("You don't have access to CRM")).toHaveCount(0);
  release();
  await expect(page.getByText('Private record content')).toBeVisible();
  offline = true;
  await page.getByRole('button', { name: 'Check access', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Access could not be refreshed'
  );
  await expect(page.getByText('Private record content')).toBeVisible();
  await expect(page.getByText("You don't have access to CRM")).toHaveCount(0);
  expect(proofs).toBe(3); // Boot plus one bounded retry of the explicit refresh.
});

test('preview a Discord export, save a month and draft an agent review', async ({
  page,
}) => {
  await page.route('**/fixture-authority', (route) =>
    route.fulfill({
      headers: {
        'x-macro-crm-access': '00000000-0000-7000-8000-000000000001:allowed',
      },
      body: '{}',
    })
  );
  test.setTimeout(90_000);
  await page.goto('/?discord');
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
    expect(request.headers().authorization).toBe('Bearer fixture-api-token');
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
      released = true;
      current = {
        ...current!,
        batches: current!.batches.map((batch) => ({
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
  await page.goto('/?discord');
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
