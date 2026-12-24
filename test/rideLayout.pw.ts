import { expect, test, type Page } from '@playwright/test';

test.use({ hasTouch: true });

async function openRideScreen(page: Page) {
  await page.goto('/?debug=1');
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page.getByRole('region', { name: 'Effort' })).toBeVisible();
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 568, height: 320 },
  { width: 844, height: 390 },
  { width: 932, height: 430 },
]) {
  test(`ride controls fit and remain usable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openRideScreen(page);

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    const effort = await page.getByRole('region', { name: 'Effort' }).boundingBox();
    const progress = await page.getByRole('region', { name: 'Progress' }).boundingBox();
    expect(effort).not.toBeNull();
    expect(progress).not.toBeNull();
    expect(effort!.x + effort!.width).toBeLessThanOrEqual(progress!.x);
    for (const column of await page.locator('.hud-column').all()) {
      const bounds = await column.boundingBox();
      const controls = await page.locator('.free-ride').boundingBox();
      expect(bounds).not.toBeNull();
      expect(controls).not.toBeNull();
      expect(bounds!.y + bounds!.height <= controls!.y || bounds!.x + bounds!.width <= controls!.x || controls!.x + controls!.width <= bounds!.x).toBe(true);
    }

    await page.getByRole('button', { name: 'Watt lock', exact: true }).tap();
    await page.getByRole('button', { name: 'Plus 5 watts' }).tap();
    await page.getByRole('button', { name: 'Manual', exact: true }).tap();
    await page.getByRole('button', { name: 'Virtual', exact: true }).tap();
    await page.getByRole('button', { name: 'Heading up (switch to north up)' }).tap();
    await expect(page.getByRole('button', { name: 'North up (switch to heading up)' })).toBeVisible();
    const progressPanel = await page.getByRole('region', { name: 'Progress' }).boundingBox();
    const mapToggles = await page.locator('.map-toggles').boundingBox();
    expect(progressPanel!.y + progressPanel!.height).toBeLessThanOrEqual(mapToggles!.y);
    await page.getByText('Moving time', { exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByText('Moving time', { exact: true })).toBeInViewport();

    const mapIsAccessible = await page.locator('.stage').evaluate((stage) => {
      const rect = stage.getBoundingClientRect();
      return [0.35, 0.4, 0.5, 0.6].some((fraction) => {
        const point = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height * fraction);
        return Boolean(point?.closest('.map'));
      });
    });
    expect(mapIsAccessible).toBe(true);

    await page.getByRole('button', { name: 'Start ride', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Start ride', exact: true }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByRole('button', { name: 'New ride' })).toBeVisible();
  });
}

test('profile navigation and device popovers fit a portrait screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRideScreen(page);

  await page.getByRole('button', { name: 'Trainer: Disconnected' }).click();
  await expect(page.getByRole('dialog', { name: 'Trainer' })).toBeInViewport();
  await page.getByRole('button', { name: 'Trainer: Disconnected' }).click();
  await page.getByRole('button', { name: /^Profile:/ }).click();
  const profile = page.getByRole('dialog', { name: 'Profile' });
  await profile.getByRole('button', { name: 'Connections' }).click();
  await expect(profile.getByRole('button', { name: 'Connections' })).toHaveAttribute('aria-pressed', 'true');
  await profile.getByRole('button', { name: 'Switch user' }).click();
  await expect(page.getByText('Switch user', { exact: true }).last()).toBeVisible();
});

test('workout controls remain reachable by scrolling the effort column', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRideScreen(page);
  await page.getByRole('button', { name: 'Start ride', exact: true }).tap();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Endurance 45/ }).tap();
  await dialog.getByRole('button', { name: 'Start ride', exact: true }).tap();
  const workout = page.getByRole('region', { name: 'Workout' });
  await expect(workout).toBeAttached();
  await workout.getByRole('button', { name: 'Intensity plus 5 percent' }).tap();
  await expect(workout.getByTitle('Intensity')).toHaveText('105 %');
});

test('desktop layout keeps its original top bar and overlay scale', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRideScreen(page);
  await expect(page.getByRole('heading', { name: 'SimpleBikeTrainer' })).toBeVisible();
  expect(await page.locator('.topbar').evaluate((el) => getComputedStyle(el).display)).toBe('flex');
  expect(await page.locator('.stage__overlays').evaluate((el) => getComputedStyle(el).zoom)).toBe('1.2');
});
