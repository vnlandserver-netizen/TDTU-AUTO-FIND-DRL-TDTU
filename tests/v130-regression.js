'use strict';

const assert = require('node:assert/strict');
const {
  selectCandidateWindow,
  selectRotatingWindow,
  selectRetryItemsFairly,
  mergeNewsRecords,
  advanceArticleCursors,
  fetchText,
  DEFAULT_DISCOVERY
} = require('../api/_lib/news');

(async () => {
  // A large sitemap must be traversable in overlapping bounded windows.
  const huge = Array.from({ length: 2505 }, (_, index) => ({
    url: `https://tdtu.edu.vn/tin-tuc/huge-${index}`,
    lastmod: new Date(Date.UTC(2026, 0, 1 + index)).toISOString(),
    groupKey: 'https://tdtu.edu.vn/sitemap-huge.xml'
  }));
  const groupKey = 'https://tdtu.edu.vn/sitemap-huge.xml';
  const firstWindow = selectCandidateWindow(huge, 2000);
  const firstHandled = firstWindow.candidates.slice(0, 20).map(row => row.url);
  const cursorAfterFirstRun = advanceArticleCursors({}, { [groupKey]: firstHandled }, new Set(firstHandled));
  const secondWindow = selectCandidateWindow(huge, 2000, null, cursorAfterFirstRun);
  assert.equal(firstWindow.candidates.length, 2000);
  assert.equal(secondWindow.candidates.length, 2000);
  assert.notEqual(firstWindow.candidates[0].url, secondWindow.candidates[0].url, 'Candidate window must advance only by article URLs actually handled, not by all 2,000 candidates merely loaded.');
  assert.equal(secondWindow.candidates[0].url, huge[2484].url, 'The next window must continue immediately after the 20 URLs actually handled.');
  let candidateCursors = {};
  const visited = new Set();
  for (let run = 0; run < 130 && visited.size < huge.length; run++) {
    const window = selectCandidateWindow(huge, 2000, null, candidateCursors);
    const handled = window.candidates.slice(0, 20).map(row => row.url);
    for (const url of handled) visited.add(url);
    candidateCursors = advanceArticleCursors(candidateCursors, { [groupKey]: handled }, new Set(handled));
  }
  assert.equal(visited.size, 2505, 'Repeated bounded runs must eventually visit every sitemap URL without skipping the tail.');

  // Fairness must survive a large source while retaining small sources.
  const multiSource = [
    ...huge,
    ...Array.from({ length: 12 }, (_, index) => ({ url: `https://tdtu.edu.vn/tin-tuc/a-${index}`, lastmod: '2026-12-30T00:00:00.000Z', groupKey: 'https://tdtu.edu.vn/sitemap-a.xml' })),
    ...Array.from({ length: 6 }, (_, index) => ({ url: `https://tdtu.edu.vn/tin-tuc/b-${index}`, lastmod: '2026-12-30T00:00:00.000Z', groupKey: 'https://tdtu.edu.vn/sitemap-b.xml' }))
  ];
  const fairWindow = selectCandidateWindow(multiSource, 100);
  assert.ok(fairWindow.candidates.some(row => row.groupKey.endsWith('sitemap-a.xml')));
  assert.ok(fairWindow.candidates.some(row => row.groupKey.endsWith('sitemap-b.xml')));
  assert.ok(fairWindow.candidates.filter(row => row.groupKey.endsWith('sitemap-a.xml')).length >= 6);
  assert.ok(fairWindow.candidates.filter(row => row.groupKey.endsWith('sitemap-b.xml')).length >= 3);

  // Direct sitemap URLs in robots.txt and listing page seeds must rotate past the per-run cap.
  const sitemapUrls = Array.from({ length: 11 }, (_, index) => `https://tdtu.edu.vn/sitemaps/part-${index}.xml`);
  let sitemapCursor = null;
  const sitemapVisited = new Set();
  for (let run = 0; run < 6; run++) {
    const window = selectRotatingWindow(sitemapUrls, 2, sitemapCursor);
    window.items.forEach(url => sitemapVisited.add(url));
    sitemapCursor = window.nextCursor;
  }
  assert.equal(sitemapVisited.size, 11, 'All direct sitemap sources must rotate through a bounded per-run cap.');
  let listingCursor = null;
  const listingVisited = new Set();
  const listingUrls = Array.from({ length: 9 }, (_, index) => `https://tdtu.edu.vn/tin-tuc/page/${index + 1}`);
  for (let run = 0; run < 5; run++) {
    const window = selectRotatingWindow(listingUrls, 2, listingCursor);
    window.items.forEach(url => listingVisited.add(url));
    listingCursor = window.nextCursor;
  }
  assert.equal(listingVisited.size, 9, 'All listing pages must rotate through the per-run cap.');

  // Retry selection uses fair per-source rotation rather than one large source monopolizing it.
  const retryRows = [
    ...Array.from({ length: 8 }, (_, index) => ({ url: `https://tdtu.edu.vn/retry/large-${index}`, source_group: 'https://tdtu.edu.vn/sitemap-large.xml' })),
    ...Array.from({ length: 2 }, (_, index) => ({ url: `https://tdtu.edu.vn/retry/small-${index}`, source_group: 'https://tdtu.edu.vn/sitemap-small.xml' }))
  ];
  const fairRetries = selectRetryItemsFairly(retryRows, 4);
  assert.equal(fairRetries.length, 4);
  assert.ok(fairRetries.some(row => row.source_group.endsWith('sitemap-small.xml')), 'The retry queue must not starve small sources.');

  // Field provenance: article page metadata outranks RSS, but empty values never erase good data.
  const metadata = mergeNewsRecords([
    {
      url: 'https://tdtu.edu.vn/tin-tuc/provenance',
      title: 'Tiêu đề RSS bản dài có nhiều mô tả bổ sung',
      description: 'Mô tả RSS dài hơn nhưng ít đáng tin cậy hơn dữ liệu chi tiết trên bài viết.',
      image_url: 'https://cdn.example/rss-thumbnail.jpg',
      date: '2026-12-30',
      published_at: '2026-12-29T17:00:00.000Z',
      source_url: 'https://tdtu.edu.vn/feed.xml',
      category: 'news'
    },
    {
      url: 'https://tdtu.edu.vn/tin-tuc/provenance',
      title: 'Tiêu đề trang bài viết chính thức',
      description: 'Mô tả chuẩn được trích xuất trực tiếp từ trang bài viết.',
      image_url: 'https://tdtu.edu.vn/sites/default/files/article-cover.jpg',
      date: '2026-12-31',
      published_at: '2026-12-30T17:00:00.000Z',
      source_url: 'https://tdtu.edu.vn/tin-tuc/provenance',
      source_lastmod: '2026-12-31T01:00:00.000Z',
      category: 'notice'
    },
    {
      url: 'https://tdtu.edu.vn/tin-tuc/provenance',
      title: '',
      description: '',
      image_url: null,
      date: null,
      published_at: null,
      source_url: 'https://tdtu.edu.vn/feed.xml',
      category: 'news'
    }
  ])[0];
  assert.equal(metadata.title, 'Tiêu đề trang bài viết chính thức');
  assert.equal(metadata.description, 'Mô tả chuẩn được trích xuất trực tiếp từ trang bài viết.');
  assert.equal(metadata.image_url, 'https://tdtu.edu.vn/sites/default/files/article-cover.jpg');
  assert.equal(metadata.date, '2026-12-31');
  assert.equal(metadata.published_at, '2026-12-30T17:00:00.000Z');
  assert.ok(metadata.field_provenance.description.score >= 300);

  // Execution budget is a total deadline, not an independent timeout per request.
  assert.ok(DEFAULT_DISCOVERY.executionBudgetMs <= 55000 && DEFAULT_DISCOVERY.executionBudgetMs >= 3000);
  await assert.rejects(
    fetchText('https://tdtu.edu.vn/robots.txt', 4500, 'tdtu.edu.vn', { deadlineAt: Date.now() - 10 }),
    error => error && error.code === 'EXECUTION_BUDGET_EXHAUSTED',
    'An exhausted global deadline must stop new source requests immediately.'
  );

  console.log('TDTU HUB v1.3.2 regression tests: PASS (candidate windows, source rotation, fairness, retries, provenance, deadlines).');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
