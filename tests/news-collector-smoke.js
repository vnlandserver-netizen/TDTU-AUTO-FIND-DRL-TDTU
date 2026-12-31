'use strict';

const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const {
  canonicalizeUrl,
  extractSitemapLocations,
  extractSitemapEntries,
  extractLinks,
  parseRobotsTxt,
  isAllowedByRobots,
  extractArticle,
  parseFeed,
  inferCategory,
  fetchText,
  isAllowedUrlScope,
  secureImageUrl,
  discoverSite,
  discoverSiteBatch,
  selectCandidateBatch,
  selectGroupedCandidateBatch,
  limitCandidatesFairly,
  advanceArticleCursors,
  mergeNewsRecords,
  DEFAULT_DISCOVERY
} = require('../api/_lib/news');

(async () => {
  assert.equal(
    canonicalizeUrl('../tin-tuc/bai-viet?utm_source=mail#top', 'https://tdtu.edu.vn/'),
    'https://tdtu.edu.vn/tin-tuc/bai-viet'
  );

  const sitemap = `<?xml version="1.0"?><urlset><url><loc>https://tdtu.edu.vn/tin-tuc/abc</loc><lastmod>2026-12-30</lastmod></url><url><loc>https://tdtu.edu.vn/thong-bao/xyz</loc></url></urlset>`;
  assert.deepEqual(extractSitemapLocations(sitemap), [
    'https://tdtu.edu.vn/tin-tuc/abc',
    'https://tdtu.edu.vn/thong-bao/xyz'
  ]);
  assert.equal(extractSitemapEntries(sitemap)[0].lastmod, '2026-12-30T00:00:00.000Z', 'Sitemap lastmod must be normalized to ISO before lexical comparison.');
  const namespacedSitemap = `<sm:sitemapindex xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9"><sm:sitemap><sm:loc>https://tdtu.edu.vn/sitemap-child.xml</sm:loc><sm:lastmod>2026-12-31T00:00:00+07:00</sm:lastmod></sm:sitemap></sm:sitemapindex>`;
  assert.deepEqual(extractSitemapEntries(namespacedSitemap), [{ url: 'https://tdtu.edu.vn/sitemap-child.xml', lastmod: '2026-12-30T17:00:00.000Z' }], 'Sitemap XML with a namespace prefix must preserve child sitemap URLs and lastmod.');
  assert.equal(DEFAULT_DISCOVERY.maxArticlePagesPerRun, 20);
  assert.equal(DEFAULT_DISCOVERY.maxCandidateUrls, 2000);
  assert.equal(DEFAULT_DISCOVERY.frontPagePriorityCount, 5);
  assert.equal(isAllowedUrlScope('https://user:pass@tdtu.edu.vn/tin-tuc/a', new URL('https://tdtu.edu.vn/')), false);
  assert.equal(secureImageUrl('http://tdtu.edu.vn/image.jpg', 'https://tdtu.edu.vn/'), '');
  assert.equal(secureImageUrl('https://tdtu.edu.vn:8443/image.jpg', 'https://tdtu.edu.vn/'), '');
  assert.equal(secureImageUrl('https://cdn.example/image.jpg', 'https://tdtu.edu.vn/'), 'https://cdn.example/image.jpg');
  assert.equal(extractArticle('<html><head><title><![CDATA[Tiêu đề TDTU trong CDATA có độ dài hợp lệ]]></title></head></html>', 'https://tdtu.edu.vn/tin-tuc/cdata').title, 'Tiêu đề TDTU trong CDATA có độ dài hợp lệ');

  const manyCandidates = Array.from({ length: 45 }, (_, index) => ({
    url: `https://tdtu.edu.vn/tin-tuc/post-${index}`,
    lastmod: `2026-12-${String(31 - Math.floor(index / 2)).padStart(2, '0')}`
  }));
  const firstBatch = selectCandidateBatch(manyCandidates, null, 20, 5);
  const secondBatch = selectCandidateBatch(manyCandidates, firstBatch.at(-1).url, 20, 5);
  assert.equal(firstBatch.length, 20);
  assert.equal(secondBatch.length, 20);
  assert.deepEqual(secondBatch.slice(0, 5).map(item => item.url), manyCandidates.slice(0, 5).map(item => item.url));
  assert.ok(secondBatch.some(item => item.url === manyCandidates[20].url), 'The crawl cursor must advance to older sitemap entries instead of fetching only the first 20 forever.');
  assert.equal(new Set(secondBatch.map(item => item.url)).size, secondBatch.length, 'A batch must not contain duplicate URLs.');

  // Each sitemap keeps its own article cursor even while the crawler rotates to other sitemap files.
  const sitemapOne = Array.from({ length: 12 }, (_, index) => ({
    url: `https://tdtu.edu.vn/tin-tuc/sitemap-one-${index}`,
    lastmod: `2026-12-${String(31 - Math.floor(index / 2)).padStart(2, '0')}`,
    groupKey: 'https://tdtu.edu.vn/sitemap-one.xml'
  }));
  const sitemapTwo = Array.from({ length: 12 }, (_, index) => ({
    url: `https://tdtu.edu.vn/tin-tuc/sitemap-two-${index}`,
    lastmod: `2026-12-${String(31 - Math.floor(index / 2)).padStart(2, '0')}`,
    groupKey: 'https://tdtu.edu.vn/sitemap-two.xml'
  }));
  let articleCursors = {};
  const firstSitemapOneBatch = selectGroupedCandidateBatch(sitemapOne, articleCursors, 4, 1);
  articleCursors = firstSitemapOneBatch.articleCursors;
  assert.equal(articleCursors['https://tdtu.edu.vn/sitemap-one.xml'], undefined, 'Selection alone must not advance checkpoints before article fetch succeeds.');
  articleCursors['https://tdtu.edu.vn/sitemap-one.xml'] = firstSitemapOneBatch.sequentialByGroup['https://tdtu.edu.vn/sitemap-one.xml'].at(-1);
  const sitemapTwoBatch = selectGroupedCandidateBatch(sitemapTwo, articleCursors, 4, 1);
  articleCursors = sitemapTwoBatch.articleCursors;
  assert.equal(articleCursors['https://tdtu.edu.vn/sitemap-one.xml'], 'https://tdtu.edu.vn/tin-tuc/sitemap-one-3', 'Rotating away must preserve the previous sitemap cursor.');
  articleCursors['https://tdtu.edu.vn/sitemap-two.xml'] = sitemapTwoBatch.sequentialByGroup['https://tdtu.edu.vn/sitemap-two.xml'].at(-1);
  const secondSitemapOneBatch = selectGroupedCandidateBatch(sitemapOne, articleCursors, 4, 1);
  assert.ok(secondSitemapOneBatch.selected.some(item => item.url === 'https://tdtu.edu.vn/tin-tuc/sitemap-one-4'), 'Returning to a sitemap must continue from its own cursor rather than restart at the first article.');
  assert.ok(secondSitemapOneBatch.selected.some(item => item.url === 'https://tdtu.edu.vn/tin-tuc/sitemap-one-6'), 'Per-sitemap cursor must keep progressing across repeated rotations.');

  // Fair scheduling: 4 active sources must all receive sequential progress;
  // the newest-first window may consume at most half the per-run article budget.
  const fairCandidates = Array.from({ length: 32 }, (_, index) => ({
    url: `https://tdtu.edu.vn/tin-tuc/fair-${index}`,
    lastmod: `2026-12-${String(31 - Math.floor(index / 2)).padStart(2, '0')}`,
    groupKey: `https://tdtu.edu.vn/sitemap-fair-${Math.floor(index / 8) + 1}.xml`
  }));
  const saturatedCandidates = [
    ...Array.from({ length: 2500 }, (_, index) => ({ url: `https://tdtu.edu.vn/tin-tuc/bulk-${index}`, lastmod: `2026-12-${String(31 - Math.floor(index / 80)).padStart(2, '0')}`, groupKey: 'https://tdtu.edu.vn/sitemap-bulk.xml' })),
    ...Array.from({ length: 8 }, (_, index) => ({ url: `https://tdtu.edu.vn/tin-tuc/small-a-${index}`, lastmod: `2026-11-${String(30 - index).padStart(2, '0')}`, groupKey: 'https://tdtu.edu.vn/sitemap-small-a.xml' })),
    ...Array.from({ length: 8 }, (_, index) => ({ url: `https://tdtu.edu.vn/tin-tuc/small-b-${index}`, lastmod: `2026-10-${String(30 - index).padStart(2, '0')}`, groupKey: 'https://tdtu.edu.vn/sitemap-small-b.xml' }))
  ];
  const boundedFairCandidates = limitCandidatesFairly(saturatedCandidates, 2000, 'https://tdtu.edu.vn/sitemap-bulk.xml');
  assert.equal(boundedFairCandidates.length, 2000);
  assert.ok(boundedFairCandidates.some(item => item.groupKey.endsWith('small-a.xml')), 'Candidate-pool cap must not discard small sources behind one huge sitemap.');
  assert.ok(boundedFairCandidates.some(item => item.groupKey.endsWith('small-b.xml')), 'Candidate-pool cap must retain every active source fairly.');
  assert.ok(boundedFairCandidates.filter(item => item.groupKey.endsWith('bulk.xml')).length > 1900, 'Unused budget must flow back to large sources after smaller sources are exhausted.');

  const fairBatch = selectGroupedCandidateBatch(fairCandidates, {}, 20, 5, null);
  assert.equal(fairBatch.selected.length, 20);
  const fairCounts = new Map();
  for (const item of fairBatch.selected) fairCounts.set(item.groupKey, (fairCounts.get(item.groupKey) || 0) + 1);
  assert.equal(fairCounts.size, 4, 'Every active sitemap must receive a share of the bounded run.');
  assert.deepEqual([...fairCounts.values()].sort((a, b) => a - b), [5, 5, 5, 5], 'Priority refresh and sequential crawl must be balanced across sources.');
  assert.ok(fairBatch.selected.some(item => item.sequential), 'The scheduler must reserve budget for sequential progress.');
  const failedCursor = advanceArticleCursors({}, { 'https://tdtu.edu.vn/sitemap.xml': ['https://tdtu.edu.vn/tin-tuc/a', 'https://tdtu.edu.vn/tin-tuc/b', 'https://tdtu.edu.vn/tin-tuc/c'] }, new Set(['https://tdtu.edu.vn/tin-tuc/a', 'https://tdtu.edu.vn/tin-tuc/c']));
  assert.equal(failedCursor['https://tdtu.edu.vn/sitemap.xml'], 'https://tdtu.edu.vn/tin-tuc/a', 'A later parallel success must not move the cursor past an earlier failure.');
  const oldCursor = 'https://tdtu.edu.vn/tin-tuc/old';
  const unchangedFailedCursor = advanceArticleCursors({ 'https://tdtu.edu.vn/sitemap.xml': oldCursor }, { 'https://tdtu.edu.vn/sitemap.xml': ['https://tdtu.edu.vn/tin-tuc/retry'] }, new Set());
  assert.equal(unchangedFailedCursor['https://tdtu.edu.vn/sitemap.xml'], oldCursor, 'A failed first sequential item must preserve the previously committed checkpoint.');
  const cursorMap = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`https://tdtu.edu.vn/sitemap-${index}.xml`, `https://tdtu.edu.vn/tin-tuc/${index}`]));
  const movedCursorMap = advanceArticleCursors(cursorMap, { 'https://tdtu.edu.vn/sitemap-0.xml': ['https://tdtu.edu.vn/tin-tuc/0-new'] }, new Set(['https://tdtu.edu.vn/tin-tuc/0-new']));
  assert.equal(Object.keys(movedCursorMap).length, 1000);
  assert.equal(movedCursorMap['https://tdtu.edu.vn/sitemap-0.xml'], 'https://tdtu.edu.vn/tin-tuc/0-new');
  assert.equal(movedCursorMap['https://tdtu.edu.vn/sitemap-1.xml'], 'https://tdtu.edu.vn/tin-tuc/1');
  assert.ok(fairBatch.sequentialByGroup && Object.values(fairBatch.sequentialByGroup).every(Array.isArray));

  // A one-item batch rotates the source starting point after the previously served source.
  const oneGroupBatch = selectGroupedCandidateBatch(fairCandidates, {}, 1, 5, null);
  const nextOneGroupBatch = selectGroupedCandidateBatch(fairCandidates, {}, 1, 5, oneGroupBatch.nextGroupCursorUrl);
  assert.notEqual(oneGroupBatch.selected[0].groupKey, nextOneGroupBatch.selected[0].groupKey, 'A small budget must not permanently favor the first source.');

  const manySourceCandidates = Array.from({ length: 21 * 8 }, (_, index) => ({
    url: `https://tdtu.edu.vn/tin-tuc/many-${index}`,
    lastmod: `2026-12-${String(31 - Math.floor(index / 2) % 28).padStart(2, '0')}`,
    groupKey: `https://tdtu.edu.vn/sitemap-many-${Math.floor(index / 8) + 1}.xml`
  }));
  const manySourceFirst = selectGroupedCandidateBatch(manySourceCandidates, {}, 20, 5, null);
  const manySourceSecond = selectGroupedCandidateBatch(manySourceCandidates, {}, 20, 5, manySourceFirst.nextGroupCursorUrl);
  assert.ok(manySourceSecond.selected.some(item => item.groupKey === 'https://tdtu.edu.vn/sitemap-many-21.xml'), 'Sources beyond the first run budget must be reached on the next run.');

  const mergedRecords = mergeNewsRecords([
    { url: 'https://tdtu.edu.vn/tin-tuc/merge', title: 'Tiêu đề RSS', description: '', image_url: null, date: null, published_at: null, category: 'news' },
    { url: 'https://tdtu.edu.vn/tin-tuc/merge?utm_source=test', title: 'Tiêu đề bài viết HTML đầy đủ hơn', description: 'Mô tả chi tiết từ trang bài viết chính thức.', image_url: 'https://tdtu.edu.vn/images/cover.jpg', date: '2026-12-30', published_at: '2026-12-29T17:00:00.000Z', category: 'notice' }
  ]);
  assert.equal(mergedRecords.length, 1, 'Canonical duplicate URLs must merge into one record.');
  assert.equal(mergedRecords[0].title, 'Tiêu đề bài viết HTML đầy đủ hơn');
  assert.ok(mergedRecords[0].description.length > 0);
  assert.equal(mergedRecords[0].image_url, 'https://tdtu.edu.vn/images/cover.jpg');
  assert.equal(mergedRecords[0].date, '2026-12-30');
  assert.equal(mergedRecords[0].category, 'notice');

  const listing = `<html><body>
    <a href="/tin-tuc/hoi-thao-ai">Hội thảo trí tuệ nhân tạo dành cho sinh viên</a>
    <a href="https://outside.example/tin-tuc/abc">Tin ngoài trường không được đưa vào</a>
    <a href="/node/452">Thông báo về lịch thi học kỳ sắp tới</a>
    <a href="/login">Đăng nhập</a>
  </body></html>`;
  assert.deepEqual(extractLinks(listing, 'https://tdtu.edu.vn/', 'tdtu.edu.vn'), [
    { url: 'https://tdtu.edu.vn/tin-tuc/hoi-thao-ai', label: 'Hội thảo trí tuệ nhân tạo dành cho sinh viên' },
    { url: 'https://tdtu.edu.vn/node/452', label: 'Thông báo về lịch thi học kỳ sắp tới' }
  ]);

  const articleHtml = `<!doctype html><html><head>
    <meta property="og:title" content="Thông báo đăng ký học bổng sinh viên năm học mới">
    <meta property="og:description" content="Thông tin và thời hạn đăng ký học bổng.">
    <meta property="og:image" content="/sites/default/files/scholarship.jpg">
    <meta property="article:published_time" content="2026-12-20T00:30:00+07:00">
    <link rel="canonical" href="/thong-bao/hoc-bong">
  </head><body><h1>Tiêu đề dự phòng</h1></body></html>`;
  const article = extractArticle(articleHtml, 'https://tdtu.edu.vn/thong-bao/hoc-bong', 'TDTU');
  assert.equal(article.title, 'Thông báo đăng ký học bổng sinh viên năm học mới');
  assert.equal(article.category, 'notice');
  assert.equal(article.url, 'https://tdtu.edu.vn/thong-bao/hoc-bong');
  assert.equal(article.image_url, 'https://tdtu.edu.vn/sites/default/files/scholarship.jpg');
  assert.equal(article.date, '2026-12-20', 'Published date must use Vietnam local date, not UTC date.');
  const reorderedAttributes = extractArticle('<html><head><meta content="Tiêu đề metadata đảo thuộc tính đủ dài cho TDTU" property="og:title"><meta content="Mô tả đảo thuộc tính" name="description"><link href="/tin-tuc/attribute-order" rel="canonical"><time datetime="2026-12-30T08:00:00+07:00"></time></head></html>', 'https://tdtu.edu.vn/tin-tuc/attribute-order');
  assert.equal(reorderedAttributes.title, 'Tiêu đề metadata đảo thuộc tính đủ dài cho TDTU', 'Meta content must be read even when it appears before property/name.');
  assert.equal(reorderedAttributes.description, 'Mô tả đảo thuộc tính');
  assert.equal(reorderedAttributes.url, 'https://tdtu.edu.vn/tin-tuc/attribute-order', 'Canonical href must be read even when it appears before rel.');
  assert.equal(reorderedAttributes.date, '2026-12-30', 'Unquoted-independent datetime parsing must preserve the source date.');
  assert.equal(inferCategory('https://tdtu.edu.vn/tin-tuc/bai-viet', 'Thông báo học bổng'), 'notice');
  assert.equal(inferCategory('https://tdtu.edu.vn/tin-tuc/bai-viet', 'Hoạt động tình nguyện'), 'activity');

  const noDate = extractArticle('<html><head><title>Bài viết chưa có ngày đăng</title></head><body><h1>Bài viết chưa có ngày đăng</h1></body></html>', 'https://tdtu.edu.vn/tin-tuc/chua-co-ngay', 'TDTU');
  assert.equal(noDate.published_at, null, 'Missing source date must not be presented as a known publication timestamp.');
  assert.equal(noDate.date, null, 'An unknown publication date must remain unknown instead of being replaced by the crawl date.');

  const feed = `<rss><channel><item><title><![CDATA[TDTU tổ chức ngày hội việc làm]]></title><link>https://tdtu.edu.vn/su-kien/ngay-hoi-viec-lam</link><description>Kết nối sinh viên và doanh nghiệp.</description><pubDate>Sun, 20 Dec 2026 08:00:00 +0700</pubDate></item></channel></rss>`;
  const feedItems = parseFeed(feed, 'https://tdtu.edu.vn/feed.xml', 'TDTU');
  assert.equal(feedItems.length, 1);
  assert.equal(feedItems[0].category, 'activity');
  assert.equal(inferCategory('/thong-bao/lich-thi', ''), 'notice');

  const atom = `<feed><entry><title>Bài Atom chính thức</title><link rel="self" href="https://tdtu.edu.vn/feed.atom"/><link rel="alternate" href="https://tdtu.edu.vn/tin-tuc/atom-post"/><updated>2026-12-20T08:00:00+07:00</updated></entry></feed>`;
  assert.equal(parseFeed(atom, 'https://tdtu.edu.vn/feed.atom', 'TDTU')[0].url, 'https://tdtu.edu.vn/tin-tuc/atom-post');
  const namespacedAtom = `<atom:feed><atom:entry><atom:title>TDTU tổ chức hội thảo khoa học</atom:title><atom:link href="https://tdtu.edu.vn/su-kien/namespace-atom" rel="alternate"/><atom:published>2026-12-30T08:00:00+07:00</atom:published><atom:summary>Nội dung từ Atom có namespace.</atom:summary></atom:entry></atom:feed>`;
  const namespacedAtomItems = parseFeed(namespacedAtom, 'https://tdtu.edu.vn/feed.atom', 'TDTU');
  assert.equal(namespacedAtomItems.length, 1, 'Atom feeds with explicit namespace prefixes must be parsed.');
  assert.equal(namespacedAtomItems[0].url, 'https://tdtu.edu.vn/su-kien/namespace-atom');
  assert.equal(namespacedAtomItems[0].description, 'Nội dung từ Atom có namespace.');

  const robots = parseRobotsTxt(`User-agent: *\nDisallow: /private/\nAllow: /private/public/\nSitemap: https://tdtu.edu.vn/sitemap.xml`);
  assert.equal(robots.sitemaps[0], 'https://tdtu.edu.vn/sitemap.xml');
  assert.equal(isAllowedByRobots('https://tdtu.edu.vn/private/file', robots.rules), false);
  assert.equal(isAllowedByRobots('https://tdtu.edu.vn/private/public/page', robots.rules), true);
  assert.equal(isAllowedByRobots('https://tdtu.edu.vn/tin-tuc/page', robots.rules), true);

  let robotsUnavailable = false;
  const server = createServer((req, res) => {
    if (req.url === '/redirect-external') {
      res.writeHead(302, { Location: 'https://outside.example/redirected' });
      return res.end();
    }
    if (req.url === '/redirect-port') {
      res.writeHead(302, { Location: 'http://127.0.0.1:1/redirected' });
      return res.end();
    }
    if (req.url === '/robots.txt') {
      if (robotsUnavailable) { res.writeHead(503, { 'Content-Type': 'text/plain' }); return res.end('temporarily unavailable'); }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\nSitemap: /sitemap.xml');
    }
    if (req.url === '/robots-fail.txt') {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      return res.end('temporarily unavailable');
    }
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(`<urlset><url><loc>http://127.0.0.1:${server.address().port}/tin-tuc/bai-1</loc><lastmod>2026-12-30</lastmod></url><url><loc>https://outside.example/tin-tuc/external</loc></url></urlset>`);
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body><a href="/tin-tuc/bai-2">Bài tin TDTU thứ hai có tiêu đề</a></body></html>`);
    }
    if (req.url === '/feed.xml') {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
      return res.end(`<rss><channel><item><title>Tin RSS trong host</title><link>http://127.0.0.1:${server.address().port}/tin-tuc/rss-valid</link><pubDate>Wed, 30 Dec 2026 10:00:00 +0700</pubDate></item><item><title>Tin RSS ngoài host</title><link>https://outside.example/tin-tuc/rss-external</link></item></channel></rss>`);
    }
    if (req.url.startsWith('/tin-tuc/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<html><head><meta property="og:title" content="Tin TDTU ${req.url.slice(1)} có tiêu đề đủ dài"><meta property="article:published_time" content="2026-12-30T10:00:00+07:00"></head><body><h1>Tin TDTU có tiêu đề đủ dài</h1></body></html>`);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    await assert.rejects(fetchText(`${origin}/redirect-external`, 2000, '127.0.0.1'), /redirect ra ngoài origin/);
    await assert.rejects(fetchText(`${origin}/redirect-port`, 2000, new URL(origin)), /redirect ra ngoài origin/);
    await assert.rejects(fetchText(`${origin}/robots-fail.txt`, 2000, '127.0.0.1'), /HTTP 503/);

    const discovered = await discoverSite(origin, [], {
      maxSitemapFiles: 2,
      maxListingPages: 2,
      maxArticlePagesPerRun: 10,
      articleConcurrency: 2,
      requestTimeoutMs: 2000,
      maxResponseBytes: 1024 * 1024,
      maxRedirects: 2
    });
    assert.deepEqual(discovered.map(post => post.url).sort(), [
      `${origin}/tin-tuc/bai-1`,
      `${origin}/tin-tuc/bai-2`,
      `${origin}/tin-tuc/rss-valid`
    ]);
    assert.ok(discovered.every(post => new URL(post.url).hostname === '127.0.0.1'));

    robotsUnavailable = true;
    await assert.rejects(discoverSite(origin, [], { requestTimeoutMs: 1000 }), /dừng crawl an toàn/);
    robotsUnavailable = false;

    await assert.rejects(fetchText(`${origin}/sitemap.xml`, 2000, '127.0.0.1', { maxResponseBytes: 32 }), /vượt giới hạn/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }


  // A large sitemap index must rotate through child sitemaps across Cron runs.
  const sitemapIndexServer = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\nSitemap: /sitemap.xml');
    }
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(`<sitemapindex>${[1, 2, 3].map(n => `<sitemap><loc>http://127.0.0.1:${sitemapIndexServer.address().port}/sitemap-child-${n}.xml</loc></sitemap>`).join('')}</sitemapindex>`);
    }
    const child = req.url.match(/^\/sitemap-child-(\d+)\.xml$/);
    if (child) {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      const port = sitemapIndexServer.address().port;
      const entries = Array.from({ length: 8 }, (_, index) => `<url><loc>http://127.0.0.1:${port}/tin-tuc/child-${child[1]}-${index}</loc><lastmod>2026-12-${String(20 + Number(child[1])).padStart(2, '0')}</lastmod></url>`).join('');
      return res.end(`<urlset>${entries}</urlset>`);
    }
    if (/^\/tin-tuc\/child-\d+-\d+$/.test(req.url)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<html><head><meta property="og:title" content="Bài viết TDTU kiểm thử ${req.url.slice(1)} có tiêu đề đủ dài"><meta property="article:published_time" content="2026-12-30T08:00:00+07:00"></head><body></body></html>`);
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<html><head><title>TDTU sitemap index test</title></head><body></body></html>');
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
  await new Promise(resolve => sitemapIndexServer.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${sitemapIndexServer.address().port}`;
    const options = { maxSitemapFiles: 2, maxListingPages: 1, maxArticlePagesPerRun: 0, requestTimeoutMs: 1500, maxResponseBytes: 1024 * 1024 };
    const first = await discoverSiteBatch(origin, [], options);
    assert.equal(first.candidateCount, 8);
    assert.equal(new URL(first.nextSitemapCursor).pathname, '/sitemap-child-1.xml');
    const second = await discoverSiteBatch(origin, [], { ...options, sitemapCursorUrl: first.nextSitemapCursor });
    assert.equal(second.candidateCount, 8);
    assert.equal(new URL(second.nextSitemapCursor).pathname, '/sitemap-child-2.xml');
    const third = await discoverSiteBatch(origin, [], { ...options, sitemapCursorUrl: second.nextSitemapCursor });
    assert.equal(third.candidateCount, 8);
    assert.equal(new URL(third.nextSitemapCursor).pathname, '/sitemap-child-3.xml');

    // The end-to-end crawler must retain article progress independently for each child sitemap.
    const articleOptions = { maxSitemapFiles: 2, maxListingPages: 1, maxArticlePagesPerRun: 3, frontPagePriorityCount: 1, requestTimeoutMs: 1500, maxResponseBytes: 1024 * 1024 };
    const articleRunOne = await discoverSiteBatch(origin, [], articleOptions);
    const articleRunTwo = await discoverSiteBatch(origin, [], { ...articleOptions, sitemapCursorUrl: articleRunOne.nextSitemapCursor, articleCursors: articleRunOne.nextArticleCursors });
    const articleRunThree = await discoverSiteBatch(origin, [], { ...articleOptions, sitemapCursorUrl: articleRunTwo.nextSitemapCursor, articleCursors: articleRunTwo.nextArticleCursors });
    const articleRunFour = await discoverSiteBatch(origin, [], { ...articleOptions, sitemapCursorUrl: articleRunThree.nextSitemapCursor, articleCursors: articleRunThree.nextArticleCursors });
    assert.equal(new URL(articleRunOne.nextSitemapCursor).pathname, '/sitemap-child-1.xml');
    assert.equal(new URL(articleRunTwo.nextSitemapCursor).pathname, '/sitemap-child-2.xml');
    assert.equal(new URL(articleRunThree.nextSitemapCursor).pathname, '/sitemap-child-3.xml');
    assert.equal(new URL(articleRunFour.nextSitemapCursor).pathname, '/sitemap-child-1.xml');
    assert.equal(new URL(articleRunFour.nextArticleCursors[articleRunOne.nextSitemapCursor]).pathname, '/tin-tuc/child-1-5', 'Returning to a previously visited child sitemap must continue beyond the first batch of article URLs.');
    assert.ok(articleRunFour.posts.some(post => post.url.endsWith('/child-1-4') || post.url.endsWith('/child-1-5')));
  } finally {
    await new Promise(resolve => sitemapIndexServer.close(resolve));
  }

  // A repeatedly failing child sitemap must not starve later child sitemaps.
  let failChildOne = true;
  const sitemapFailureServer = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\nSitemap: /sitemap.xml');
    }
    if (req.url === '/sitemap.xml') {
      const port = sitemapFailureServer.address().port;
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(`<sitemapindex>${[1, 2, 3].map(n => `<sitemap><loc>http://127.0.0.1:${port}/sitemap-child-${n}.xml</loc></sitemap>`).join('')}</sitemapindex>`);
    }
    const child = req.url.match(/^\/sitemap-child-(\d+)\.xml$/);
    if (child) {
      if (Number(child[1]) === 1 && failChildOne) {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        return res.end('temporary sitemap failure');
      }
      const port = sitemapFailureServer.address().port;
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(`<urlset><url><loc>http://127.0.0.1:${port}/tin-tuc/child-${child[1]}</loc></url></urlset>`);
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><head><title>TDTU sitemap failure test</title></head></html>');
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise(resolve => sitemapFailureServer.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${sitemapFailureServer.address().port}`;
    const options = { maxSitemapFiles: 2, maxListingPages: 1, maxArticlePagesPerRun: 0, requestTimeoutMs: 1000, maxResponseBytes: 1024 * 1024 };
    const failedChild = await discoverSiteBatch(origin, [], options);
    assert.equal(new URL(failedChild.nextSitemapCursor).pathname, '/sitemap-child-1.xml', 'A failed child sitemap must be checkpointed as attempted so the index can rotate.');
    assert.equal(failedChild.sourceFailureCount, 1, 'Transient sitemap failures must be visible to monitoring.');
    const nextChild = await discoverSiteBatch(origin, [], { ...options, sitemapCursorUrl: failedChild.nextSitemapCursor });
    assert.equal(nextChild.candidateCount, 1, 'A child sitemap after the failing child must still be read on the next run.');
    assert.equal(new URL(nextChild.nextSitemapCursor).pathname, '/sitemap-child-2.xml');
    failChildOne = false;
    const wrapped = await discoverSiteBatch(origin, [], { ...options, sitemapCursorUrl: nextChild.nextSitemapCursor });
    assert.equal(new URL(wrapped.nextSitemapCursor).pathname, '/sitemap-child-3.xml');
    const retriedFailure = await discoverSiteBatch(origin, [], { ...options, sitemapCursorUrl: wrapped.nextSitemapCursor });
    assert.equal(retriedFailure.candidateCount, 1, 'The failed sitemap must be revisited after the rest of the index has had a turn.');
  } finally {
    await new Promise(resolve => sitemapFailureServer.close(resolve));
  }

  // A transient article error must not be passed by the persisted cursor.
  let failOneArticle = true;
  const retryServer = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\nSitemap: /sitemap.xml');
    }
    if (req.url === '/sitemap.xml') {
      const port = retryServer.address().port;
      const entries = Array.from({ length: 6 }, (_, index) => `<url><loc>http://127.0.0.1:${port}/tin-tuc/retry-${index}</loc><lastmod>2026-12-${String(31 - index).padStart(2, '0')}</lastmod></url>`).join('');
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(`<urlset>${entries}</urlset>`);
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<html><head><title>TDTU Retry Test</title></head><body></body></html>');
    }
    const article = req.url.match(/^\/tin-tuc\/retry-(\d+)$/);
    if (article) {
      if (Number(article[1]) === 1 && failOneArticle) {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        return res.end('temporary article failure');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<html><head><meta property="og:title" content="Bài viết TDTU retry ${article[1]} có tiêu đề đủ dài để kiểm thử"><meta property="article:published_time" content="2026-12-30T08:00:00+07:00"></head><body></body></html>`);
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise(resolve => retryServer.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${retryServer.address().port}`;
    const retryOptions = { maxSitemapFiles: 1, maxListingPages: 1, maxArticlePagesPerRun: 3, frontPagePriorityCount: 1, requestTimeoutMs: 1500, maxResponseBytes: 1024 * 1024 };
    const failedArticleRun = await discoverSiteBatch(origin, [], retryOptions);
    assert.equal(failedArticleRun.attemptedArticleCount, 3);
    assert.equal(failedArticleRun.nextArticleCursors[`${origin}/sitemap.xml`], `${origin}/tin-tuc/retry-2`, 'A durable retry record allows the sitemap cursor to progress instead of blocking behind one failed page.');
    assert.ok(failedArticleRun.failedArticles.some(item => item.url.endsWith('/retry-1') && item.retryable), 'Transient article failures must be returned for durable retry enqueue.');
    assert.ok(!failedArticleRun.posts.some(post => post.url.endsWith('/retry-1')));

    failOneArticle = false;
    const retrySuccessRun = await discoverSiteBatch(origin, [], {
      ...retryOptions,
      articleCursors: failedArticleRun.nextArticleCursors,
      groupCursorUrl: failedArticleRun.nextGroupCursorUrl,
      retryItems: [{ url: `${origin}/tin-tuc/retry-1`, source_group: `${origin}/sitemap.xml`, attempt_count: 1 }]
    });
    assert.ok(retrySuccessRun.posts.some(post => post.url.endsWith('/retry-1')), 'The next crawl must retry the article that previously failed.');
    assert.ok(retrySuccessRun.successfulArticleUrls.includes(`${origin}/tin-tuc/retry-1`), 'A due retry is attempted ahead of normal sitemap candidates.');
  } finally {
    await new Promise(resolve => retryServer.close(resolve));
  }

  const originalFetch = global.fetch;
  try {
    global.fetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': 'text/plain' }),
      body: null,
      text: async () => '0123456789abcdef'
    });
    await assert.rejects(
      fetchText('https://tdtu.edu.vn/large.txt', 1000, 'tdtu.edu.vn', { maxResponseBytes: 8 }),
      /vượt giới hạn/,
      'The non-streaming response path must enforce the same maximum-body limit.'
    );
  } finally {
    global.fetch = originalFetch;
  }


  // Direct sitemap declarations in robots.txt must rotate even when the primary
  // /sitemap.xml endpoint is absent and the per-run file cap is small.
  const directSitemapHits = [];
  const directSitemapServer = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      const port = directSitemapServer.address().port;
      const sitemaps = Array.from({ length: 7 }, (_, index) => `Sitemap: http://127.0.0.1:${port}/direct-sitemap-${index + 1}.xml`).join('\n');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`User-agent: *\nAllow: /\n${sitemaps}`);
    }
    const direct = req.url.match(/^\/direct-sitemap-(\d+)\.xml$/);
    if (direct) {
      directSitemapHits.push(Number(direct[1]));
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end('<urlset></urlset>');
    }
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end('<urlset></urlset>');
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><head><title>TDTU direct sitemap test</title></head></html>');
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise(resolve => directSitemapServer.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${directSitemapServer.address().port}`;
    const options = {
      maxSitemapFiles: 3, maxListingPages: 0, maxArticlePagesPerRun: 0, maxCandidateUrls: 0,
      requestTimeoutMs: 1000, maxResponseBytes: 1024 * 1024, executionBudgetMs: 5000
    };
    let cursor = null;
    for (let run = 0; run < 4; run++) {
      const result = await discoverSiteBatch(origin, [], { ...options, sitemapCursorUrl: cursor });
      cursor = result.nextSitemapCursor;
    }
    assert.deepEqual([...new Set(directSitemapHits)].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7],
      'Direct sitemap URLs listed in robots.txt must rotate across runs instead of repeatedly reading the first capped subset.');
  } finally {
    await new Promise(resolve => directSitemapServer.close(resolve));
  }

  // Listing pages discovered in a sitemap must also rotate beyond maxListingPages.
  const listingPageHits = [];
  const listingServer = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\nSitemap: /sitemap.xml');
    }
    if (req.url === '/sitemap.xml') {
      const port = listingServer.address().port;
      const entries = Array.from({ length: 5 }, (_, index) => `<url><loc>http://127.0.0.1:${port}/tin-tuc/page/${index + 1}</loc></url>`).join('');
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(`<urlset>${entries}</urlset>`);
    }
    if (req.url === '/') {
      listingPageHits.push('/');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><head><title>TDTU listing homepage</title></head></html>');
    }
    if (/^\/tin-tuc\/page\/\d+$/.test(req.url)) {
      listingPageHits.push(req.url);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><head><title>TDTU listing page</title></head></html>');
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise(resolve => listingServer.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${listingServer.address().port}`;
    const options = {
      maxSitemapFiles: 1, maxListingPages: 2, maxArticlePagesPerRun: 0, maxCandidateUrls: 0,
      requestTimeoutMs: 1000, maxResponseBytes: 1024 * 1024, executionBudgetMs: 5000
    };
    let cursor = null;
    for (let run = 0; run < 3; run++) {
      const result = await discoverSiteBatch(origin, [], { ...options, listingCursorUrl: cursor });
      assert.ok(result.nextListingCursorUrl, 'Listing cursor must be returned after listing pages are processed.');
      cursor = result.nextListingCursorUrl;
    }
    assert.deepEqual([...new Set(listingPageHits)].sort(), ['/', '/tin-tuc/page/1', '/tin-tuc/page/2', '/tin-tuc/page/3', '/tin-tuc/page/4', '/tin-tuc/page/5'].sort(),
      'All discovered listing pages must eventually receive a crawl slot beyond the per-run cap.');
  } finally {
    await new Promise(resolve => listingServer.close(resolve));
  }

  console.log('TDTU HUB news collector tests: PASS');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
