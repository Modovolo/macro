import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

for (const field of ['Search workflows', 'Message']) {
  test(
    'global shortcuts leave ' + field + ' typing alone',
    async ({ page }) => {
      const outside = page.getByRole('button', { name: 'Outside' });
      const hits = page.locator('#hits');
      await outside.press('c');
      await expect(hits).toHaveText('1');
      const input = page.getByLabel(field, { exact: true });
      await input.pressSequentially('macro');
      await expect(input).toHaveValue('macro');
      await expect(hits).toHaveText('1');
      await outside.press('c');
      await expect(hits).toHaveText('2');
    }
  );
}

test('composer keeps Shift+Enter and sends on Enter', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.pressSequentially('first');
  await input.press('Shift+Enter');
  await input.pressSequentially('second');
  await expect(input).toHaveValue('first\nsecond');
  await expect(page.locator('#sent')).toBeEmpty();
  await input.press('Enter');
  await expect(page.locator('#sent')).toHaveJSProperty(
    'textContent',
    'first\nsecond'
  );
});

test('agent tiles match their window accents', async ({ page }) => {
  for (const [name, color] of Object.entries({
    Partfinder: 'rgb(199, 167, 255)',
    Fleet: 'rgb(114, 238, 208)',
    GovLove: 'rgb(255, 152, 181)',
  })) {
    const tile = page.getByRole('listitem').filter({ hasText: name });
    await expect(tile.locator('strong')).toHaveCSS('color', color);
    await expect(tile).toHaveCSS('background-image', /gradient/);
  }
});
