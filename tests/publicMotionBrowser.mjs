// Run after seeding the local demo workspace. No live accounts or writes.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.TEST_DEV ? 'http://127.0.0.1:3423' : 'http://127.0.0.1:3422';
const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 820 }, reducedMotion: 'no-preference' });
    const hydrationErrors = [];
    function checkHydration(text) {
        if (/hydrat|server rendered HTML|Minified React error #418/i.test(text)) hydrationErrors.push(text.slice(0, 240));
    }
    page.on('console', message => checkHydration(message.text()));
    page.on('pageerror', error => checkHydration(error.message));
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(45000);
    await page.addInitScript(() => {
        localStorage.setItem('relu_cookie_consent', 'declined');
        window.started = [];
        document.addEventListener('animationstart', event => window.started.push(event.animationName));
    });
    await page.goto(origin + '/');
    const intro = page.locator('.masthead > .intro');
    const graph = page.locator('.masthead > .activation');
    await graph.waitFor();
    const left = await intro.boundingBox();
    const right = await graph.boundingBox();
    assert.ok(left.x + left.width <= right.x && right.y < left.y + left.height, 'desktop split hero');
    assert.equal(await page.locator('.star').count(), 50);
    assert.equal(await page.locator('.shooting-star').count(), 2);
    await page.waitForFunction(() => ['slideUp','twinkle','shooting','draw-ramp'].every(name => window.started.includes(name)));
    const sample = () => page.evaluate(() => ['.star','.shooting-star','.sky-plane'].map(selector =>
        getComputedStyle(document.querySelector(selector)).transform));
    const before = await sample();
    await page.mouse.move(1200, 600);
    await page.waitForFunction(prior => ['.star','.shooting-star','.sky-plane'].every((selector, i) =>
        getComputedStyle(document.querySelector(selector)).transform !== prior[i]), before);
    assert.equal(await page.locator('.club-feed [data-seen]').count(), 0, 'reveals must not mutate link attributes');
    assert.deepEqual(hydrationErrors, []);
    const slider = graph.getByRole('slider');
    for (const [key, value] of [['Home','0.0'], ['End','5.0']]) {
        await slider.press(key);
        assert.equal(await graph.locator('output').textContent(), `f(x) = ${value}`);
    }
    const events = intro.getByRole('link', { name: 'Explore Events' });
    await events.hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.actions .btn')).translate.includes('-3px'));
    await page.evaluate(() => { window.started = []; });
    await events.click();
    await page.waitForURL('**/events');
    await page.waitForFunction(() => window.started.includes('trace'));
    console.log('PASS split hero, animated sky, pointer, graph, CTA and route transition');
    await page.goto(origin + '/privacy');
    await page.locator('.reading section').last().scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('.reading section:last-of-type').getAnimations()
        .some(animation => animation.effect.getKeyframes().some(frame => frame.translate)));
    await page.goto(origin + '/');
    for (const width of [768,390,320]) {
        await page.setViewportSize({ width, height:844 });
        const copy = await intro.boundingBox();
        assert.ok((await graph.boundingBox()).y >= copy.y + copy.height, 'stacked graph');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.getByLabel('Open menu').click();
    await page.getByLabel('Mobile', { exact:true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByLabel('Mobile', { exact:true }).waitFor({ state:'hidden' });
    await page.emulateMedia({ reducedMotion:'reduce' });
    await page.waitForFunction(() => !document.querySelector('.stars').getAnimations({ subtree:true }).length);
    assert.deepEqual(await sample(), ['none','none','none']);
    assert.deepEqual(hydrationErrors, []);
    console.log('PASS hydration, scroll reveal, stacked responsive hero, menu and reduced motion');
} finally {
    await browser.close();
}
