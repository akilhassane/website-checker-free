import { Actor, log } from './local.js';
import { checkPage, normaliseUrl } from './check.js';
import { runAll } from './run.js';

await Actor.init();
try {
    const input = await Actor.getInput();
    const raw = (input.urls ?? []).map((u) => (typeof u === 'string' ? u : u?.url ?? '')).filter((u) => u.trim());
    const urls = new Set();
    const invalid = [];
    for (const r of raw) { const u = normaliseUrl(r); if (u) urls.add(u); else invalid.push(r.trim()); }
    if (!urls.size && !invalid.length) throw new Error('Add at least one web address, for example https://example.com.');
    const FREE_PAGE_LIMIT = 3;
    const skipped = Math.max(0, urls.size - FREE_PAGE_LIMIT);
    for (const u of [...urls].slice(FREE_PAGE_LIMIT)) urls.delete(u);
    if (skipped) log.warning('Free edition: only the first ' + FREE_PAGE_LIMIT + ' pages are checked, ' + skipped + ' skipped.');
    const key = null; // Lighthouse scores are not part of the free edition
    log.info(`${urls.size} pages to check, ${invalid.length} invalid entries. Free edition.`);
    const options = { maxLinks: 5, key };
    const summary = await runAll({
        keys: [...urls], concurrency: 3, unit: 'pages', work: (u) => checkPage(u, options),
        errorRow: (u, e) => ({ inputUrl: u, status: 'failed', error: e.name === 'TimeoutError' ? 'The page did not answer in time.' : (e.cause?.code ?? e.message) }),
        freeRows: invalid.map((u) => ({ inputUrl: u, status: 'invalid', error: 'This is not a valid web address.' })),
    });
    await Actor.setValue('SUMMARY', summary);
    await Actor.exit(summary.message);
} catch (e) {
    await Actor.fail(e.message);
}
