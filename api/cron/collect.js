'use strict';

const { timingSafeEqual, randomUUID } = require('node:crypto');
const {
  discoverSiteBatch,
  getCrawlerState,
  acquireCrawlerLock,
  releaseCrawlerLock,
  getDueRetryItems,
  commitCrawlBatch,
  recordCrawlerRun,
  DEFAULT_BASE_URL
} = require('../_lib/news');

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return false;
  const suppliedBytes = Buffer.from(match[1], 'utf8');
  const secretBytes = Buffer.from(secret, 'utf8');
  if (suppliedBytes.length !== secretBytes.length) return false;
  return timingSafeEqual(suppliedBytes, secretBytes);
}

function isTdtuDomain(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  return host === 'tdtu.edu.vn' || host.endsWith('.tdtu.edu.vn');
}

module.exports = async function handler(req, res) {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const metrics = {
    startedAt,
    source: process.env.TDTU_NEWS_BASE_URL || DEFAULT_BASE_URL,
    sitemapFilesRead: 0,
    sourceFailureCount: 0,
    listingPagesRead: 0,
    feedsRead: 0,
    candidateCount: 0,
    attemptedCount: 0,
    successfulCount: 0,
    failedCount: 0,
    retryCount: 0,
    insertedOrUpdated: 0,
    budgetExhausted: false
  };
  let lockToken = null;
  let lockAcquired = false;
  let finalStatus = 'failed';
  const writeRun = async status => {
    try {
      await recordCrawlerRun({
        ...metrics,
        status,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAtMs
      });
    } catch (error) {
      console.warn('[cron/collect] could not persist run history:', error.message);
    }
  };

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }
  if (!authorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized.' });

  const baseUrl = process.env.TDTU_NEWS_BASE_URL || DEFAULT_BASE_URL;
  let base;
  try { base = new URL(baseUrl); } catch (_) { return res.status(400).json({ ok: false, error: 'TDTU_NEWS_BASE_URL không hợp lệ.' }); }
  if (base.protocol !== 'https:' || !isTdtuDomain(base.hostname) || base.username || base.password || base.port) {
    return res.status(400).json({ ok: false, error: 'Nguồn thu thập phải là HTTPS trên domain tdtu.edu.vn.' });
  }

  const extraSeeds = String(process.env.TDTU_NEWS_EXTRA_SEEDS || '')
    .split(/[\,\n]/)
    .map(value => value.trim())
    .filter(value => value && value.length <= 500)
    .slice(0, 20);

  try {
    lockToken = randomUUID();
    // A 90-second lease is longer than the 30-second crawler budget and the
    // 60-second Vercel function cap, while still recovering after a hard crash.
    lockAcquired = await acquireCrawlerLock(lockToken, 90);
    if (!lockAcquired) {
      res.setHeader('Retry-After', '30');
      finalStatus = 'skipped';
      await writeRun(finalStatus);
      return res.status(202).json({ ok: true, skipped: true, reason: 'another_collection_is_running' });
    }

    const crawlState = await getCrawlerState();
    const dueRetries = await getDueRetryItems(12);
    const batch = await discoverSiteBatch(base.href, extraSeeds, {
      ...crawlState,
      retryItems: dueRetries
    });
    metrics.sitemapFilesRead = batch.sitemapFilesRead;
    metrics.sourceFailureCount = batch.sourceFailureCount || 0;
    metrics.listingPagesRead = batch.listingPagesRead;
    metrics.feedsRead = batch.feedsRead;
    metrics.candidateCount = batch.candidateCount;
    metrics.attemptedCount = batch.attemptedArticleCount;
    metrics.successfulCount = batch.successfulArticleCount;
    metrics.failedCount = batch.failedArticles.length;
    metrics.retryCount = batch.retryItemsAttempted;
    metrics.budgetExhausted = batch.budgetExhausted;

    // One PostgreSQL transaction writes news, retry/dead-letter outcomes and
    // both checkpoints. Any SQL failure rolls all of them back together.
    const committed = await commitCrawlBatch(batch, lockToken);
    metrics.insertedOrUpdated = committed.insertedOrUpdated;
    metrics.retryCount = committed.retriesQueued;

    finalStatus = batch.budgetExhausted || batch.failedArticles.length || batch.sourceFailureCount ? 'partial' : 'success';
    await writeRun(finalStatus);
    return res.status(200).json({
      ok: true,
      source: base.href,
      discovered: batch.posts.length,
      candidateCount: batch.candidateCount,
      attemptedArticleCount: batch.attemptedArticleCount,
      successfulArticleCount: batch.successfulArticleCount,
      failedArticleCount: batch.failedArticles.length,
      retryItemsAttempted: batch.retryItemsAttempted,
      retriesQueued: committed.retriesQueued,
      retryItemsCompleted: committed.retryItemsCompleted,
      insertedOrUpdated: committed.insertedOrUpdated,
      sitemapFilesRead: batch.sitemapFilesRead,
      sourceFailureCount: batch.sourceFailureCount || 0,
      listingPagesRead: batch.listingPagesRead,
      feedsRead: batch.feedsRead,
      budgetExhausted: batch.budgetExhausted,
      executionDurationMs: batch.executionDurationMs,
      executionBudgetRemainingMs: batch.executionBudgetRemainingMs,
      nextSitemapCursor: batch.nextSitemapCursor,
      nextListingCursorUrl: batch.nextListingCursorUrl,
      nextGroupCursorUrl: batch.nextGroupCursorUrl,
      completedAt: new Date().toISOString()
    });
  } catch (error) {
    metrics.errorSummary = String(error.message || 'Unknown crawler failure').slice(0, 1000);
    console.error('[cron/collect]', error);
    await writeRun('failed');
    return res.status(500).json({ ok: false, error: 'News collection failed. Check Vercel function logs.' });
  } finally {
    if (lockAcquired && lockToken) {
      try { await releaseCrawlerLock(lockToken); }
      catch (error) { console.error('[cron/collect] lock release failed:', error.message); }
    }
  }
};
