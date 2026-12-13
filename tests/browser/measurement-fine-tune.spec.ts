import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// A measurement end normally rounds to the snap step (or jumps to a nearby magnet), so a small
// adjustment snaps back. Holding Alt places the end where the pointer is, centimetre by centimetre.
const measurement = { id: 'qa-measure', x1: 200, y1: 200, x2: 500, y2: 200 };

async function openPlanWithMeasurement(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('o3d_tips_seen', JSON.stringify(['first-wall', 'first-furniture', 'first-3d', 'first-export', 'first-door']));
    // Record where the two reference notes are painted, to turn plan centimetres into screen pixels.
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, maxWidth) {
      if ((text === 'Map A' || text === 'Map B') && this.canvas.getAttribute('aria-label') === 'Floor plan editor canvas') {
        const p = new DOMPoint(x, y).matrixTransform(this.getTransform()), b = this.canvas.getBoundingClientRect();
        if (text === 'Map B') (window as any).__mapFrame = ((window as any).__mapFrame ?? 0) + 1;
        ((window as any).__map ??= {})[text] = { x: b.x + p.x * b.width / this.canvas.width, y: b.y + p.y * b.height / this.canvas.height, width: b.width };
      }
      if (maxWidth === undefined) return fill.call(this, text, x, y);
      return fill.call(this, text, x, y, maxWidth);
    };
  });
  const plan = JSON.parse(await readFile('tests/fixtures/connected-dimensions.openplan.json', 'utf8'));
  const floor = plan.floors[0];
  floor.doors = []; floor.windows = [];
  floor.measurements = [{ ...measurement }];
  floor.textAnnotations = [
    { id: 'a', text: 'Map A', x: -500, y: -500, fontSize: 10, rotation: 0, color: '#555555' },
    { id: 'b', text: 'Map B', x: 500, y: -500, fontSize: 10, rotation: 0, color: '#555555' },
  ];
  await page.goto('/editor');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import JSON', exact: true }).click();
  await (await chooser).setFiles({ name: 'fine-tune.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)) });
  await expect(page.getByRole('button', { name: plan.name, exact: true })).toBeVisible();
  return floor;
}

/** Fit the plan, then map plan centimetres to screen pixels from where the reference notes are painted. */
async function fitAndMap(page: Page) {
  const frame = await page.evaluate(() => (window as any).__mapFrame ?? 0);
  await page.getByTitle('Zoom to Fit (F)', { exact: true }).first().press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).__mapFrame ?? 0)).toBeGreaterThan(frame);
  // Panel changes can queue a resize after the first fit frame; use the settled transform.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect.poll(() => page.evaluate(() => {
    const m = (window as any).__map, b = document.querySelector('[aria-label="Floor plan editor canvas"]')!.getBoundingClientRect();
    return m?.['Map A']?.width === b.width && m?.['Map B']?.width === b.width;
  })).toBe(true);
  const { origin, zoom } = await page.evaluate(() => {
    const a = (window as any).__map['Map A'], b = (window as any).__map['Map B'];
    return { origin: { x: a.x, y: a.y }, zoom: (b.x - a.x) / 1000 };
  });
  return { zoom, at: (x: number, y: number) => ({ x: origin.x + (x + 500) * zoom, y: origin.y + (y + 500) * zoom }) };
}

async function exported(page: Page) {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON', exact: true }).click();
  return JSON.parse(await readFile((await (await pending).path())!, 'utf8')).floors[0];
}

test('holding Alt drags a measurement end to the pointer instead of the snap step', async ({ page }) => {
  test.setTimeout(90_000);
  await openPlanWithMeasurement(page);
  const { zoom, at } = await fitAndMap(page);
  // Select the measurement by its middle; the end handle only appears once it is selected.
  const middle = at((measurement.x1 + measurement.x2) / 2, measurement.y1);
  await page.mouse.click(middle.x, middle.y);
  // 37 / 13 cm are far from the 25 cm steps the end would otherwise round to, and from every wall.
  const handle = at(measurement.x1, measurement.y1), target = at(237, 213);
  await page.keyboard.down('Alt');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  const saved = (await exported(page)).measurements.find((item: { id: string }) => item.id === 'qa-measure');
  expect(saved).toBeTruthy();
  // Pointer events land on whole pixels, so allow two pixels of rounding.
  expect(Math.abs(saved.x1 - 237)).toBeLessThan(2 / zoom);
  expect(Math.abs(saved.y1 - 213)).toBeLessThan(2 / zoom);
});
