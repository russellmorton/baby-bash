// @ts-check
const { test, expect } = require('@playwright/test');
const path = require('path');

// Set APP_URL to test a deployed copy, e.g. APP_URL=https://baby-bash-azure.vercel.app npm test
const APP = process.env.APP_URL || 'file://' + path.resolve(__dirname, '..', 'index.html');
const PENTATONIC = new Set([0, 2, 4, 7, 9]); // C D E G A

/**
 * Open the app with the spy installed and Google Fonts stubbed out (no network in tests).
 * Halloween (all of October) and Christmas (12 November to 6 January) are off unless asked for, so the tests don't
 * depend on the date. null leaves it to the date and the theme chooser.
 */
async function open(page, { halloween = 0, christmas = 0 } = {}) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.addInitScript({ path: path.join(__dirname, 'spy.js') });
  const q = new URLSearchParams();
  if (halloween !== null) q.set('halloween', halloween);
  if (christmas !== null) q.set('christmas', christmas);
  await page.goto(q.size ? `${APP}?${q}` : APP);
  return errors;
}

/** Real key press so the browser grants user activation (needed for audio and fullscreen). */
async function start(page) {
  await page.keyboard.press('KeyQ');
  await expect(page.locator('#start')).toBeHidden();
  await page.waitForTimeout(200); // let the hello chord's staggered notes fire
}

const spy = (page, expr = 's => s') => page.evaluate(`(${expr})(window.__spy)`);
const noteCount = page => spy(page, 's => s.notes.length');

/** Fire synthetic key events, all in the same tick. */
function mash(page, codes) {
  return page.evaluate(codes => {
    for (const code of codes) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), bubbles: true }));
    }
  }, codes);
}

/**
 * Wait for n animation frames. Bursts fade and shapes move a step per frame, so under load (the whole suite in
 * parallel) a fixed wait in milliseconds can end before they have cleared. 210 frames is 3.5s at 60fps.
 */
function frames(page, n) {
  return page.evaluate(n => new Promise(r => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
}

/** Number of bright pixels on the canvas (the background is ~7% lightness). */
function brightPixels(page, box) {
  return page.evaluate(box => {
    const c = document.getElementById('sky');
    const ctx = c.getContext('2d');
    const s = c.width / innerWidth;
    const { x, y, w, h } = box || { x: 0, y: 0, w: innerWidth, h: innerHeight };
    const d = ctx.getImageData(x * s, y * s, w * s, h * s).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) > 80) n++;
    return n;
  }, box);
}

/** Hue in degrees of a canvas fillStyle such as "rgba(12, 200, 255, 0.9)". */
function hueOf(color) {
  const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function midi(f) { return 69 + 12 * Math.log2(f / 440); }

test.describe('start screen', () => {
  test('loads cleanly and waits for a first touch', async ({ page }) => {
    const errors = await open(page);
    await expect(page.locator('#start')).toBeVisible();
    await expect(page.locator('#start h1')).toHaveText('Baby Bash');
    expect(await spy(page, 's => s.contexts')).toBe(0); // no audio before a gesture
    expect(errors).toEqual([]);
  });

  test('first key press hides the start card and plays a hello chord', async ({ page }) => {
    const errors = await open(page);
    await start(page);
    expect(await spy(page, 's => s.contexts')).toBe(1);
    expect(await noteCount(page)).toBe(3);
    await expect(page.locator('#hint')).toHaveClass(/show/);
    expect(errors).toEqual([]);
  });

  test('a tap also starts it', async ({ page }) => {
    await open(page);
    await page.mouse.click(300, 300);
    await expect(page.locator('#start')).toBeHidden();
  });

  test('GitHub and X links open in a new tab without starting the toy', async ({ page, context }) => {
    await context.route(/github\.com|x\.com/, r => r.fulfill({ status: 200, contentType: 'text/html', body: '' }));
    await open(page);
    const links = page.locator('#start .links a');
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute('href', 'https://github.com/russellmorton/baby-bash');
    await expect(links.nth(1)).toHaveAttribute('href', 'https://x.com/russell_morton');

    for (const via of ['click', 'keyboard']) {
      const popup = page.waitForEvent('popup');
      if (via === 'click') await links.nth(0).click();
      else { await links.nth(1).focus(); await page.keyboard.press('Enter'); }
      await (await popup).close();
      await expect(page.locator('#start')).toBeVisible();
    }
    expect(await spy(page, 's => s.contexts')).toBe(0);
  });
});

test.describe('sound', () => {
  test('every note is in C major pentatonic, whatever is pressed', async ({ page }) => {
    await open(page);
    await start(page);
    const keys = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('').concat(['Enter', 'Space', 'ArrowUp', 'Shift', 'Tab', 'Backspace']);
    for (const k of keys) {
      await page.keyboard.press(k);
      await page.waitForTimeout(15);
    }
    const notes = await spy(page, 's => s.notes');
    expect(notes.length).toBeGreaterThanOrEqual(10); // fast presses hit the 14-voice cap, so not every key sounds
    for (const n of notes) {
      const m = midi(n.freq);
      expect(Math.abs(m - Math.round(m)), `${n.freq}Hz is out of tune`).toBeLessThan(0.01);
      expect(PENTATONIC.has(((Math.round(m) % 12) + 12) % 12), `${n.freq}Hz (midi ${m}) is not pentatonic`).toBe(true);
    }
  });

  test('the same key always makes the same sound', async ({ page }) => {
    await open(page);
    await start(page);
    const sounds = [];
    for (const k of ['KeyG', 'KeyG', 'KeyG']) {
      const before = await noteCount(page);
      await page.keyboard.press(k);
      await page.waitForTimeout(150);
      const n = await spy(page, `s => s.notes[${before}]`);
      sounds.push(`${n.type}@${n.freq}`);
    }
    expect(new Set(sounds).size).toBe(1);
  });

  test('different keys use a variety of notes and instruments', async ({ page }) => {
    await open(page);
    await start(page);
    for (const k of 'qwertyuiopasdfghjkl'.split('')) {
      await page.keyboard.press(k);
      await page.waitForTimeout(140); // longer than the 110ms throttle, so this tests sound choice not pacing
    }
    const notes = await spy(page, 's => s.notes.slice(3)');
    expect(new Set(notes.map(n => n.freq)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(notes.map(n => n.type)).size).toBeGreaterThanOrEqual(3);
  });

  test('Space plays a three-note chord, a letter plays one note', async ({ page }) => {
    await open(page);
    await start(page);
    let before = await noteCount(page);
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    expect((await noteCount(page)) - before).toBe(3);

    before = await noteCount(page);
    await page.keyboard.press('KeyM');
    await page.waitForTimeout(200);
    expect((await noteCount(page)) - before).toBe(1);
  });

  test('holding a key down is throttled instead of firing every repeat', async ({ page }) => {
    await open(page);
    await start(page);
    const before = await noteCount(page);
    await mash(page, Array(25).fill('KeyB'));
    expect((await noteCount(page)) - before).toBe(1);
    await page.waitForTimeout(150);
    await mash(page, ['KeyB']);
    expect((await noteCount(page)) - before).toBe(2);
  });

  test('mashing many keys at once never stacks more than 14 voices', async ({ page }) => {
    await open(page);
    await start(page);
    const codes = [];
    for (let i = 0; i < 26; i++) codes.push('Key' + String.fromCharCode(65 + i));
    for (let i = 0; i < 10; i++) codes.push('Digit' + i);
    await mash(page, codes);
    await page.waitForTimeout(50);
    expect(await spy(page, 's => s.maxAlive')).toBeLessThanOrEqual(14);
  });

  test('voices are freed after notes finish, so sound keeps working', async ({ page }) => {
    await open(page);
    await start(page);
    const codes = [];
    for (let i = 0; i < 26; i++) codes.push('Key' + String.fromCharCode(65 + i));
    await mash(page, codes);
    await page.waitForTimeout(2000); // longest note is 1.5s
    expect(await spy(page, 's => s.alive')).toBe(0);
    const before = await noteCount(page);
    await page.keyboard.press('KeyZ');
    expect((await noteCount(page)) - before).toBe(1);
  });

  test('a two-second keyboard mash stays well below clipping', async ({ page }) => {
    await open(page);
    await start(page);
    const keys = 'asdfjkl;qweruiopzxcvm,./1234 '.split('');
    const end = Date.now() + 2000;
    let i = 0;
    while (Date.now() < end) {
      await page.keyboard.press(keys[i++ % keys.length]);
      await page.waitForTimeout(10);
    }
    await page.waitForTimeout(500);
    const peak = await spy(page, 's => s.peak');
    expect(peak, 'no audio reached the output at all').toBeGreaterThan(0.01);
    expect(peak).toBeLessThan(0.9);
  });
});

test.describe('visuals', () => {
  test('a key press paints a colour burst that then fades away', async ({ page }) => {
    await open(page);
    await start(page);
    await page.waitForTimeout(3500); // let the hello burst clear
    const quiet = await brightPixels(page);
    await page.keyboard.press('KeyK');
    await page.waitForTimeout(150);
    const lit = await brightPixels(page);
    expect(lit).toBeGreaterThan(quiet + 500);
    await page.waitForTimeout(4000);
    expect(await brightPixels(page)).toBeLessThan(lit / 20);
  });

  test('letters and digits are shown big; other keys are not', async ({ page }) => {
    await open(page);
    await start(page);
    await page.keyboard.press('a');
    await page.waitForTimeout(150);
    await page.keyboard.press('7');
    await page.waitForTimeout(150);
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(100);
    const texts = await spy(page, 's => s.texts');
    expect(texts).toContain('A');
    expect(texts).toContain('7');
    expect(texts.some(t => !/^[A-Z0-9]$/.test(t))).toBe(false);
  });

  test('letters get colours from all around the colour wheel', async ({ page }) => {
    await open(page);
    await start(page);
    for (const k of 'abcdefghijklmnopqrstuvwxyz'.split('')) {
      await page.keyboard.press(k);
      await page.waitForTimeout(20);
    }
    const glyphs = await spy(page, 's => s.glyphs');
    expect(glyphs.length).toBe(26);
    const hues = glyphs.map(g => hueOf(g.color));
    const buckets = new Set(hues.map(h => Math.floor(h / 30))); // 12 slices of 30°
    expect(buckets.size, `hues: ${hues.map(Math.round).join(', ')}`).toBeGreaterThanOrEqual(8);
  });

  test('a tap bursts where the finger lands', async ({ page }) => {
    await open(page);
    await start(page);
    await page.waitForTimeout(3500);
    const box = { x: 950, y: 550, w: 120, h: 120 };
    const before = await brightPixels(page, box);
    await page.mouse.click(1010, 610);
    await page.waitForTimeout(60);
    expect(await brightPixels(page, box)).toBeGreaterThan(before + 200);
  });

  test('a burst storm keeps animating smoothly @perf', async ({ page }) => {
    await open(page);
    await start(page);
    for (let r = 0; r < 10; r++) {
      const codes = [];
      for (let i = 0; i < 26; i++) codes.push('Key' + String.fromCharCode(65 + i));
      await mash(page, codes);
      await page.waitForTimeout(120);
    }
    const fps = await page.evaluate(() => new Promise(res => {
      let n = 0; const t0 = performance.now();
      const tick = () => (++n, performance.now() - t0 < 1000 ? requestAnimationFrame(tick) : res(n));
      requestAnimationFrame(tick);
    }));
    expect(fps).toBeGreaterThan(40);
  });
});

/** Press real keys one at a time, spaced past the 110ms per-key throttle. */
async function typeSlowly(page, keys) {
  for (const k of keys) {
    await page.keyboard.press(k);
    await page.waitForTimeout(140);
  }
}

// Consonants only, so no run of these keys can spell one of the words
const NO_WORDS = 'qwrtypsdfghjklzxvbnm'.split('');
const distinctCodes = n => Array.from({ length: n }, (_, i) => 'X' + i);

test.describe('spelling words', () => {
  for (const [word, kind] of [['cat', 'animal'], ['moon', 'picture'], ['mama', 'family'], ['jack', 'name'], ['quinn', 'name'], ['elizabeth', 'name'], ['gunnar', 'name'], ['geri', 'name']]) {
    test(`spelling ${word.toUpperCase()} (${kind}) shows the word`, async ({ page }) => {
      const errors = await open(page);
      await start(page);
      await typeSlowly(page, word.split(''));
      await page.waitForTimeout(300);
      expect(await spy(page, 's => s.texts')).toContain(word.toUpperCase());
      expect(errors).toEqual([]);
    });
  }

  test('a word plays a note for each letter and then a chord', async ({ page }) => {
    await open(page);
    await start(page);
    const before = await noteCount(page);
    await typeSlowly(page, ['c', 'a', 't']);
    await page.waitForTimeout(1200);
    expect((await noteCount(page)) - before).toBeGreaterThanOrEqual(3 + 3 + 3);
  });

  test('a double letter still counts when typed fast', async ({ page }) => {
    await open(page);
    await start(page);
    await mash(page, ['KeyB', 'KeyA', 'KeyL', 'KeyL']);
    await page.waitForTimeout(300);
    expect(await spy(page, 's => s.texts')).toContain('BALL');
  });

  test('letters broken up by a space, or that do not spell a word, show nothing', async ({ page }) => {
    await open(page);
    await start(page);
    await typeSlowly(page, ['c', 'a', 'Space', 't', 'x', 'q', 'z']);
    await page.waitForTimeout(300);
    const texts = await spy(page, 's => s.texts');
    expect(texts.some(t => t.length > 1)).toBe(false);
  });

  test('holding a key down does not spell a word of repeated letters', async ({ page }) => {
    await open(page);
    await start(page);
    await page.evaluate(() => {
      for (const key of ['d', 'o', 'o', 'g']) {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Key' + key.toUpperCase(), key, repeat: key === 'o', bubbles: true }));
      }
    });
    await page.waitForTimeout(300);
    expect((await spy(page, 's => s.texts')).includes('DOG')).toBe(false); // d, o, g = "dog" only if repeats were ignored
  });
});

test.describe('bash milestones', () => {
  test('the 10th bash adds a sparkle; the 9th does not', async ({ page }) => {
    await open(page);
    await start(page);
    await typeSlowly(page, NO_WORDS.slice(0, 8));
    let before = await noteCount(page);
    await page.keyboard.press(NO_WORDS[8]);
    await page.waitForTimeout(300);
    expect((await noteCount(page)) - before).toBe(1);

    before = await noteCount(page);
    await page.keyboard.press(NO_WORDS[9]);
    await page.waitForTimeout(300);
    expect((await noteCount(page)) - before).toBe(1 + 2);
  });

  test('the 25th bash plays a rising run', async ({ page }) => {
    await open(page);
    await start(page);
    await typeSlowly(page, Array.from({ length: 24 }, (_, i) => NO_WORDS[i % NO_WORDS.length]));
    const before = await noteCount(page);
    await page.keyboard.press('KeyV');
    await page.waitForTimeout(1500);
    expect((await noteCount(page)) - before).toBeGreaterThanOrEqual(1 + 5);
  });

  test('the 50th bash floats a big shape up the screen; the 49th does not', async ({ page }) => {
    await open(page);
    await start(page);
    await mash(page, distinctCodes(49));
    await frames(page, 210); // bursts and the 25th-bash sweep have cleared
    const quiet = await brightPixels(page);
    await mash(page, ['X49']);
    await frames(page, 210); // the shape is mid-screen by now
    expect(await brightPixels(page)).toBeGreaterThan(quiet + 3000);
  });

  test('the 100th bash runs the fireworks without errors', async ({ page }) => {
    const errors = await open(page);
    await start(page);
    await mash(page, distinctCodes(100));
    await page.waitForTimeout(2500);
    expect(errors).toEqual([]);
    expect(await brightPixels(page)).toBeGreaterThan(1000);
  });

  test('the welcome burst does not count as a bash', async ({ page }) => {
    await open(page);
    await start(page);
    await typeSlowly(page, NO_WORDS.slice(0, 9)); // 9 presses after the hello: no sparkle yet
    const before = await noteCount(page);
    await page.waitForTimeout(400);
    expect((await noteCount(page)) - before).toBe(0);
  });
});

test.describe('keeping little hands in the app', () => {
  test('keys have their browser default blocked (Tab, F5, Ctrl+R, Backspace)', async ({ page }) => {
    await open(page);
    await start(page);
    await page.evaluate(() => {
      window.__marker = 'still here';
      window.__allowed = [];
      addEventListener('keydown', e => { if (!e.defaultPrevented) window.__allowed.push(e.key); });
    });
    for (const k of ['Tab', 'F5', 'Control+r', 'Backspace', 'Alt+ArrowLeft', 'Control+l']) await page.keyboard.press(k);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__marker)).toBe('still here');
    expect(await page.evaluate(() => window.__allowed)).toEqual([]);
  });

  test('right-click menu and scrolling are blocked', async ({ page }) => {
    await open(page);
    await start(page);
    await page.evaluate(() => {
      window.__menu = null;
      addEventListener('contextmenu', e => { window.__menu = e.defaultPrevented; });
    });
    await page.mouse.click(400, 400, { button: 'right' });
    await page.mouse.wheel(0, 800);
    expect(await page.evaluate(() => window.__menu)).toBe(true);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test('closing the page does not ask for confirmation', async ({ page }) => {
    await open(page);
    await start(page);
    let dialog = null;
    page.once('dialog', d => { dialog = d.type(); d.dismiss(); });
    await page.close({ runBeforeUnload: true });
    expect(dialog).toBeNull();
  });

  test('holding Esc for under a second exits; a quick tap does not', async ({ page }) => {
    await open(page);
    await start(page);
    await page.keyboard.down('Escape');
    await page.waitForTimeout(300);
    await page.keyboard.up('Escape');
    await page.waitForTimeout(800);
    await expect(page.locator('#start')).toBeHidden();

    await page.keyboard.down('Escape');
    await expect(page.locator('#start')).toBeVisible({ timeout: 1000 });
    // Auto-repeat from the still-held Esc, and its release, must not restart the toy
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await page.waitForTimeout(200);
    await expect(page.locator('#start')).toBeVisible();
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);

    await page.keyboard.press('KeyQ');
    await expect(page.locator('#start')).toBeHidden();
  });

  test('on a computer, holding the corner ✕ with the mouse exits', async ({ page }) => {
    await open(page);
    await start(page);
    const exit = page.locator('#exit');
    await expect(exit).toBeVisible();
    const box = await exit.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(page.locator('#start')).toBeVisible({ timeout: 2500 });
    await page.mouse.up();
    await expect(exit).toBeHidden();
  });

  test('on a touch screen, holding the corner ✕ exits; a quick tap does not', async ({ page }) => {
    await open(page);
    const touch = (sel, type) => page.evaluate(([sel, type]) => {
      const el = sel ? document.querySelector(sel) : document.body;
      el.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', clientX: 300, clientY: 300, bubbles: true, cancelable: true }));
    }, [sel, type]);
    const exit = page.locator('#exit');

    await expect(exit).toBeHidden(); // only while playing
    await touch(null, 'pointerdown');
    await expect(exit).toBeVisible();
    await page.waitForTimeout(200); // the hello chord's staggered notes have all started
    const notesBefore = await noteCount(page);
    await touch('#exit', 'pointerdown');
    await page.waitForTimeout(500);
    await touch('#exit', 'pointerup');
    await page.waitForTimeout(1500);
    await expect(page.locator('#start')).toBeHidden();
    expect(await noteCount(page)).toBe(notesBefore); // the button doesn't make a burst

    await touch('#exit', 'pointerdown');
    await expect(page.locator('#start')).toBeVisible({ timeout: 2500 });
    await expect(exit).toBeHidden();
  });

  test('leaving full screen brings back the start card', async ({ page }) => {
    await open(page);
    await start(page);
    const full = await page.evaluate(() => !!document.fullscreenElement);
    test.skip(!full, 'this Chromium build did not enter full screen headless');
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.locator('#start')).toBeVisible();
    await page.keyboard.press('KeyQ');
    await expect(page.locator('#start')).toBeHidden();
  });
});

test.describe('Halloween', () => {
  /** Whether a hue is pumpkin orange, purple or slime green. */
  const spooky = h => (h >= 15 && h <= 42) || (h >= 258 && h <= 300) || (h >= 85 && h <= 130);

  test('is on in October and off the rest of the year', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 9, 31, 18, 0));
    await open(page, { halloween: null });
    await expect(page.locator('#start .boo')).toHaveText('Happy Halloween!');
    await expect(page.locator('#start .boo')).toBeVisible();
    await page.clock.setFixedTime(new Date(2026, 10, 1, 9, 0));
    await page.reload();
    await expect(page.locator('#start .boo')).toBeHidden();
  });

  test('picking Halloween on the start card turns it on without starting the toy, and is remembered', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 4, 12, 10, 0)); // May
    await open(page, { halloween: null, christmas: null });
    const radio = name => page.getByRole('radio', { name });
    await expect(radio('Auto')).toBeChecked();
    await expect(page.locator('#start .boo')).toBeHidden();

    await radio('Halloween').click();
    await expect(radio('Halloween')).toBeChecked();
    await expect(page.locator('#start .boo')).toBeVisible();
    await expect(page.locator('#start')).toBeVisible();
    expect(await spy(page, 's => s.contexts')).toBe(0);

    await page.reload();
    await expect(radio('Halloween')).toBeChecked();
    // the arrow keys move along the chooser, and Enter and Space don't start the toy
    await radio('Halloween').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(radio('Everyday')).toBeChecked();
    await expect(page.locator('#start .boo')).toBeHidden();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect(page.locator('#start')).toBeVisible();

    // and once picked, Halloween words spell out
    await page.keyboard.press('ArrowRight');
    await expect(radio('Halloween')).toBeChecked();
    await page.mouse.click(300, 300);
    await expect(page.locator('#start')).toBeHidden();
    await page.waitForTimeout(200);
    await typeSlowly(page, ['b', 'o', 'o']);
    await page.waitForTimeout(300);
    expect(await spy(page, 's => s.texts')).toContain('BOO');
  });

  test('every letter is orange, purple or green, and each key keeps its colour', async ({ page }) => {
    const errors = await open(page, { halloween: 1 });
    await start(page);
    for (const k of 'abcdefghijklmnopqrstuvwxyz'.split('')) {
      await page.keyboard.press(k);
      await page.waitForTimeout(20);
    }
    await page.waitForTimeout(150); // the last letters are drawn on the next frames
    const glyphs = await spy(page, 's => s.glyphs');
    expect(glyphs.length).toBe(26);
    const hues = glyphs.map(g => hueOf(g.color));
    expect(hues.filter(h => !spooky(h)), `hues: ${hues.map(Math.round).join(', ')}`).toEqual([]);
    expect(new Set(hues.map(h => h < 60 ? 'orange' : h < 200 ? 'green' : 'purple')).size).toBe(3);
    expect(errors).toEqual([]);
  });

  test('BOO, BAT and PUMPKIN spell out with their pictures', async ({ page }) => {
    const errors = await open(page, { halloween: 1 });
    await start(page);
    for (const word of ['boo', 'bat', 'pumpkin']) {
      await typeSlowly(page, word.split(''));
      await page.keyboard.press('Space');
    }
    await page.waitForTimeout(300);
    const texts = await spy(page, 's => s.texts');
    for (const word of ['BOO', 'BAT', 'PUMPKIN']) expect(texts).toContain(word);
    expect(errors).toEqual([]);
  });

  test('Halloween words are just letters the rest of the year', async ({ page }) => {
    await open(page);
    await start(page);
    await typeSlowly(page, ['b', 'o', 'o']);
    await page.waitForTimeout(300);
    expect(await spy(page, 's => s.texts')).not.toContain('BOO');
  });

  test('the 10th bash flings out a ring of jack-o\'-lanterns', async ({ page }) => {
    const errors = await open(page, { halloween: 1 });
    await start(page);
    await typeSlowly(page, NO_WORDS.slice(0, 9));
    await page.waitForTimeout(3500);
    const box = { x: 440, y: 200, w: 400, h: 400 }; // round the middle of the screen
    const quiet = await brightPixels(page, box);
    await page.keyboard.press(NO_WORDS[9]);
    await page.waitForTimeout(400);
    expect(await brightPixels(page, box)).toBeGreaterThan(quiet + 2000);
    expect(errors).toEqual([]);
  });

  test('the 25th bash sends a ghost flying across the screen', async ({ page }) => {
    const errors = await open(page, { halloween: 1 });
    await start(page);
    await typeSlowly(page, Array.from({ length: 24 }, (_, i) => NO_WORDS[i % NO_WORDS.length]));
    await page.waitForTimeout(3500);
    await page.keyboard.press('KeyV');
    await page.waitForTimeout(700); // the ghost is near the middle by now
    const ghostly = await page.evaluate(() => {
      const c = document.getElementById('sky'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 225 && d[i + 1] > 220 && d[i + 2] > 235) n++; // the ghost's pale lilac
      return n;
    });
    expect(ghostly).toBeGreaterThan(2000);
    expect(errors).toEqual([]);
  });

  test('the 100th bash throws pumpkin fireworks and a flock of bats without errors', async ({ page }) => {
    const errors = await open(page, { halloween: 1 });
    await start(page);
    await mash(page, distinctCodes(100));
    await page.waitForTimeout(2500);
    expect(errors).toEqual([]);
    expect(await brightPixels(page)).toBeGreaterThan(1000);
  });

  test('the 50th bash floats a pumpkin up past the moon', async ({ page }) => {
    const errors = await open(page, { halloween: 1 });
    await start(page);
    await mash(page, distinctCodes(49));
    await frames(page, 210);
    const quiet = await brightPixels(page);
    await mash(page, ['X49']);
    await frames(page, 210);
    expect(await brightPixels(page)).toBeGreaterThan(quiet + 3000);
    expect(errors).toEqual([]);
  });
});

test.describe('Christmas', () => {
  /** Whether a hue is red, green or gold. */
  const merry = h => h >= 345 || h <= 12 || (h >= 110 && h <= 150) || (h >= 36 && h <= 60);

  test('is on from 12 November to 6 January and off the rest of the year', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 10, 11, 18, 0));   // Remembrance Day: not yet
    await open(page, { halloween: null, christmas: null });
    await expect(page.locator('#start .merry-tag')).toBeHidden();
    await page.clock.setFixedTime(new Date(2026, 10, 12, 9, 0));
    await page.reload();
    await expect(page.locator('#start .merry-tag')).toHaveText('Merry Christmas!');
    await expect(page.locator('#start .merry-tag')).toBeVisible();
    await page.clock.setFixedTime(new Date(2027, 0, 6, 18, 0));
    await page.reload();
    await expect(page.locator('#start .merry-tag')).toBeVisible();
    await page.clock.setFixedTime(new Date(2027, 0, 7, 9, 0));
    await page.reload();
    await expect(page.locator('#start .merry-tag')).toBeHidden();
  });

  test('picking Christmas turns it on without starting the toy, is remembered, and turns Halloween off', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 9, 20, 10, 0)); // October: Halloween by the date
    await open(page, { halloween: null, christmas: null });
    const radio = name => page.getByRole('radio', { name });
    await expect(radio('Auto')).toBeChecked();
    await expect(page.locator('#start .boo')).toBeVisible();

    await radio('Christmas').click();
    await expect(radio('Christmas')).toBeChecked();
    await expect(radio('Auto')).not.toBeChecked();
    await expect(page.locator('#start .merry-tag')).toBeVisible();
    await expect(page.locator('#start .boo')).toBeHidden();
    await expect(page.locator('#start')).toBeVisible();
    expect(await spy(page, 's => s.contexts')).toBe(0);

    await page.reload();
    await expect(radio('Christmas')).toBeChecked();
    await radio('Auto').click();
    await expect(page.locator('#start .boo')).toBeVisible();
    await expect(page.locator('#start .merry-tag')).toBeHidden();
    await radio('Christmas').click();
    await expect(page.locator('#start')).toBeVisible();

    // and Christmas words spell out
    await page.mouse.click(300, 300);
    await expect(page.locator('#start')).toBeHidden();
    await page.waitForTimeout(200);
    await typeSlowly(page, ['s', 'a', 'n', 't', 'a']);
    await page.waitForTimeout(300);
    expect(await spy(page, 's => s.texts')).toContain('SANTA');
  });

  test('every letter is red, green or gold', async ({ page }) => {
    const errors = await open(page, { christmas: 1 });
    await start(page);
    for (const k of 'abcdefghijklmnopqrstuvwxyz'.split('')) {
      await page.keyboard.press(k);
      await page.waitForTimeout(20);
    }
    await page.waitForTimeout(150);
    const glyphs = await spy(page, 's => s.glyphs');
    expect(glyphs.length).toBe(26);
    const hues = glyphs.map(g => hueOf(g.color));
    expect(hues.filter(h => !merry(h)), `hues: ${hues.map(Math.round).join(', ')}`).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('SANTA, SNOW, GIFT, BELL, DEER and TREE spell out with their pictures', async ({ page }) => {
    const errors = await open(page, { christmas: 1 });
    await start(page);
    for (const word of ['santa', 'snow', 'gift', 'bell', 'deer', 'tree']) {
      await typeSlowly(page, word.split(''));
      await page.keyboard.press('Space');
    }
    await page.waitForTimeout(300);
    const texts = await spy(page, 's => s.texts');
    for (const word of ['SANTA', 'SNOW', 'GIFT', 'BELL', 'DEER', 'TREE']) expect(texts).toContain(word);
    expect(errors).toEqual([]);
  });

  test('Christmas words are just letters the rest of the year', async ({ page }) => {
    await open(page);
    await start(page);
    await typeSlowly(page, ['s', 'a', 'n', 't', 'a']);
    await page.waitForTimeout(300);
    expect(await spy(page, 's => s.texts')).not.toContain('SANTA');
  });

  test('the 10th bash flings out a ring of presents', async ({ page }) => {
    const errors = await open(page, { christmas: 1 });
    await start(page);
    await typeSlowly(page, NO_WORDS.slice(0, 9));
    await page.waitForTimeout(3500);
    const box = { x: 440, y: 200, w: 400, h: 400 };
    const quiet = await brightPixels(page, box);
    await page.keyboard.press(NO_WORDS[9]);
    await page.waitForTimeout(400);
    expect(await brightPixels(page, box)).toBeGreaterThan(quiet + 2000);
    expect(errors).toEqual([]);
  });

  test('the 25th, 50th and 100th bashes run without errors', async ({ page }) => {
    const errors = await open(page, { christmas: 1 });
    await start(page);
    await mash(page, distinctCodes(100));
    await page.waitForTimeout(2500);
    expect(errors).toEqual([]);
    expect(await brightPixels(page)).toBeGreaterThan(1000);
  });
});

test('the Toy Box button is in the top-left corner on the start card, and gone while playing', async ({ page }) => {
  const errors = await open(page);
  const link = page.locator('#toybox');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://toybox-games.vercel.app');
  const box = await link.boundingBox();
  expect(box.x).toBeLessThan(40);
  expect(box.y).toBeLessThan(40);
  const onTop = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('#toybox'),
    [box.x + box.width / 2, box.y + box.height / 2]);
  expect(onTop).toBe(true);
  await start(page);
  await expect(link).toBeHidden();
  expect(errors).toEqual([]);
});
