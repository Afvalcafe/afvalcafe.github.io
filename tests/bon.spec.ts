import { expect, test, type Page } from '@playwright/test';

// A synthetic receipt photo: monospace text on white, a bit of grey around it like a table.
async function receiptPng(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const lines = [
      'CAFE DE VLAMING',
      'Voorstraat 12  Delft',
      '18-12-2026  21:42',
      '',
      '2 Bier                7,00',
      '1 Cola                2,80',
      'Friet mayo            4,50',
      'Bitterballen          8,00',
      '',
      'Totaal               22,30',
      'Pin                  22,30',
    ];
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 160 + lines.length * 44;
    const g = c.getContext('2d')!;
    g.fillStyle = '#8a8a8a';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff';
    g.fillRect(60, 40, 780, c.height - 80);
    g.fillStyle = '#111';
    g.font = '30px "Courier New", monospace';
    lines.forEach((l, i) => g.fillText(l, 90, 100 + i * 44));
    return c.toDataURL('image/png');
  });
  return Buffer.from(url.split(',')[1], 'base64');
}

test.describe('bon delen', () => {
  test('foto -> regels -> link -> twee mensen kiezen hun regels', async ({ page, browser, baseURL }) => {
    test.setTimeout(180_000);
    await page.goto('bon.html');
    await page.locator('#gallery').setInputFiles({ name: 'bon.png', mimeType: 'image/png', buffer: await receiptPng(page) });
    await expect(page.locator('#step-crop')).toBeVisible();
    // Four turns bring it back upright; cropping needs its own "done" button and must not dim the other buttons.
    for (let i = 0; i < 4; i++) await page.locator('#rotate').click();
    await page.locator('#crop-start').click();
    await expect(page.locator('.crop-box')).toBeVisible();
    await expect(page.locator('#crop-ok')).toBeVisible();
    await expect(page.locator('#photo-buttons')).toBeHidden();
    await page.locator('#crop-ok').click();
    await expect(page.locator('.crop-box')).toBeHidden();
    await expect(page.locator('#photo-buttons')).toBeVisible();
    await page.locator('#read').click();
    // First the whole photo with boxes around what was read, then the rows.
    await expect(page.locator('#step-boxes')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('#boxes-host canvas')).toBeVisible();
    await page.locator('#boxes-ok').click();
    await expect(page.locator('#step-review')).toBeVisible();
    await expect(page.locator('#bon-total')).toHaveValue('22,30');

    // The whole photo can be opened while editing, with or without the boxes.
    await page.locator('.view-photo').first().click();
    await expect(page.locator('#photo-dialog')).toBeVisible();
    const withBoxes = await page.locator('#dialog-img').getAttribute('src');
    await page.locator('#dialog-boxes').uncheck();
    expect(await page.locator('#dialog-img').getAttribute('src')).not.toBe(withBoxes);
    await page.locator('#dialog-close').click();
    await expect(page.locator('#photo-dialog')).toBeHidden();
    console.log(await page.locator('#timing').textContent());

    const texts = await page.locator('#rows .row-fields input:not(.price)').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    const prices = await page.locator('#rows input.price').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    console.log(JSON.stringify(texts), JSON.stringify(prices));
    expect(await page.locator('#rows .strip').count()).toBeGreaterThanOrEqual(3);
    expect(texts.join(' ')).toMatch(/Bier/i);
    expect(texts.join(' ')).toMatch(/Bitterbal/i);

    // Correct and add a row, so the sum is right whatever the OCR missed.
    await page.locator('#add-row').click();
    const last = page.locator('#rows .row').last();
    await last.locator('input').first().fill('Extra');
    await last.locator('input.price').fill('1,00');
    await page.locator('#title').fill('Café test');
    await page.locator('#service').fill('10');
    await page.locator('#payurl').fill(new URL('agenda.html?betaal', baseURL).href);
    await page.locator('#share').click();
    await expect(page.locator('#step-done')).toBeVisible();
    const link = await page.locator('#link').inputValue();
    expect(link).toMatch(/bon\.html#[A-Za-z0-9_-]{22}$/);

    // Eva ticks two rows and is sent to the payment request.
    const total = await page.locator('#rows .row').count();
    const eva = await page.context().newPage();
    await eva.goto(link);
    await expect(eva.locator('#pay-title')).toHaveText('Café test');
    await expect(eva.locator('#items li')).toHaveCount(total);
    await expect(eva.locator('#photo')).toBeVisible();
    await eva.locator('#name').fill('Eva');
    await eva.locator('#items input').nth(0).check();
    await eva.locator('#items input').nth(1).check();
    await expect(eva.locator('#total')).toContainText('10% service');
    await eva.locator('#save').click();
    await eva.waitForURL(/agenda\.html\?betaal/);

    // Tim sees Eva's rows crossed off and locked; his own pick is saved.
    await eva.goto(link);
    await eva.evaluate(() => localStorage.setItem('afvalcafe-bon-name', 'Tim'));
    await eva.reload();
    await expect(eva.locator('#items li.taken')).toHaveCount(2);
    await expect(eva.locator('#items li.taken input').first()).toBeDisabled();
    await eva.locator('#items li:not(.taken) input').first().check();
    await eva.locator('#save').click();
    await eva.waitForURL(/agenda\.html\?betaal/);
    await eva.goto(link);
    await expect(eva.locator('#items li.taken')).toHaveCount(2); // Tim's own row is his, not "taken"
    await expect(eva.locator('#items input:checked')).toHaveCount(1);
    await eva.close();
    void browser;
  });

  test('onbekende link en ontbrekende naam', async ({ page }) => {
    await page.goto('bon.html#AAAAAAAAAAAAAAAAAAAAAA');
    await expect(page.locator('#pay-error')).toContainText('bestaat niet');
    await page.goto('about:blank');
    await page.goto('bon.html#nonsens');
    await expect(page.locator('#pay-error')).toContainText('klopt niet');
  });
});

test.describe('bingo met gebruikersnaam', () => {
  test('voortgang volgt de naam, ook na wissen van dit apparaat', async ({ page }) => {
    await page.goto('bingo.html?opslag');
    await page.locator('#username').fill('Éva Jansen');
    await page.locator('#who button').click();
    await expect(page.locator('#sync')).toContainText('eva-jansen');
    await page.locator('.cell').nth(3).click();
    await page.locator('.cell').nth(7).click();
    await expect(page.locator('#sync')).toContainText('Opgeslagen voor eva-jansen');

    // "Another device": wipe the local card but keep the (fake) server copy.
    await page.evaluate(() => localStorage.removeItem('afvalcafe-bingo'));
    await page.reload();
    await expect(page.locator('.cell[aria-pressed="true"]')).toHaveCount(2);
    await expect(page.locator('#username')).toHaveValue('eva-jansen');
  });

  test('zonder ?opslag blijft het formulier weg', async ({ page }) => {
    await page.goto('bingo.html');
    await expect(page.locator('#who')).toBeHidden();
  });
});
