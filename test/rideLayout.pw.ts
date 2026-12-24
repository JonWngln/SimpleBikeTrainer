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
    expect((await page.locator('.topbar').boundingBox())!.height).toBeLessThanOrEqual(72);
    const effort = await page.getByRole('region', { name: 'Effort' }).boundingBox();
    const progress = await page.getByRole('region', { name: 'Progress' }).boundingBox();
    const stage = await page.locator('.stage').boundingBox();
    expect(effort).not.toBeNull();
    expect(progress).not.toBeNull();
    expect(stage).not.toBeNull();
    const profile = page.getByRole('button', { name: /Elevation profile/ });
    const profileBounds = await profile.boundingBox();
    expect(profileBounds).not.toBeNull();
    expect(profileBounds!.height).toBeLessThanOrEqual(viewport.width < viewport.height ? 72 : 64);
    expect(stage!.y + stage!.height - (profileBounds!.y + profileBounds!.height)).toBeLessThanOrEqual(10);
    for (const panel of [effort!, progress!]) {
      expect(panel.y + panel.height <= profileBounds!.y || profileBounds!.x + profileBounds!.width <= panel.x || panel.x + panel.width <= profileBounds!.x).toBe(true);
    }
    const powerChart = await page.locator('.power-chart').boundingBox();
    expect(powerChart!.x).toBeCloseTo(profileBounds!.x, 0);
    expect(powerChart!.width).toBeCloseTo(profileBounds!.width, 0);
    expect(powerChart!.y).toBeGreaterThanOrEqual(profileBounds!.y);
    expect(powerChart!.y + powerChart!.height).toBeLessThanOrEqual(profileBounds!.y + profileBounds!.height);
    expect(await page.locator('.power-chart').evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none');
    await expect(page.getByText('Power/HR · last 10 min', { exact: true })).toBeVisible();
    const lastTick = page.locator('.profile__ticks span').last();
    const lastTickBounds = await lastTick.boundingBox();
    expect(lastTickBounds!.height).toBeLessThanOrEqual(12);
    expect(lastTickBounds!.y + lastTickBounds!.height).toBeLessThanOrEqual(profileBounds!.y + profileBounds!.height);
    const attribution = page.locator('.maplibregl-ctrl-attrib');
    const attributionLink = attribution.getByRole('link', { name: 'OpenStreetMap' });
    await expect(attributionLink).toBeVisible();
    expect(await attribution.evaluate((el) => getComputedStyle(el).writingMode)).toBe('vertical-rl');
    expect(await attribution.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    const attributionBounds = await attribution.boundingBox();
    expect(attributionBounds!.x + attributionBounds!.width).toBeGreaterThanOrEqual(stage!.x + stage!.width - 4);
    expect(attributionBounds!.y).toBeGreaterThanOrEqual(stage!.y);
    expect(attributionBounds!.y + attributionBounds!.height).toBeLessThanOrEqual(stage!.y + stage!.height);
    expect(powerChart!.x + powerChart!.width <= attributionBounds!.x || powerChart!.y + powerChart!.height <= attributionBounds!.y || attributionBounds!.y + attributionBounds!.height <= powerChart!.y).toBe(true);
    await attributionLink.tap({ trial: true });
    await profile.tap();
    await expect(page.getByRole('button', { name: /Elevation profile. Click to show the next/ })).toBeVisible();
    await page.getByRole('button', { name: /Elevation profile/ }).tap();
    expect(effort!.x + effort!.width).toBeLessThanOrEqual(progress!.x);
    expect((effort!.width * effort!.height + progress!.width * progress!.height) / (stage!.width * stage!.height)).toBeLessThan(0.23);
    for (const [region, labels] of [
      ['Effort', ['Heart rate', 'Cadence']],
      ['Progress', ['Distance', 'Grade']],
    ] as const) {
      const panel = page.getByRole('region', { name: region });
      const panelBounds = await panel.boundingBox();
      const columnBounds = await panel.locator('..').boundingBox();
      for (const label of labels) {
        const labelElement = panel.getByText(label, { exact: true });
        const rowElement = labelElement.locator('..');
        const row = await rowElement.boundingBox();
        expect(row!.y + row!.height).toBeLessThanOrEqual(Math.min(panelBounds!.y + panelBounds!.height, columnBounds!.y + columnBounds!.height));
        const labelBounds = await labelElement.boundingBox();
        const valueBounds = await rowElement.locator('.metric__value').boundingBox();
        expect(labelBounds!.x + labelBounds!.width).toBeLessThanOrEqual(valueBounds!.x);
      }
      await panel.getByRole('button', { name: `Show more ${region.toLowerCase()} statistics` }).tap();
      await panel.getByRole('button', { name: `Show fewer ${region.toLowerCase()} statistics` }).tap();
    }
    for (const mode of ['Watt lock', 'Manual', 'Virtual']) {
      await page.getByRole('button', { name: mode, exact: true }).tap();
      if (mode === 'Watt lock') await page.getByRole('button', { name: 'Plus 5 watts' }).tap();
      const controls = await page.locator('.free-ride').boundingBox();
      expect(controls).not.toBeNull();
      expect(controls!.x + controls!.width <= attributionBounds!.x || controls!.y + controls!.height <= attributionBounds!.y || attributionBounds!.y + attributionBounds!.height <= controls!.y).toBe(true);
      if (viewport.width > viewport.height) {
        expect(controls!.x + controls!.width).toBeLessThanOrEqual(profileBounds!.x);
        expect(Math.abs(controls!.y + controls!.height - (profileBounds!.y + profileBounds!.height))).toBeLessThanOrEqual(2);
        expect(controls!.x).toBeGreaterThanOrEqual(stage!.x);
        expect(profileBounds!.width).toBeGreaterThanOrEqual(180);
        for (const button of await page.locator('.free-ride button').all()) {
          await expect(button).toBeInViewport();
          await button.tap({ trial: true });
        }
      }
      for (const column of await page.locator('.hud-column').all()) {
        const bounds = await column.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.y + bounds!.height <= controls!.y || bounds!.x + bounds!.width <= controls!.x || controls!.x + controls!.width <= bounds!.x).toBe(true);
      }
    }
    await page.getByRole('button', { name: 'Heading up (switch to north up)' }).tap();
    await expect(page.getByRole('button', { name: 'North up (switch to heading up)' })).toBeVisible();
    const progressPanel = await page.getByRole('region', { name: 'Progress' }).boundingBox();
    const mapToggles = await page.locator('.map-toggles').boundingBox();
    expect(progressPanel!.y + progressPanel!.height).toBeLessThanOrEqual(mapToggles!.y);
    await expect(page.getByText('Grade', { exact: true })).toBeInViewport();

    const mapArea = await page.locator('.stage').evaluate((stage) => {
      const rect = stage.getBoundingClientRect();
      let available = 0;
      const samples = 40;
      for (let x = 0; x < samples; x++) {
        for (let y = 0; y < samples; y++) {
          const point = document.elementFromPoint(rect.left + rect.width * (x + 0.5) / samples, rect.top + rect.height * (y + 0.5) / samples);
          if (point?.closest('.map')) available++;
        }
      }
      return available / (samples * samples);
    });
    expect(mapArea).toBeGreaterThanOrEqual(0.44);

    await page.getByRole('button', { name: 'Trainer: Disconnected' }).tap();
    await page.getByRole('dialog', { name: 'Trainer' }).getByRole('button', { name: 'Connect', exact: true }).tap();
    await page.getByRole('button', { name: 'Trainer: Connected' }).tap();
    await page.getByRole('button', { name: 'Heart rate: Disconnected' }).tap();
    await page.getByRole('dialog', { name: 'Heart rate' }).getByRole('button', { name: 'Connect', exact: true }).tap();
    await page.getByRole('button', { name: 'Heart rate: Connected' }).tap();
    await page.getByRole('button', { name: 'Start ride', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Start ride', exact: true }).click();
    await expect(page.locator('.power-chart__bars').first()).toBeVisible();
    await expect(page.locator('.power-chart__hr-line')).toBeVisible();
    await expect(page.locator('.profile__line')).toBeAttached();
    const heartRate = page.getByText('Heart rate', { exact: true });
    const heartRateTextRight = await heartRate.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().right;
    });
    expect(heartRateTextRight).toBeLessThanOrEqual((await heartRate.locator('..').locator('.metric__value').boundingBox())!.x);
    await page.getByRole('button', { name: /switch to the 3D world/ }).tap({ trial: true });
    const activeMapToggles = await page.locator('.map-toggles').boundingBox();
    expect(activeMapToggles!.y + activeMapToggles!.height <= profileBounds!.y
      || activeMapToggles!.x + activeMapToggles!.width <= profileBounds!.x
      || profileBounds!.x + profileBounds!.width <= activeMapToggles!.x).toBe(true);
    await page.getByRole('button', { name: 'North up (switch to heading up)' }).tap({ trial: true });
    await profile.tap({ trial: true });
    expect((await page.locator('.topbar').boundingBox())!.height).toBeLessThanOrEqual(72);
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    const stop = page.getByRole('button', { name: 'Stop', exact: true });
    await expect(pause).toBeInViewport();
    await expect(stop).toBeInViewport();
    expect((await pause.boundingBox())!.width).toBeGreaterThanOrEqual(40);
    expect((await stop.boundingBox())!.width).toBeGreaterThanOrEqual(40);
    await pause.tap();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    expect((await page.locator('.topbar').boundingBox())!.height).toBeLessThanOrEqual(72);
    await expect(page.getByRole('button', { name: 'Trainer: Connected' })).toBeInViewport();
    await expect(page.getByRole('button', { name: /^Profile:/ })).toBeInViewport();
    await page.getByRole('button', { name: 'Resume', exact: true }).tap();
    await stop.tap();
    await expect(page.getByRole('button', { name: 'New ride' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'FIT', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    await page.getByRole('button', { name: 'New ride' }).tap();
    await expect(page.getByRole('button', { name: 'Start ride', exact: true })).toBeVisible();
  });
}

test('segment scrolling keeps the combined chart aligned and interactive', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await openRideScreen(page);
  await page.locator('.stage__top').evaluate((container) => {
    const segment = document.createElement('section');
    segment.className = 'segment-overlay glass';
    const content = document.createElement('div');
    content.style.height = '240px';
    content.textContent = 'Segment details';
    segment.append(content);
    container.append(segment);
  });

  const profile = page.getByRole('button', { name: /Elevation profile/ });
  const chart = page.locator('.power-chart');
  const segment = page.locator('.segment-overlay');
  await segment.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  expect(await segment.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const profileBounds = await profile.boundingBox();
  const chartBounds = await chart.boundingBox();
  const controlsBounds = await page.locator('.free-ride').boundingBox();
  expect(chartBounds!.x).toBeCloseTo(profileBounds!.x, 0);
  expect(chartBounds!.y).toBeGreaterThanOrEqual(profileBounds!.y);
  expect(chartBounds!.y + chartBounds!.height).toBeLessThanOrEqual(profileBounds!.y + profileBounds!.height);
  expect(controlsBounds!.x + controlsBounds!.width).toBeLessThanOrEqual(profileBounds!.x);
  await profile.tap();
  await expect(page.getByRole('button', { name: /Elevation profile. Click to show the next/ })).toBeVisible();
});

test('map attribution adapts when resizing between mobile and desktop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRideScreen(page);
  const attribution = page.locator('.maplibregl-ctrl-attrib');
  const link = attribution.getByRole('link', { name: 'OpenStreetMap' });
  await expect(link).toBeVisible();
  await expect(attribution.locator('summary')).toBeHidden();
  await link.focus();
  await expect(link).toBeFocused();
  await page.mouse.move(180, 400);
  await page.mouse.down();
  await page.mouse.move(160, 420, { steps: 4 });
  await page.mouse.up();
  await expect(link).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(attribution.locator('summary')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(attribution.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible();
  await expect(attribution.locator('summary')).toBeHidden();
});

test('mobile statistics show key figures with the remaining details on demand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRideScreen(page);
  const effort = page.getByRole('region', { name: 'Effort' });
  const progress = page.getByRole('region', { name: 'Progress' });

  await expect(effort.getByText('Heart rate')).toBeVisible();
  await expect(effort.getByText('Cadence')).toBeVisible();
  await expect(progress.getByText('Distance')).toBeVisible();
  await expect(progress.getByText('Grade')).toBeVisible();
  await expect(effort.getByText('Avg power')).toBeHidden();
  await expect(progress.getByText('Elevation gain')).toBeHidden();

  const effortToggle = effort.getByRole('button', { name: /effort statistics/ });
  const progressToggle = progress.getByRole('button', { name: /progress statistics/ });
  for (const toggle of [effortToggle, progressToggle]) {
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveText('▾');
    expect((await toggle.boundingBox())!.width).toBeGreaterThanOrEqual(40);
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  }

  await effortToggle.tap();
  await expect(effortToggle).toHaveAccessibleName('Show fewer effort statistics');
  await expect(effortToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(effortToggle).toHaveText('▴');
  await expect(effort.getByText('Avg power')).toBeVisible();
  await effort.getByText('Carbs · Fat').scrollIntoViewIfNeeded();
  await expect(effort.getByText('Carbs · Fat')).toBeInViewport();
  await effortToggle.tap();
  await expect(effortToggle).toHaveText('▾');
  await expect(effort.getByText('Avg power')).toBeHidden();

  await progressToggle.tap();
  await expect(progressToggle).toHaveAccessibleName('Show fewer progress statistics');
  await expect(progressToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(progressToggle).toHaveText('▴');
  await expect(progress.getByText('Elevation gain')).toBeVisible();
  await progressToggle.tap();
  await expect(progressToggle).toHaveText('▾');
  await expect(progress.getByText('Elevation gain')).toBeHidden();
});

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
  await expect(page.getByText('Avg power')).toBeVisible();
  await expect(page.getByText('Elevation gain')).toBeVisible();
  await expect(page.getByRole('button', { name: /statistics/ })).toHaveCount(0);
  expect(await page.locator('.topbar').evaluate((el) => getComputedStyle(el).display)).toBe('flex');
  expect(await page.locator('.stage__overlays').evaluate((el) => getComputedStyle(el).zoom)).toBe('1.2');
  expect(await page.locator('.power-chart').evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('linear-gradient');
  const stage = await page.locator('.stage').boundingBox();
  const profile = await page.getByRole('button', { name: /Elevation profile/ }).boundingBox();
  expect(profile!.y - stage!.y).toBeLessThan(20);
  const chart = await page.locator('.power-chart').boundingBox();
  const controls = await page.locator('.free-ride').boundingBox();
  expect(controls!.y + controls!.height).toBeLessThanOrEqual(chart!.y);
  await page.getByRole('button', { name: 'Manual', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Manual', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
