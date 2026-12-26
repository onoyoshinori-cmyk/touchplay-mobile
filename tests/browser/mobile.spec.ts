import { expect, test } from '@playwright/test';

test('mobile home lists all 5 items and navigates without horizontal overflow', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.game-card')).toHaveCount(5);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);

  // Open Swipe Match (game 1) and verify start overlay + canvas stage
  await page.locator('[data-open-game="swipe"]').click();
  await expect(page.locator('[data-action="start"]')).toBeVisible();
  await page.locator('[data-action="start"]').tap();
  await expect(page.locator('[data-role="overlay"]')).toBeHidden();
  await expect(page.locator('[data-role="progress"]')).toHaveText('1 / 5 もん');

  // Return home and verify Pinch, Three-Ring, Gyro, Two-Hand, Sensor Check
  await page.locator('[data-nav="home"]').click();
  await expect(page.locator('.home-view')).toBeVisible();

  await page.locator('[data-open-game="pinch"]').click();
  await expect(page.locator('[data-role="span-slider"]')).toBeVisible();
  await page.locator('[data-nav="home"]').click();

  await page.locator('[data-open-game="three-ring"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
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

test('the mobile touch check counts two simultaneous fingers', async ({ page }) => {
  await page.goto('/#sensor-check');
  const canvas = page.locator('[data-role="canvas"]');
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { id: 0, x: box.x + 40, y: box.y + 80 },
      { id: 1, x: box.x + 120, y: box.y + 80 },
    ],
  });
  await expect(page.locator('[data-role="count"]')).toContainText('タッチ: 2ほん');
  await expect(page.locator('[data-role="span"]')).toHaveText('1-2の距離: 80px');
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('[data-role="count"]')).toHaveText('タッチ: 0ほん（最大 2）');
});

test('the tilt game requests permission before audio is ready and calibrates with sparse readings', async ({ page }) => {
  await page.addInitScript(() => {
    let audioResumeRequested = false;
    AudioContext.prototype.resume = () => {
      audioResumeRequested = true;
      return new Promise(() => {});
    };
    Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {
      value: async () => {
        if (audioResumeRequested) throw new Error('Permission must be requested directly from the tap');
        setTimeout(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', {
          beta: 30,
          gamma: 5,
        })), 100);
        return 'granted';
      },
    });
  });
  await page.goto('/#gyro-maze');
  await page.locator('[data-action="start-sensor"]').tap();
  await expect(page.locator('[data-role="sensor-badge"]')).toHaveText('ジャイロ動作中');
  await expect(page.locator('[data-action="rezero"]')).toBeEnabled();
});
