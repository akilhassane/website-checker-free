// Reads one page the way a browser first receives it and scores speed basics, search basics and page quality.
// This is not Lighthouse. Lighthouse numbers appear only when the user gives their own PageSpeed Insights key.
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import * as cheerio from 'cheerio';

const UA = 'Mozilla/5.0 (compatible; WebsiteQualityChecker/1.0)';
const MAX_BYTES = 5 * 1024 * 1024;

export function normaliseUrl(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return null;
    try {
        const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
        if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || u.username || /\s/.test(text)) return null;
        u.hash = '';
        return u.href;
    } catch { return null; }
}

export function isPublicIp(ip) {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
            || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)));
    }
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return isPublicIp(v.slice(7));
    return net.isIPv6(ip) && !(v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff'));
}

async function request(url, { method = 'GET', timeout = 15000, hops = 5 } = {}) {
    let current = url;
    for (let i = 0; i <= hops; i += 1) {
        const host = new URL(current).hostname.replace(/^\[|\]$/g, '');
        const addresses = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
        if (!addresses.every((a) => isPublicIp(a.address))) throw new Error('This address is not public.');
        const started = performance.now();
        const res = await fetch(current, { method, redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, signal: AbortSignal.timeout(timeout) });
        const firstByteMs = Math.round(performance.now() - started);
        const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
        if (!next) return { res, url: current, redirects: i, firstByteMs, started };
        await res.body?.cancel();
        current = new URL(next, current).href;
        if (!/^https?:/.test(current)) throw new Error('The page redirects to an unsupported address.');
    }
    throw new Error('Too many redirects.');
}

async function readBody(res) {
    const chunks = [];
    let size = 0;
    for await (const c of res.body ?? []) { chunks.push(c); size += c.length; if (size > MAX_BYTES) break; }
    const bytes = Buffer.concat(chunks);
    const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 2048).toString('latin1'))?.[1] ?? 'utf-8';
    let html;
    try { html = new TextDecoder(charset).decode(bytes); } catch { html = bytes.toString('utf8'); }
    return { html, size, cut: size > MAX_BYTES };
}

export function readHtml(html, url) {
    const $ = cheerio.load(html);
    const attr = (sel, name) => $(sel).first().attr(name)?.trim() || null;
    const imgs = $('img').toArray();
    const scripts = $('script[src]').toArray();
    const links = new Set();
    $('a[href]').each((_, el) => { try { const u = new URL($(el).attr('href'), url); u.hash = ''; if (/^https?:/.test(u.protocol) && u.href !== url) links.add(u.href); } catch { /* not a link */ } });
    const robots = `${attr('meta[name="robots" i]', 'content') ?? ''}`;
    const insecure = url.startsWith('https:') ? $('img[src^="http:"],script[src^="http:"],link[rel="stylesheet"][href^="http:"],iframe[src^="http:"]').length : 0;
    const facts = {
        title: $('head title').first().text().replace(/\s+/g, ' ').trim() || null, metaDescription: attr('meta[name="description" i]', 'content'), h1Count: $('h1').length, h1: $('h1').first().text().replace(/\s+/g, ' ').trim() || null,
        canonical: attr('link[rel="canonical"]', 'href'), language: attr('html', 'lang'), viewport: Boolean(attr('meta[name="viewport" i]', 'content')), noindex: /noindex|none/i.test(robots),
        structuredData: $('script[type="application/ld+json"]').length, socialPreview: Boolean(attr('meta[property="og:title"]', 'content') && attr('meta[property="og:image"]', 'content')),
        images: imgs.length, imagesWithoutAlt: imgs.filter((i) => $(i).attr('alt') === undefined).length, imagesWithoutSize: imgs.filter((i) => !($(i).attr('width') && $(i).attr('height'))).length,
        scripts: scripts.length, stylesheets: $('link[rel~="stylesheet"][href]').length, blockingScripts: $('head script[src]').toArray().filter((s) => { const a = $(s).attr(); return !('async' in a) && !('defer' in a) && a.type !== 'module'; }).length, insecureResources: insecure,
    };
    $('script,style,noscript,template').remove();
    const words = $('body').text().split(/\s+/).filter(Boolean).length;
    return { ...facts, words, needsJavaScript: words < 40 && facts.scripts > 0, links: [...links] };
}

async function linkState(url) {
    const ask = async (method) => { const { res } = await request(url, { method, timeout: 8000 }); await res.body?.cancel(); return res.status; };
    try {
        let s = await ask('HEAD');
        if (s >= 400) s = await ask('GET');
        return [404, 410].includes(s) ? 'broken' : s < 400 ? 'ok' : 'unverified';
    } catch (e) { return e.code === 'ENOTFOUND' || e.cause?.code === 'ENOTFOUND' ? 'broken' : 'unverified'; }
}

async function sample(items, n, work) {
    const queue = items.slice(0, n);
    const out = [];
    await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) { const x = queue.shift(); out.push([x, await work(x)]); } }));
    return out;
}

async function exists(url) {
    try { const { res } = await request(url, { timeout: 8000 }); await res.body?.cancel(); return res.status === 200 ? true : [404, 410].includes(res.status) ? false : null; } catch { return null; }
}

export async function pageSpeed(url, key, strategy) {
    const q = new URLSearchParams({ url, strategy, key });
    for (const c of ['performance', 'accessibility', 'best-practices', 'seo']) q.append('category', c);
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: AbortSignal.timeout(90000) });
    const body = await res.json();
    if (!res.ok) throw new Error(`PageSpeed Insights: ${body.error?.message ?? res.status}`);
    const l = body.lighthouseResult;
    const score = (c) => (typeof l.categories[c]?.score === 'number' ? Math.round(l.categories[c].score * 100) : null);
    const ms = (a) => (typeof l.audits[a]?.numericValue === 'number' ? Math.round(l.audits[a].numericValue) : null);
    return { strategy, performance: score('performance'), accessibility: score('accessibility'), bestPractices: score('best-practices'), seo: score('seo'), largestContentfulPaintMs: ms('largest-contentful-paint'), totalBlockingTimeMs: ms('total-blocking-time'), cumulativeLayoutShift: l.audits['cumulative-layout-shift']?.numericValue ?? null, realUserRating: body.loadingExperience?.overall_category ?? null };
}

export function evaluate(p) {
    const groups = { speed: [0, 0], search: [0, 0], quality: [0, 0] };
    const issues = [];
    const skipped = [];
    const check = (group, name, known, weight, part, severity, problem, fix) => {
        if (!known) { skipped.push(name); return; }
        groups[group][0] += weight * part; groups[group][1] += weight;
        if (part < 1) issues.push({ severity, area: group, check: name, problem, fix });
    };
    const step = (v, good, poor) => (v <= good ? 1 : v <= poor ? 0.5 : 0);
    const seen = !p.needsJavaScript;
    const kb = Math.round(p.htmlBytes / 1024);
    check('speed', 'Server response', true, 12, step(p.firstByteMs, 800, 1800), p.firstByteMs > 1800 ? 'high' : 'medium', `The server took ${p.firstByteMs} ms to start answering, measured from our server.`, 'Use page caching or a content delivery network.');
    check('speed', 'Compression', p.htmlBytes > 2048, 8, p.compression ? 1 : 0, 'medium', 'The page is sent without compression.', 'Turn on Brotli or gzip on the server.');
    check('speed', 'HTML size', true, 5, step(kb, 150, 500), 'low', `The HTML alone is ${kb} KB before images and scripts.`, 'Move inline data and styles out of the page.');
    check('speed', 'Blocking scripts', true, 7, step(p.blockingScripts, 0, 3), 'medium', `${p.blockingScripts} scripts in the page head stop it from showing until they load.`, 'Add defer or async to them.');
    check('speed', 'Number of files', true, 5, step(p.scripts + p.stylesheets, 20, 50), 'low', `The page asks for ${p.scripts + p.stylesheets} script and style files.`, 'Remove unused plugins and scripts.');
    check('speed', 'Redirects', true, 3, step(p.redirects, 1, 2), 'low', `${p.redirects} redirects before the page opens.`, 'Link straight to the final address.');
    check('search', 'Indexing', true, 8, p.noindex ? 0 : 1, 'high', 'The page tells search engines not to list it (noindex).', 'Remove noindex if the page should be found.');
    check('search', 'Title', seen || Boolean(p.title), 7, !p.title ? 0 : p.title.length > 70 || p.title.length < 10 ? 0.5 : 1, p.title ? 'low' : 'high', p.title ? `The title has ${p.title.length} characters.` : 'The page has no title.', 'Use a clear title of about 10 to 70 characters.');
    check('search', 'Description', seen || Boolean(p.metaDescription), 5, !p.metaDescription ? 0 : p.metaDescription.length > 200 ? 0.5 : 1, 'medium', p.metaDescription ? `The meta description has ${p.metaDescription.length} characters.` : 'The page has no meta description.', 'Write one or two sentences, up to about 160 characters.');
    check('search', 'Main heading', seen, 4, p.h1Count === 1 ? 1 : p.h1Count > 1 ? 0.5 : 0, 'low', p.h1Count ? `The page has ${p.h1Count} main headings (H1).` : 'The page has no main heading (H1).', 'Use one H1 that says what the page is about.');
    check('search', 'Sitemap', p.sitemap !== null, 3, p.sitemap ? 1 : 0, 'low', 'No sitemap was found at /sitemap.xml or in robots.txt.', 'Publish a sitemap and name it in robots.txt.');
    check('search', 'Social preview', seen || p.socialPreview, 3, p.socialPreview ? 1 : 0, 'low', 'Shared links have no title and image preview.', 'Add og:title and og:image tags.');
    check('quality', 'HTTPS', true, 10, p.url.startsWith('https:') ? 1 : 0, 'high', 'The page is not served over HTTPS.', 'Install a certificate and redirect http:// to https://.');
    check('quality', 'Mobile layout', seen || p.viewport, 7, p.viewport ? 1 : 0, 'high', 'The page has no viewport tag, so phones show it zoomed out.', 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.');
    check('quality', 'Image descriptions', seen && p.images > 0, 5, p.images ? step(p.imagesWithoutAlt / p.images, 0, 0.2) : 1, 'medium', `${p.imagesWithoutAlt} of ${p.images} images have no alt text.`, 'Describe each image. Use an empty alt for decoration.');
    check('quality', 'Page language', true, 3, p.language ? 1 : 0, 'low', 'The page does not say which language it is in.', 'Add lang to the html tag, for example lang="en".');
    check('quality', 'Insecure files', p.url.startsWith('https:'), 3, p.insecureResources ? 0 : 1, 'medium', `${p.insecureResources} files load over http:// on a secure page.`, 'Change their addresses to https://.');
    check('quality', 'Links', p.linksChecked > 0, 6, p.brokenLinks.length ? 0 : 1, 'medium', `${p.brokenLinks.length} of the ${p.linksChecked} links tested are broken.`, 'Fix or remove them. See brokenLinks.');
    const order = { high: 0, medium: 1, low: 2 };
    issues.sort((a, b) => order[a.severity] - order[b.severity]);
    const pct = ([got, max]) => (max ? Math.round((got / max) * 100) : null);
    const total = Object.values(groups).reduce((t, g) => [t[0] + g[0], t[1] + g[1]], [0, 0]);
    return { score: pct(total), speedScore: pct(groups.speed), searchScore: pct(groups.search), qualityScore: pct(groups.quality), issues, skipped };
}

export async function checkPage(inputUrl, { maxLinks = 10, key, strategies = ['mobile'] } = {}) {
    const { res, url, redirects, firstByteMs, started } = await request(inputUrl);
    const type = res.headers.get('content-type') ?? '';
    if (res.status >= 400) { await res.body?.cancel(); return { row: { inputUrl, status: 'failed', httpStatus: res.status, error: `The page answered with error ${res.status}. It may be down or may refuse automated visits.` }, paid: false }; }
    if (!/html/i.test(type)) { await res.body?.cancel(); return { row: { inputUrl, status: 'failed', httpStatus: res.status, error: `This is not a web page (${type || 'no content type'}).` }, paid: false }; }
    const { html, size, cut } = await readBody(res);
    const downloadMs = Math.round(performance.now() - started);
    const { links, ...page } = readHtml(html, url);
    const { origin } = new URL(url);
    const same = links.filter((l) => l.startsWith(`${origin}/`));
    const [states, sitemapFile, robots, ...psi] = await Promise.all([
        sample([...same, ...links.filter((l) => !l.startsWith(`${origin}/`))], maxLinks, linkState), exists(`${origin}/sitemap.xml`),
        request(`${origin}/robots.txt`, { timeout: 8000 }).then(async ({ res: r }) => (r.status === 200 ? (await readBody(r)).html : (await r.body?.cancel(), ''))).catch(() => null),
        ...(key ? strategies.map((s) => pageSpeed(url, key, s).catch((e) => ({ strategy: s, error: e.message.replaceAll(key, '***') }))) : []),
    ]);
    const inRobots = robots === null ? null : /^\s*sitemap:/im.test(robots);
    const tested = states.filter(([, s]) => s !== 'unverified');
    const p = {
        ...page, url, redirects, firstByteMs, htmlBytes: size, compression: res.headers.get('content-encoding'), noindex: page.noindex || /noindex|none/i.test(res.headers.get('x-robots-tag') ?? ''),
        sitemap: sitemapFile || inRobots ? true : sitemapFile === null || inRobots === null ? null : false, linksChecked: tested.length, brokenLinks: tested.filter(([, s]) => s === 'broken').map(([l]) => l),
    };
    const e = evaluate(p);
    return {
        paid: true,
        row: {
            inputUrl, finalUrl: url, status: 'ok', httpStatus: res.status, score: e.score, speedScore: e.speedScore, searchScore: e.searchScore, qualityScore: e.qualityScore, topIssue: e.issues[0]?.problem ?? 'No issues found by these checks.',
            firstByteMs, downloadMs, htmlKb: Math.round(size / 102.4) / 10, htmlCutAt5Mb: cut, compression: p.compression, redirects, ...page, sitemap: p.sitemap, linksChecked: p.linksChecked, linksUnverified: states.length - tested.length, brokenLinks: p.brokenLinks,
            lighthouse: psi, issues: e.issues, checksNotCompleted: e.skipped, checkedAt: new Date().toISOString(),
        },
    };
}
