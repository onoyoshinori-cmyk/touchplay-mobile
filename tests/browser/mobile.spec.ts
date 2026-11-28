import { expect, test } from '@playwright/test';

test('mobile home lists all 5 items and navigates without horizontal overflow', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.game-card')).toHaveCount(5);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);

  // Open Swipe Match (game 1) and verify start overlay + canvas stage
  await page.locator('[data-open-game="swipe"]').click();
  await expect(page.locator('[data-action="start"]')).toBeVisible();
  await page.locator('[data-action="start"]').click();
  await expect(page.locator('[data-role="overlay"]')).toBeHidden();
  await expect(page.locator('[data-role="progress"]')).toHaveText('1 / 5 もん');

  // Return home and verify Pinch, Three-Ring, Gyro, Two-Hand, Sensor Check
  await page.locator('[data-nav="home"]').click();
  await expect(page.locator('.home-view')).toBeVisible();

  await page.locator('[data-open-game="pinch"]').click();
  await expect(page.locator('[data-role="span-slider"]')).toBeVisible();
  await page.locator('[data-nav="home"]').click();

  await page.locator('[data-open-game="three-ring"]').click();
  await expect(page.locator('[data-role="anchor-slider"]')).toBeVisible();
  await expect(page.locator('[data-role="center-slider"]')).toBeVisible();
  await expect(page.locator('[data-role="reach-slider"]')).toBeVisible();
  await expect(page.locator('[data-mode="twist"]')).toBeVisible();
  await page.locator('[data-action="start"]').click();
  await expect(page.locator('[data-role="progress"]')).toContainText('3本おき');
  await page.locator('[data-mode="twist"]').click();
  await expect(page.locator('[data-role="pull-sliders"]')).toBeHidden();
  await page.locator('[data-nav="home"]').click();

  await page.locator('[data-open-game="gyro-maze"]').click();
  await page.locator('[data-action="start-touch-sim"]').click();
  await expect(page.locator('[data-role="sensor-badge"]')).toContainText('ドラッグ模擬');
  await page.locator('[data-nav="home"]').click();

  await page.locator('[data-open-game="two-hand"]').click();
  await expect(page.locator('[data-mode="thumbs"]')).toHaveClass(/active/);
  await expect(page.locator('[data-mode="four-fingers"]')).toBeVisible();
  await expect(page.locator('[data-mode="relay"]')).toBeVisible();
  await page.locator('[data-action="start"]').click();
  await expect(page.locator('[data-role="progress"]')).toHaveText('1 / 3 もん');
  await page.locator('[data-nav="home"]').click();

  await page.locator('[data-action="sensor-check"]').click();
  await expect(page.locator('[data-role="count"]')).toContainText('タッチ:');
});
