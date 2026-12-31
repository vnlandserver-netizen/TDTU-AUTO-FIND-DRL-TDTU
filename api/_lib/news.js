'use strict';

const SOURCE_CONFIG = require('../../news-sources.json');
const DEFAULT_BASE_URL = SOURCE_CONFIG.baseUrl || 'https://tdtu.edu.vn/';
const DEFAULT_DISCOVERY = Object.freeze({
  maxSitemapFiles: Number(SOURCE_CONFIG.discovery?.maxSitemapFiles) || 3,
  maxListingPages: Number(SOURCE_CONFIG.discovery?.maxListingPages) || 4,
  maxArticlePagesPerRun: Number(SOURCE_CONFIG.discovery?.maxArticlePagesPerRun) || 20,
  maxCandidateUrls: Number(SOURCE_CONFIG.discovery?.maxCandidateUrls) || 2000,
  frontPagePriorityCount: Number.isInteger(SOURCE_CONFIG.discovery?.frontPagePriorityCount)
    ? SOURCE_CONFIG.discovery.frontPagePriorityCount : 5,
  articleConcurrency: Number(SOURCE_CONFIG.discovery?.articleConcurrency) || 6,
  requestTimeoutMs: Number(SOURCE_CONFIG.discovery?.requestTimeoutMs) || 4500,
  maxResponseBytes: Number(SOURCE_CONFIG.discovery?.maxResponseBytes) || 4 * 1024 * 1024,
  maxRedirects: Number.isInteger(SOURCE_CONFIG.discovery?.maxRedirects) ? SOURCE_CONFIG.discovery.maxRedirects : 4,
  executionBudgetMs: Number(SOURCE_CONFIG.discovery?.executionBudgetMs) || 45000,
  maxRetriesPerRun: Number(SOURCE_CONFIG.discovery?.maxRetriesPerRun) || 6,
  retryMaxAttempts: Number(SOURCE_CONFIG.discovery?.retryMaxAttempts) || 7,
  retryBaseDelaySeconds: Number(SOURCE_CONFIG.discovery?.retryBaseDelaySeconds) || 60,
  retryMaxDelaySeconds: Number(SOURCE_CONFIG.discovery?.retryMaxDelaySeconds) || 21600
});
const CONTENT_HINT = /(tin[-\s]?tuc|thong[-\s]?bao|su[-\s]?kien|hoat[-\s]?dong|news|notice|event|sinh[-\s]?vien|student|hoc[-\s]?bong|tuyen[-\s]?dung|hoi[-\s]?thao|seminar|workshop|doan|hoi[-\s]?sinh[-\s]?vien)/i;
const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function decodeEntities(value = '') {
  return String(value)
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (match, n) => {
      const code = Number(n);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#x([\da-f]+);/gi, (match, n) => {
      const code = Number.parseInt(n, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    });
}

function cleanText(value = '') {
  return decodeEntities(String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\u003c/gi, '<'))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeText(value = '') {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

function vietnamDate(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function parsePublishedDate(raw) {
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeLastmod(raw) {
  const parsed = parsePublishedDate(cleanText(raw || ''));
  return parsed ? parsed.toISOString() : '';
}

function isOfficialTdtuUrl(value) {
  try {
    const url = new URL(String(value || ''));
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (host === 'tdtu.edu.vn' || host.endsWith('.tdtu.edu.vn'));
  } catch (_) {
    return false;
  }
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function absoluteUrl(raw, base) {
  try {
    const url = new URL(decodeEntities(raw).trim(), base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch (_) {
    return '';
  }
}

function canonicalizeUrl(raw, base) {
  const normalized = absoluteUrl(raw, base);
  if (!normalized) return '';
  const url = new URL(normalized);
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href;
}

function secureImageUrl(raw, base) {
  const normalized = absoluteUrl(raw, base);
  if (!normalized) return '';
  try {
    const url = new URL(normalized);
    return url.protocol === 'https:' && !url.port ? url.href : '';
  } catch (_) {
    return '';
  }
}

function parseTagAttributes(tag = '') {
  const source = String(tag).replace(/^\s*<[^\s/>]+/, '').replace(/\/?>\s*$/, '');
  const attributes = Object.create(null);
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = pattern.exec(source))) {
    const name = String(match[1] || '').toLowerCase();
    if (!name || Object.prototype.hasOwnProperty.call(attributes, name)) continue;
    const raw = match[2] ?? match[3] ?? match[4] ?? '';
    attributes[name] = decodeEntities(raw).trim();
  }
  return attributes;
}

function getXmlTagText(source, localName) {
  const escaped = String(localName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(source).match(new RegExp(`<(?:[\\w.-]+:)?${escaped}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${escaped}\\s*>`, 'i'));
  return match ? cleanText(match[1]) : '';
}

function getMeta(html, key) {
  const tags = String(html).match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attributes = parseTagAttributes(tag);
    const name = attributes.property || attributes.name || attributes.itemprop || '';
    if (name.toLowerCase() === key.toLowerCase()) return attributes.content || '';
  }
  return '';
}

function getTagText(html, tagName) {
  const escaped = String(tagName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(html).match(new RegExp(`<((?:[\\w.-]+:)?${escaped})\\b[^>]*>([\\s\\S]*?)<\\/\\1>`, 'i'));
  return match ? cleanText(match[2]) : '';
}

function extractJsonLd(html) {
  const scripts = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  const found = [];
  for (const script of scripts) {
    const body = script.replace(/^.*?>/s, '').replace(/<\/script>\s*$/i, '').trim();
    try {
      const parsed = JSON.parse(body);
      const walk = value => {
        if (!value) return;
        if (Array.isArray(value)) return value.forEach(walk);
        if (typeof value !== 'object') return;
        found.push(value);
        if (value['@graph']) walk(value['@graph']);
        if (value.mainEntity) walk(value.mainEntity);
        if (value.itemListElement) walk(value.itemListElement);
      };
      walk(parsed);
    } catch (_) {
      // Invalid or partial JSON-LD must not stop the collector.
    }
  }
  return found;
}

function pickJsonLd(nodes, keys) {
  for (const node of nodes) {
    for (const key of keys) {
      const value = node && node[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (typeof value.name === 'string' && value.name.trim()) return value.name.trim();
        if (typeof value.url === 'string') return value.url;
      }
      if (Array.isArray(value) && value.length) {
        const first = value[0];
        if (typeof first === 'string') return first;
        if (first && typeof first.name === 'string') return first.name;
        if (first && typeof first.url === 'string') return first.url;
      }
    }
  }
  return '';
}

function inferCategory(url, title = '') {
  let path = String(url);
  try { path = decodeURIComponent(new URL(url, DEFAULT_BASE_URL).pathname); } catch (_) { /* keep input */ }
  const text = normalizeText(`${path} ${title}`);
  if (/(thong[-\s]?bao|notice|deadline|han[-\s]?cuoi|lich[-\s]?thi|lich[-\s]?hoc)/i.test(text)) return 'notice';
  if (/(su[-\s]?kien|hoat[-\s]?dong|event|activity|doan|hoi[-\s]?sinh[-\s]?vien|tinh[-\s]?nguyen|workshop|seminar|hoi[-\s]?thao)/i.test(text)) return 'activity';
  return 'news';
}

function extractArticle(html, pageUrl, sourceName = 'Đại học Tôn Đức Thắng') {
  const jsonLd = extractJsonLd(html);
  const linkTags = String(html).match(/<link\b[^>]*>/gi) || [];
  const canonicalTag = linkTags.find(tag => parseTagAttributes(tag).rel?.toLowerCase().split(/\s+/).includes('canonical')) || '';
  const canonicalRaw = parseTagAttributes(canonicalTag).href;
  const canonical = canonicalizeUrl(canonicalRaw || pageUrl, pageUrl);
  const title = cleanText(
    getMeta(html, 'og:title') ||
    pickJsonLd(jsonLd, ['headline', 'name']) ||
    getTagText(html, 'h1') ||
    getTagText(html, 'title')
  );
  if (!title || title.length < 8) return null;

  const description = cleanText(
    getMeta(html, 'og:description') ||
    getMeta(html, 'description') ||
    pickJsonLd(jsonLd, ['description']) ||
    getTagText(html, 'p')
  ).slice(0, 900);

  const publishedRaw =
    getMeta(html, 'article:published_time') ||
    getMeta(html, 'datePublished') ||
    getMeta(html, 'dcterms.date') ||
    getMeta(html, 'publishdate') ||
    pickJsonLd(jsonLd, ['datePublished', 'dateCreated', 'uploadDate']) ||
    parseTagAttributes((html.match(/<time\b[^>]*>/i) || [''])[0]).datetime || '';
  const parsedDate = parsePublishedDate(publishedRaw);
  const date = parsedDate ? vietnamDate(parsedDate) : null;

  const imageRaw = getMeta(html, 'og:image') || getMeta(html, 'twitter:image') || pickJsonLd(jsonLd, ['image', 'thumbnailUrl']);
  const imageUrl = imageRaw ? secureImageUrl(imageRaw, pageUrl) : '';
  const publisher = jsonLd.map(node => node && node.publisher).find(Boolean);
  const byline = typeof publisher === 'string' ? publisher : (publisher && publisher.name) || sourceName;
  const category = inferCategory(canonical, title);
  return {
    title: title.slice(0, 400),
    description,
    url: canonical,
    source: cleanText(byline) || sourceName,
    category,
    date: parsedDate ? date : null,
    published_at: parsedDate ? parsedDate.toISOString() : null,
    image_url: imageUrl || null,
    source_url: pageUrl
  };
}

function isAllowedHost(hostname, baseHostname) {
  const base = String(baseHostname || '').toLowerCase().replace(/^www\./, '');
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  return Boolean(base && host === base);
}

function effectivePort(url) {
  return url.port || (url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '');
}

function isAllowedUrlScope(urlValue, base) {
  let target;
  try { target = urlValue instanceof URL ? urlValue : new URL(urlValue); } catch (_) { return false; }
  if (target.username || target.password) return false;
  if (!base) return true;
  if (typeof base === 'string') return isAllowedHost(target.hostname, base);
  const baseUrl = base instanceof URL ? base : new URL(base.href || `${base.protocol}//${base.host || base.hostname}`);
  return isAllowedHost(target.hostname, baseUrl.hostname) &&
    target.protocol === baseUrl.protocol && effectivePort(target) === effectivePort(baseUrl);
}

function parseRobotsTxt(text = '', botName = 'TDTU-HUB-NewsCollector') {
  const groups = [];
  const sitemaps = [];
  let agents = [];
  let rules = [];
  let hasRules = false;
  const flush = () => {
    if (agents.length) groups.push({ agents: [...agents], rules: [...rules] });
    agents = [];
    rules = [];
    hasRules = false;
  };

  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    if (!line) continue;
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (name === 'sitemap' && value) {
      sitemaps.push(value);
      continue;
    }
    if (name === 'user-agent' && value) {
      if (agents.length && hasRules) flush();
      agents.push(value.toLowerCase());
      continue;
    }
    if ((name === 'allow' || name === 'disallow') && agents.length && value) {
      rules.push({ allow: name === 'allow', path: value });
      hasRules = true;
    }
  }
  flush();

  const bot = String(botName).toLowerCase();
  const specific = groups.filter(group => group.agents.some(agent => agent !== '*' && bot.includes(agent)));
  if (specific.length) {
    const longest = Math.max(...specific.flatMap(group => group.agents.filter(agent => agent !== '*' && bot.includes(agent)).map(agent => agent.length)));
    return {
      sitemaps,
      rules: specific
        .filter(group => group.agents.some(agent => agent.length === longest && bot.includes(agent)))
        .flatMap(group => group.rules)
    };
  }
  return { sitemaps, rules: groups.filter(group => group.agents.includes('*')).flatMap(group => group.rules) };
}

function robotsRuleMatches(path, pattern) {
  const terminal = pattern.endsWith('$');
  const source = terminal ? pattern.slice(0, -1) : pattern;
  const escaped = source.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  try { return new RegExp(`^${escaped}${terminal ? '$' : ''}`).test(path); }
  catch (_) { return false; }
}

function isAllowedByRobots(urlValue, rules = []) {
  if (!rules.length) return true;
  let target;
  try {
    const url = new URL(urlValue);
    target = `${url.pathname}${url.search}`;
  } catch (_) {
    return false;
  }
  let winner = null;
  for (const rule of rules) {
    if (!robotsRuleMatches(target, rule.path)) continue;
    const specificity = rule.path.replace(/[*$]/g, '').length;
    if (!winner || specificity > winner.specificity || (specificity === winner.specificity && rule.allow)) {
      winner = { specificity, allow: rule.allow };
    }
  }
  return winner ? winner.allow : true;
}

function extractLinks(html, pageUrl, baseHost, robotsRules = []) {
  const links = [];
  const anchors = String(html).match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  for (const anchor of anchors) {
    const openTag = (anchor.match(/^<a\b[^>]*>/i) || [''])[0];
    const attributes = parseTagAttributes(openTag);
    const url = canonicalizeUrl(attributes.href || '', pageUrl);
    if (!url) continue;
    let parsed;
    try { parsed = new URL(url); } catch (_) { continue; }
    if (!isAllowedUrlScope(parsed, baseHost) || !isAllowedByRobots(url, robotsRules) || /\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|jpg|jpeg|png|gif|svg|webp|mp4)(?:$|\?)/i.test(parsed.pathname)) continue;
    if (parsed.pathname === '/' || /\/(?:user|search|login|logout|contact|lien-he|sitemap)(?:\/|$)/i.test(parsed.pathname)) continue;
    const label = cleanText(anchor.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>\s*$/i, ''));
    const context = normalizeText(`${parsed.pathname} ${label}`);
    if (!CONTENT_HINT.test(context) && !/(xem chi tiet|chi tiet|read more|detail)/i.test(context)) continue;
    if (label.length < 8) continue;
    links.push({ url, label });
  }
  return links;
}

function makeError(message, status) {
  const error = new Error(message);
  if (status) error.status = status;
  return error;
}

async function readLimitedBody(response, maxBytes) {
  const lengthHeader = Number(response.headers.get('content-length'));
  if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
    throw makeError(`Nguồn trả về nội dung vượt giới hạn ${maxBytes} byte.`);
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw makeError(`Nguồn trả về nội dung vượt giới hạn ${maxBytes} byte.`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let size = 0;
  let output = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw makeError(`Nguồn trả về nội dung vượt giới hạn ${maxBytes} byte.`);
      }
      output += decoder.decode(value, { stream: true });
    }
    output += decoder.decode();
    return output;
  } finally {
    try { reader.releaseLock(); } catch (_) { /* stream may already be closed */ }
  }
}

async function fetchText(rawUrl, timeoutMs = 12000, allowedBase = null, options = {}) {
  let current;
  try { current = new URL(rawUrl); } catch (_) { throw makeError(`URL không hợp lệ: ${rawUrl}`); }
  if (!['http:', 'https:'].includes(current.protocol) || current.username || current.password) {
    throw makeError('Chỉ cho phép URL HTTP/HTTPS không chứa thông tin xác thực.');
  }
  if (allowedBase && !isAllowedUrlScope(current, allowedBase)) throw makeError('Đã chặn URL ngoài origin nguồn TDTU.');

  const controller = new AbortController();
  const requestedTimeout = Math.max(100, Number(timeoutMs) || 12000);
  const remainingBudget = Number.isFinite(options.deadlineAt) ? options.deadlineAt - Date.now() : requestedTimeout;
  if (remainingBudget <= 150) {
    const error = makeError('Execution budget exhausted before the next request.', 408);
    error.code = 'EXECUTION_BUDGET_EXHAUSTED';
    throw error;
  }
  const effectiveTimeout = Math.max(100, Math.min(requestedTimeout, remainingBudget - 100));
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  const maxBytes = Number(options.maxResponseBytes) || DEFAULT_DISCOVERY.maxResponseBytes;
  const maxRedirects = Number.isInteger(options.maxRedirects) ? options.maxRedirects : DEFAULT_DISCOVERY.maxRedirects;
  try {
    for (let redirects = 0; redirects <= maxRedirects; redirects++) {
      const response = await fetch(current.href, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'TDTU-HUB-NewsCollector/1.6.4 (independent student community project)',
          'Accept': 'text/html,application/xhtml+xml,application/xml,text/xml,application/rss+xml,application/atom+xml;q=0.9,*/*;q=0.7'
        }
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        if (!location) throw makeError(`Redirect HTTP ${response.status} không có Location.`, response.status);
        if (redirects === maxRedirects) throw makeError('Nguồn chuyển hướng quá nhiều lần.', response.status);
        const next = new URL(location, current);
        if (!['http:', 'https:'].includes(next.protocol)) throw makeError('Đã chặn redirect sang giao thức không an toàn.');
        if (current.protocol === 'https:' && next.protocol !== 'https:') throw makeError('Đã chặn redirect hạ cấp HTTPS xuống HTTP.');
        if (allowedBase && !isAllowedUrlScope(next, allowedBase)) throw makeError('Đã chặn redirect ra ngoài origin nguồn TDTU.');
        try { await response.body?.cancel(); } catch (_) { /* response has no readable body */ }
        current = next;
        continue;
      }

      if (!response.ok) throw makeError(`HTTP ${response.status} khi đọc ${current.href}`, response.status);
      const contentType = response.headers.get('content-type') || '';
      if (contentType && !/(html|xml|rss|atom|text)/i.test(contentType)) {
        throw makeError(`Kiểu nội dung không hỗ trợ: ${contentType}`);
      }
      const text = await readLimitedBody(response, maxBytes);
      return { text, url: current.href, contentType };
    }
    throw makeError('Không thể hoàn tất redirect.');
  } catch (error) {
    if (error && error.name === 'AbortError') {
      const budgetLimited = Number.isFinite(options.deadlineAt) && options.deadlineAt - Date.now() <= 150;
      const timeoutError = makeError(budgetLimited
        ? `Execution budget exhausted while reading ${current.href}.`
        : `Hết thời gian chờ khi đọc ${current.href}.`, 408);
      if (budgetLimited) timeoutError.code = 'EXECUTION_BUDGET_EXHAUSTED';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function extractSitemapEntries(xml) {
  const entries = [];
  const blocks = String(xml).match(/<((?:[\w.-]+:)?(?:url|sitemap))\b[^>]*>[\s\S]*?<\/\1>/gi) || [];
  for (const block of blocks) {
    const loc = getXmlTagText(block, 'loc');
    if (!loc) continue;
    const lastmod = getXmlTagText(block, 'lastmod');
    entries.push({ url: decodeEntities(cleanText(loc)), lastmod: normalizeLastmod(lastmod || '') });
  }
  if (entries.length) return entries;
  const locs = String(xml).match(/<(?:[\w.-]+:)?loc\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?loc\s*>/gi) || [];
  return locs.map(match => ({ url: getXmlTagText(match, 'loc'), lastmod: '' })).filter(entry => entry.url);
}

function extractSitemapLocations(xml) {
  return extractSitemapEntries(xml).map(entry => entry.url);
}

function parseFeed(xml, feedUrl, sourceName) {
  const items = [];
  const blocks = String(xml).match(/<((?:[\w.-]+:)?(?:item|entry))\b[^>]*>[\s\S]*?<\/\1>/gi) || [];
  for (const block of blocks) {
    const title = getXmlTagText(block, 'title');
    const linkTags = block.match(/<(?:[\w.-]+:)?link\b[^>]*>/gi) || [];
    let linkHref = '';
    for (const tag of linkTags) {
      const attrs = parseTagAttributes(tag);
      if (attrs.href && (!attrs.rel || attrs.rel.toLowerCase() === 'alternate')) {
        linkHref = attrs.href;
        break;
      }
    }
    const linkText = getXmlTagText(block, 'link');
    const url = canonicalizeUrl(linkHref || linkText, feedUrl);
    if (!title || !url) continue;
    const description = cleanText(getXmlTagText(block, 'description') || getXmlTagText(block, 'summary') || getXmlTagText(block, 'content'));
    const rawDate = getXmlTagText(block, 'pubDate') || getXmlTagText(block, 'published') || getXmlTagText(block, 'updated');
    const parsed = parsePublishedDate(rawDate);
    const date = parsed ? vietnamDate(parsed) : null;
    const mediaTags = block.match(/<(?:[\w.-]+:)?(?:content|thumbnail|enclosure)\b[^>]*>/gi) || [];
    let mediaUrl = '';
    for (const tag of mediaTags) {
      const attrs = parseTagAttributes(tag);
      if (attrs.url || attrs.href) { mediaUrl = attrs.url || attrs.href; break; }
    }
    items.push({
      title: title.slice(0, 400), description: description.slice(0, 900), url,
      source: sourceName, category: inferCategory(url, title), date,
      published_at: parsed ? parsed.toISOString() : null,
      image_url: mediaUrl ? secureImageUrl(mediaUrl, feedUrl) || null : null,
      source_url: feedUrl
    });
  }
  return items;
}

function safeHost(url, base) {
  return isAllowedUrlScope(url, base);
}

function selectCandidateBatch(candidates, cursorUrl, limit, priorityCount = 5) {
  if (!candidates.length || limit <= 0) return [];
  const selected = [];
  const selectedUrls = new Set();
  const add = candidate => {
    if (!candidate || selectedUrls.has(candidate.url) || selected.length >= limit) return;
    selected.push(candidate);
    selectedUrls.add(candidate.url);
  };

  // Always revisit a small newest-first window so newly published items appear promptly.
  candidates.slice(0, Math.min(priorityCount, limit)).forEach(add);

  const cursorIndex = cursorUrl ? candidates.findIndex(item => item.url === cursorUrl) : -1;
  const startIndex = cursorIndex >= 0 ? (cursorIndex + 1) % candidates.length : 0;
  for (let offset = 0; offset < candidates.length && selected.length < limit; offset++) {
    add(candidates[(startIndex + offset) % candidates.length]);
  }
  return selected;
}

// Select a rotating window without permanently favoring the first entries in a
// static robots.txt or homepage-discovered list. The returned cursor is the
// final scheduled URL; failed sources are revisited after the remaining items.
function selectRotatingWindow(urls, limit, cursorUrl = null) {
  const unique = [...new Set((urls || []).filter(value => typeof value === 'string' && value))];
  const safeLimit = Math.max(0, Math.min(1000, Number(limit) || 0));
  if (!unique.length || !safeLimit) return { items: [], nextCursor: cursorUrl || null };
  const index = cursorUrl ? unique.indexOf(cursorUrl) : -1;
  const start = index >= 0 ? (index + 1) % unique.length : 0;
  const count = Math.min(safeLimit, unique.length);
  const items = [];
  for (let offset = 0; offset < count; offset++) items.push(unique[(start + offset) % unique.length]);
  return { items, nextCursor: items.length ? items[items.length - 1] : (cursorUrl || null) };
}

function rotateGroupsAfterCursor(states, groupCursorUrl) {
  if (!groupCursorUrl || states.length < 2) return states;
  const index = states.findIndex(state => state.key === groupCursorUrl);
  if (index < 0) return states;
  return [...states.slice(index + 1), ...states.slice(0, index + 1)];
}

function selectGroupedCandidateBatch(candidates, articleCursors = {}, limit = 20, priorityCount = 5, groupCursorUrl = null) {
  const safeLimit = Math.max(0, Math.min(200, Number(limit) || 0));
  const groups = new Map();
  for (const item of candidates || []) {
    const key = item && item.groupKey;
    if (!key || !item.url) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const cursorMatchesGroup = (groupUrl, cursorUrl) => {
    try {
      const group = new URL(groupUrl);
      const cursor = new URL(cursorUrl);
      return ['https:', 'http:'].includes(group.protocol) && isAllowedUrlScope(cursor, group);
    } catch (_) { return false; }
  };

  const rawStates = [...groups.entries()].map(([key, items]) => {
    const previous = cursorMatchesGroup(key, articleCursors?.[key]) ? articleCursors[key] : null;
    const cursorIndex = previous ? items.findIndex(item => item.url === previous) : -1;
    return {
      key,
      items,
      previous,
      pointer: cursorIndex >= 0 ? (cursorIndex + 1) % items.length : 0,
      scanned: 0,
      selected: new Set(),
      sequentialItems: []
    };
  });
  const states = rotateGroupsAfterCursor(rawStates, groupCursorUrl);
  const selected = [];
  const globallySelected = new Set();
  let lastServedGroupUrl = groupCursorUrl;

  const add = (state, item, sequential = false) => {
    if (!item || globallySelected.has(item.url) || selected.length >= safeLimit) return false;
    const selectedItem = { ...item, groupKey: state.key, sequential };
    selected.push(selectedItem);
    globallySelected.add(item.url);
    state.selected.add(item.url);
    if (sequential) state.sequentialItems.push(item.url);
    lastServedGroupUrl = state.key;
    return true;
  };

  if (safeLimit > 0 && states.length) {
    // Reserve at least half of each run for sequential progress. The remaining
    // budget revisits newest items fairly, one item per source per round.
    const priority = Math.max(0, Math.min(20, Number(priorityCount) || 0));
    const priorityBudget = Math.min(Math.floor(safeLimit / 2), states.length * priority);
    let priorityAdded = 0;
    for (let round = 0; round < priority && priorityAdded < priorityBudget; round++) {
      for (const state of states) {
        if (priorityAdded >= priorityBudget) break;
        const item = state.items[round];
        if (item && add(state, item, false)) priorityAdded++;
      }
    }

    // Fair round-robin across all groups. Each source contributes at most one
    // sequential candidate per pass, preventing large sitemaps from starving small ones.
    let sequentialOrder = rotateGroupsAfterCursor(states, lastServedGroupUrl);
    let madeProgress = true;
    while (selected.length < safeLimit && madeProgress) {
      madeProgress = false;
      for (const state of sequentialOrder) {
        if (selected.length >= safeLimit) break;
        while (state.scanned < state.items.length) {
          const index = state.pointer % state.items.length;
          const candidate = state.items[index];
          state.pointer = (index + 1) % state.items.length;
          state.scanned++;
          if (state.selected.has(candidate.url) || globallySelected.has(candidate.url)) continue;
          if (add(state, candidate, true)) madeProgress = true;
          break;
        }
      }
      if (madeProgress) sequentialOrder = rotateGroupsAfterCursor(states, lastServedGroupUrl);
    }
  }

  // Keep the existing per-source cursor until the caller confirms each
  // sequential article was saved or durably added to retry/dead-letter state.
  const nextCursors = Object.assign(Object.create(null), articleCursors && typeof articleCursors === 'object' ? articleCursors : {});
  const entries = Object.entries(nextCursors).filter(([key, value]) => cursorMatchesGroup(key, value));
  const bounded = entries.slice(-1000);
  const cleanCursors = Object.create(null);
  for (const [key, value] of bounded) cleanCursors[key] = value;

  return {
    selected,
    articleCursors: cleanCursors,
    sequentialByGroup: Object.fromEntries(states.map(state => [state.key, [...state.sequentialItems]])),
    nextGroupCursorUrl: lastServedGroupUrl
  };
}

function selectCandidateWindow(candidates, limit, groupCursorUrl = null, candidateCursors = {}) {
  const safeLimit = Math.max(0, Math.min(10000, Number(limit) || 0));
  const groups = new Map();
  for (const candidate of candidates || []) {
    if (!candidate || !candidate.url || !candidate.groupKey) continue;
    if (!groups.has(candidate.groupKey)) groups.set(candidate.groupKey, []);
    groups.get(candidate.groupKey).push(candidate);
  }

  const states = [...groups.entries()].map(([key, items]) => {
    const sorted = [...items].sort((a, b) =>
      String(b.lastmod || '').localeCompare(String(a.lastmod || '')) || String(a.url).localeCompare(String(b.url)));
    const cursor = candidateCursors && typeof candidateCursors[key] === 'string' ? candidateCursors[key] : null;
    const cursorIndex = cursor ? sorted.findIndex(item => item.url === cursor) : -1;
    return {
      key,
      items: sorted,
      pointer: cursorIndex >= 0 ? (cursorIndex + 1) % Math.max(1, sorted.length) : 0,
      scanned: 0
    };
  });
  const ordered = rotateGroupsAfterCursor(states, groupCursorUrl);
  const selected = [];
  const selectedUrls = new Set();
  let lastServedGroupUrl = groupCursorUrl;
  let madeProgress = true;

  while (selected.length < safeLimit && madeProgress) {
    madeProgress = false;
    for (const state of ordered) {
      if (selected.length >= safeLimit) break;
      while (state.scanned < state.items.length) {
        const item = state.items[state.pointer];
        state.pointer = (state.pointer + 1) % state.items.length;
        state.scanned++;
        if (!item || selectedUrls.has(item.url)) continue;
        selected.push(item);
        selectedUrls.add(item.url);
        lastServedGroupUrl = state.key;
        madeProgress = true;
        break;
      }
    }
  }

  // Loading a candidate window is not progress. The cursor is advanced only
  // after article attempts are durably saved (success or retry/dead-letter).
  const cleanCursors = Object.create(null);
  const existingCursors = candidateCursors && typeof candidateCursors === 'object' && !Array.isArray(candidateCursors) ? candidateCursors : {};
  for (const [key, value] of Object.entries(existingCursors).filter(([key, value]) => {
    try { return isAllowedUrlScope(value, new URL(key)); } catch (_) { return false; }
  }).slice(-1000)) cleanCursors[key] = value;

  return { candidates: selected, candidateCursors: cleanCursors, nextGroupCursorUrl: lastServedGroupUrl };
}

function limitCandidatesFairly(candidates, limit, groupCursorUrl = null, candidateCursors = {}) {
  return selectCandidateWindow(candidates, limit, groupCursorUrl, candidateCursors).candidates;
}

function selectRetryItemsFairly(items, limit, groupCursorUrl = null) {
  const safeLimit = Math.max(0, Math.min(100, Number(limit) || 0));
  const groups = new Map();
  for (const item of items || []) {
    if (!item || !item.url || !item.source_group) continue;
    if (!groups.has(item.source_group)) groups.set(item.source_group, []);
    groups.get(item.source_group).push({ ...item, groupKey: item.source_group, retry: true, sequential: false });
  }
  const states = [...groups.entries()].map(([key, rows]) => ({ key, rows, index: 0 }));
  const ordered = rotateGroupsAfterCursor(states, groupCursorUrl);
  const selected = [];
  let progress = true;
  while (selected.length < safeLimit && progress) {
    progress = false;
    for (const state of ordered) {
      if (selected.length >= safeLimit) break;
      if (state.index >= state.rows.length) continue;
      selected.push(state.rows[state.index++]);
      progress = true;
    }
  }
  return selected;
}

function advanceArticleCursors(previousCursors = {}, sequentialByGroup = {}, durablyHandledUrls = new Set()) {
  const next = Object.assign(Object.create(null), previousCursors && typeof previousCursors === 'object' ? previousCursors : {});
  for (const [groupKey, urls] of Object.entries(sequentialByGroup || {})) {
    const oldCursor = next[groupKey] || null;
    let contiguousCursor = oldCursor;
    for (const url of Array.isArray(urls) ? urls : []) {
      if (!durablyHandledUrls.has(url)) break;
      contiguousCursor = url;
    }
    if (contiguousCursor) {
      // Move active sources to the end so the bounded JSONB map retains
      // recently progressed cursors instead of preserving stale first entries.
      delete next[groupKey];
      next[groupKey] = contiguousCursor;
    } else if (!oldCursor) {
      delete next[groupKey];
    }
  }
  const validEntries = Object.entries(next).filter(([key, value]) => {
    try {
      const groupUrl = new URL(key);
      const cursorUrl = new URL(value);
      return ['http:', 'https:'].includes(groupUrl.protocol) &&
        ['http:', 'https:'].includes(cursorUrl.protocol) &&
        !groupUrl.username && !groupUrl.password && !cursorUrl.username && !cursorUrl.password &&
        isAllowedUrlScope(cursorUrl, groupUrl);
    } catch (_) {
      return false;
    }
  });
  const clean = Object.create(null);
  for (const [key, value] of validEntries.slice(-1000)) clean[key] = value;
  return clean;
}

function recordFieldScore(item, field) {
  const provenance = item && item.field_provenance && item.field_provenance[field];
  if (provenance && Number.isFinite(Number(provenance.score))) return Math.max(0, Math.min(1000, Number(provenance.score)));
  let score = 100;
  let isArticlePage = false;
  try { isArticlePage = Boolean(item.source_url && canonicalizeUrl(item.source_url, item.url) === canonicalizeUrl(item.url, DEFAULT_BASE_URL)); } catch (_) { /* ignore malformed provenance */ }
  if (isArticlePage) score += 200;
  else if (item.source_url) score += 80;
  if (field === 'description') score += Math.min(100, Math.floor(cleanText(item.description || '').length / 20));
  if (field === 'title') score += Math.min(40, Math.floor(cleanText(item.title || '').length / 10));
  if (field === 'image_url' && item.image_url) score += 20;
  if (field === 'published_at' && parsePublishedDate(item.published_at)) score += 20;
  return score;
}

function mergeNewsRecords(items) {
  const merged = new Map();
  const optional = value => typeof value === 'string' ? cleanText(value).trim() : '';
  const validDate = value => parsePublishedDate(value);
  const validImage = (value, base) => secureImageUrl(value || '', base || DEFAULT_BASE_URL) || '';
  const fields = ['title', 'description', 'image_url', 'date', 'published_at'];

  for (const raw of items || []) {
    if (!raw || !raw.url || !raw.title) continue;
    const canonical = canonicalizeUrl(raw.url, DEFAULT_BASE_URL);
    if (!canonical) continue;
    const item = { ...raw, url: canonical };
    item.title = optional(item.title).slice(0, 400);
    item.description = optional(item.description).slice(0, 900);
    item.image_url = validImage(item.image_url, canonical) || null;
    if (!isValidIsoDate(item.date)) item.date = validDate(item.published_at) ? vietnamDate(validDate(item.published_at)) : null;
    if (validDate(item.published_at)) item.published_at = validDate(item.published_at).toISOString();
    else item.published_at = null;
    item.field_provenance = item.field_provenance && typeof item.field_provenance === 'object' ? { ...item.field_provenance } : {};
    for (const field of fields) {
      if (item[field] !== null && item[field] !== '' && item[field] !== undefined && !item.field_provenance[field]) {
        item.field_provenance[field] = { score: recordFieldScore(item, field), source_url: optional(item.source_url) || null };
      }
    }

    const current = merged.get(canonical);
    if (!current) {
      merged.set(canonical, item);
      continue;
    }

    const next = { ...current, field_provenance: { ...(current.field_provenance || {}) } };
    const incomingRevision = Boolean(item.source_lastmod && (!current.source_lastmod || String(item.source_lastmod) > String(current.source_lastmod)));
    for (const field of fields) {
      const incoming = item[field];
      if (incoming === null || incoming === undefined || incoming === '') continue;
      const old = current[field];
      const incomingScore = recordFieldScore(item, field);
      const currentScore = recordFieldScore(current, field);
      const isLonger = typeof incoming === 'string' && typeof old === 'string' && incoming.length > old.length;
      const shouldReplace = old === null || old === undefined || old === '' || incomingScore > currentScore ||
        (incomingScore === currentScore && isLonger) || incomingRevision;
      if (shouldReplace) {
        next[field] = incoming;
        next.field_provenance[field] = item.field_provenance[field] || {
          score: incomingScore, source_url: optional(item.source_url) || null
        };
      }
    }

    next.source_url = (incomingRevision && item.source_url) || current.source_url || item.source_url || null;
    next.source = optional(item.source) && (incomingRevision || !optional(current.source)) ? optional(item.source) : (optional(current.source) || optional(item.source));
    next.source_lastmod = incomingRevision ? item.source_lastmod : (current.source_lastmod || item.source_lastmod || null);
    if (item.category === 'notice' || item.category === 'activity') next.category = item.category;
    else if (!next.category) next.category = item.category || 'news';
    merged.set(canonical, next);
  }
  return [...merged.values()];
}

function isRetryableArticleError(error) {
  const status = Number(error && error.status) || 0;
  return !status || [408, 425, 429].includes(status) || status >= 500;
}

async function discoverSiteBatch(baseUrl, extraSeeds = [], options = {}) {
  const settings = { ...DEFAULT_DISCOVERY, ...options };
  const startedAt = Date.now();
  const requestedBudget = Math.max(3000, Math.min(55000, Number(settings.executionBudgetMs) || DEFAULT_DISCOVERY.executionBudgetMs));
  const deadlineAt = Number.isFinite(options.deadlineAt) ? options.deadlineAt : startedAt + requestedBudget;
  settings.deadlineAt = deadlineAt;
  const remainingMs = () => Math.max(0, deadlineAt - Date.now());
  const base = new URL(baseUrl);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password) {
    throw makeError('Địa chỉ website nguồn không hợp lệ.');
  }
  const sourceName = SOURCE_CONFIG.institution || 'Đại học Tôn Đức Thắng';
  const candidates = new Map();
  const feedItems = [];
  const listingPages = new Set([canonicalizeUrl(baseUrl)]);
  const primarySitemap = canonicalizeUrl(`${base.origin}/sitemap.xml`);
  const directSitemaps = new Set();
  let sitemapQueue = primarySitemap ? [primarySitemap] : [];
  let robotsRules = [];
  let nextSitemapCursor = options.sitemapCursorUrl || null;
  let sitemapFilesRead = 0;
  let listingPagesRead = 0;
  let feedsRead = 0;
  let sourceFailureCount = 0;
  let budgetExhausted = false;

  // Fail closed on robots network/server failures. A genuine 404/410 means no robots file is published.
  try {
    const robotsResult = await fetchText(`${base.origin}/robots.txt`, settings.requestTimeoutMs, base, settings);
    const parsedRobots = parseRobotsTxt(robotsResult.text);
    robotsRules = parsedRobots.rules;
    for (const sitemapUrl of parsedRobots.sitemaps) {
      const normalized = canonicalizeUrl(sitemapUrl, base.href);
      if (normalized && normalized !== primarySitemap && safeHost(normalized, base)) directSitemaps.add(normalized);
    }
  } catch (error) {
    if (![404, 410].includes(error.status)) {
      if (error.code === 'EXECUTION_BUDGET_EXHAUSTED') budgetExhausted = true;
      else throw makeError(`Không thể xác minh robots.txt; đã dừng crawl an toàn. ${error.message}`, error.status);
    }
  }

  for (const seed of extraSeeds) {
    const seedUrl = canonicalizeUrl(seed, base.href);
    if (!seedUrl || !safeHost(seedUrl, base) || !isAllowedByRobots(seedUrl, robotsRules)) continue;
    if (/sitemap/i.test(new URL(seedUrl).pathname)) directSitemaps.add(seedUrl);
    else listingPages.add(seedUrl);
  }

  // Rotate direct sitemap URLs before reading them. A source listed after the
  // first maxSitemapFiles entries must eventually receive a crawl slot.
  const directSitemapWindow = selectRotatingWindow(
    [...directSitemaps],
    Math.max(0, settings.maxSitemapFiles - sitemapQueue.length),
    options.sitemapCursorUrl || null
  );
  sitemapQueue.push(...directSitemapWindow.items);

  const seenSitemaps = new Set();
  while (!budgetExhausted && remainingMs() > 500 && sitemapQueue.length && seenSitemaps.size < settings.maxSitemapFiles) {
    const sitemap = canonicalizeUrl(sitemapQueue.shift(), base.href);
    if (!sitemap || !safeHost(sitemap, base) || seenSitemaps.has(sitemap) || !isAllowedByRobots(sitemap, robotsRules)) continue;
    seenSitemaps.add(sitemap);
    try {
      const result = await fetchText(sitemap, settings.requestTimeoutMs, base, settings);
      sitemapFilesRead++;
      const entries = extractSitemapEntries(result.text);
      if (/<(?:[\w.-]+:)?sitemapindex\b/i.test(result.text)) {
        const childMap = new Map();
        for (const entry of entries) {
          const child = canonicalizeUrl(entry.url, sitemap);
          if (child && safeHost(child, base) && isAllowedByRobots(child, robotsRules)) {
            childMap.set(child, { url: child, lastmod: entry.lastmod || '' });
          }
        }
        // Merge child sitemap entries with direct robots.txt/extra sitemap
        // sources, then rotate the combined pool. This prevents either source
        // type from starving when the per-run sitemap cap is smaller than the
        // total number of discovered sitemap URLs.
        const remainingSources = new Map();
        for (const item of childMap.values()) remainingSources.set(item.url, item);
        for (const queued of [...directSitemaps, ...sitemapQueue]) {
          const normalized = canonicalizeUrl(queued, base.href);
          if (normalized && !seenSitemaps.has(normalized) && !remainingSources.has(normalized)) {
            remainingSources.set(normalized, { url: normalized, lastmod: '' });
          }
        }
        const selectedChildren = selectCandidateBatch(
          [...remainingSources.values()],
          options.sitemapCursorUrl || '',
          Math.max(0, settings.maxSitemapFiles - seenSitemaps.size),
          0
        );
        sitemapQueue = selectedChildren.map(item => item.url);
      } else {
        // Only commit the sitemap cursor after its response has been read and
        // accepted. Merely queueing child sitemaps must not skip them on timeout.
        nextSitemapCursor = sitemap;
        for (const entry of entries) {
          const url = canonicalizeUrl(entry.url, sitemap);
          if (!url || !safeHost(url, base) || !isAllowedByRobots(url, robotsRules)) continue;
          const path = normalizeText(decodeURIComponentSafe(new URL(url).pathname));
          if (CONTENT_HINT.test(path)) {
            const old = candidates.get(url);
            if (!old || (entry.lastmod && entry.lastmod > old.lastmod)) candidates.set(url, { url, label: '', lastmod: entry.lastmod, groupKey: sitemap });
          }
          if (/^\/(?:tin-tuc|thong-bao|su-kien|news|events|hoat-dong)\/?$/i.test(path) ||
              /^\/(?:tin-tuc|thong-bao|su-kien|news|events|hoat-dong)\/page\/\d+\/?$/i.test(path)) {
            listingPages.add(url);
          }
        }
      }
    } catch (error) {
      if (error.code === 'EXECUTION_BUDGET_EXHAUSTED') { budgetExhausted = true; break; }
      // A failed child sitemap must not pin the index cursor forever. Rotate
      // past the attempted child; the index cycle will revisit it on a later run.
      nextSitemapCursor = sitemap;
      sourceFailureCount++;
      console.warn('[news-crawler] sitemap deferred to a later cycle:', error.message);
    }
  }

  const listingWindow = selectRotatingWindow(
    [...listingPages], settings.maxListingPages, options.listingCursorUrl || null
  );
  const boundedListingPages = listingWindow.items;
  let nextListingCursorUrl = options.listingCursorUrl || null;
  const listingResults = remainingMs() > 700 ? await Promise.all(boundedListingPages.map(async listingUrl => {
    if (!isAllowedByRobots(listingUrl, robotsRules)) return null;
    try {
      const result = await fetchText(listingUrl, settings.requestTimeoutMs, base, settings);
      listingPagesRead++;
      return { requestedUrl: listingUrl, result };
    } catch (error) {
      if (error.code === 'EXECUTION_BUDGET_EXHAUSTED') budgetExhausted = true;
      else { sourceFailureCount++; console.warn('[news-crawler] listing skipped:', error.message); }
      return null;
    }
  })) : [];
  if (boundedListingPages.length && remainingMs() > 0) nextListingCursorUrl = listingWindow.nextCursor;

  const alternateFeeds = new Set();
  for (const item of listingResults.filter(Boolean)) {
    const { result } = item;
    if (/(rss|atom|xml)/i.test(result.contentType) || /<rss\b|<feed\b/i.test(result.text.slice(0, 1500))) {
      feedItems.push(...parseFeed(result.text, result.url, sourceName));
      continue;
    }
    for (const link of extractLinks(result.text, result.url, base, robotsRules)) {
      if (link.url !== canonicalizeUrl(baseUrl)) {
        const old = candidates.get(link.url);
        if (!old) candidates.set(link.url, { ...link, lastmod: '', groupKey: result.url });
      }
    }
    const alternates = result.text.match(/<link\b[^>]*>/gi) || [];
    for (const tag of alternates) {
      const attributes = parseTagAttributes(tag);
      const type = attributes.type || '';
      const href = attributes.href || '';
      if (!attributes.rel?.toLowerCase().split(/\s+/).includes('alternate') || !/(rss|atom|xml)/i.test(type) || !href) continue;
      const feedUrl = absoluteUrl(href, result.url);
      if (feedUrl && safeHost(feedUrl, base) && isAllowedByRobots(feedUrl, robotsRules)) alternateFeeds.add(feedUrl);
    }
  }

  const feedResults = remainingMs() > 700 ? await Promise.all([...alternateFeeds].slice(0, 6).map(async feedUrl => {
    try {
      const feed = await fetchText(feedUrl, settings.requestTimeoutMs, base, settings);
      feedsRead++;
      return parseFeed(feed.text, feed.url, sourceName);
    } catch (error) {
      if (error.code === 'EXECUTION_BUDGET_EXHAUSTED') budgetExhausted = true;
      else { sourceFailureCount++; console.warn('[news-crawler] feed skipped:', error.message); }
      return [];
    }
  })) : [];
  feedItems.push(...feedResults.flat());

  const safeFeedItems = feedItems.filter(item => safeHost(item.url, base) && safeHost(item.source_url, base) && isAllowedByRobots(item.url, robotsRules));
  const effectiveCursors = Object.assign(
    Object.create(null),
    options.articleCursors && typeof options.articleCursors === 'object' ? options.articleCursors : {},
    options.candidateCursors && typeof options.candidateCursors === 'object' ? options.candidateCursors : {}
  );
  const candidateWindow = selectCandidateWindow(
    [...candidates.values()],
    settings.maxCandidateUrls,
    options.groupCursorUrl || null,
    effectiveCursors
  );
  const orderedCandidates = candidateWindow.candidates;
  const retryLimit = Math.min(settings.maxRetriesPerRun, settings.maxArticlePagesPerRun);
  const retryItems = selectRetryItemsFairly(options.retryItems || [], retryLimit, options.groupCursorUrl || null)
    .filter(item => safeHost(item.url, base) && safeHost(item.groupKey, base));
  const timeBudgetForArticles = Math.max(0, remainingMs() - 1200);
  const estimatedCapacity = Math.max(0, Math.floor((timeBudgetForArticles / Math.max(500, settings.requestTimeoutMs)) * Math.max(1, settings.articleConcurrency) * 0.75));
  const totalArticleBudget = Math.min(settings.maxArticlePagesPerRun, estimatedCapacity || (timeBudgetForArticles > 1000 ? 1 : 0));
  const selectedRetries = retryItems.slice(0, totalArticleBudget);
  const newArticleBudget = Math.max(0, totalArticleBudget - selectedRetries.length);
  const groupedBatch = selectGroupedCandidateBatch(
    orderedCandidates,
    effectiveCursors,
    newArticleBudget,
    settings.frontPagePriorityCount,
    options.groupCursorUrl || null
  );
  const selectedNew = groupedBatch.selected.filter(item => !selectedRetries.some(retry => retry.url === item.url));
  const articleLinks = [...selectedRetries, ...selectedNew];
  const details = [];
  const failedArticles = [];
  const successfulArticleUrls = new Set();
  const handledArticleUrls = new Set();
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(settings.articleConcurrency, articleLinks.length || 1));
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < articleLinks.length && remainingMs() > 200) {
      const item = articleLinks[cursor++];
      if (!safeHost(item.url, base)) continue;
      if (!isAllowedByRobots(item.url, robotsRules)) {
        if (item.retry) {
          failedArticles.push({ url: item.url, source_group: item.groupKey, error: 'URL is no longer allowed by the source robots.txt policy.', status: 403, retryable: false });
        }
        handledArticleUrls.add(item.url); // Deliberately skipped by robots policy; retry rows move to dead-letter state.
        continue;
      }
      try {
        const result = await fetchText(item.url, settings.requestTimeoutMs, base, settings);
        const article = extractArticle(result.text, result.url, sourceName);
        if (article && safeHost(article.url, base) && safeHost(article.source_url, base) && isAllowedByRobots(article.url, robotsRules)) {
          article.source_lastmod = item.lastmod || null;
          details.push(article);
          successfulArticleUrls.add(item.url);
          handledArticleUrls.add(item.url);
        } else {
          const error = { message: 'Article content was not recognized as a valid TDTU article.', status: 422 };
          failedArticles.push({ url: item.url, source_group: item.groupKey, error: error.message, status: error.status, retryable: false });
          handledArticleUrls.add(item.url);
        }
      } catch (error) {
        failedArticles.push({
          url: item.url,
          source_group: item.groupKey,
          error: String(error.message || 'Unknown article fetch error').slice(0, 500),
          status: Number(error.status) || null,
          retryable: isRetryableArticleError(error)
        });
        handledArticleUrls.add(item.url); // Will be durably queued before the checkpoint is committed.
        if (error.code === 'EXECUTION_BUDGET_EXHAUSTED') budgetExhausted = true;
      }
    }
  });
  await Promise.all(workers);

  const nextArticleCursors = advanceArticleCursors(
    groupedBatch.articleCursors,
    groupedBatch.sequentialByGroup,
    handledArticleUrls
  );
  const nextCandidateCursors = advanceArticleCursors(
    candidateWindow.candidateCursors,
    groupedBatch.sequentialByGroup,
    handledArticleUrls
  );
  let lastSuccessfulGroupUrl = null;
  for (const item of articleLinks) {
    if (successfulArticleUrls.has(item.url) || failedArticles.some(failed => failed.url === item.url)) lastSuccessfulGroupUrl = item.groupKey;
  }

  const posts = mergeNewsRecords([...safeFeedItems, ...details])
    .sort((a, b) => String(b.published_at || b.date || '').localeCompare(String(a.published_at || a.date || '')))
    .slice(0, 100);
  return {
    posts,
    nextCursor: articleLinks.length ? articleLinks[articleLinks.length - 1].url : (options.cursorUrl || null),
    nextArticleCursors,
    nextCandidateCursors,
    nextSitemapCursor,
    nextListingCursorUrl,
    nextGroupCursorUrl: lastSuccessfulGroupUrl || groupedBatch.nextGroupCursorUrl || candidateWindow.nextGroupCursorUrl || options.groupCursorUrl || null,
    candidateCount: orderedCandidates.length,
    attemptedArticleCount: articleLinks.length,
    successfulArticleCount: successfulArticleUrls.size,
    successfulArticleUrls: [...successfulArticleUrls],
    failedArticles,
    handledArticleUrls: [...handledArticleUrls],
    retryItemsAttempted: selectedRetries.length,
    sitemapFilesRead,
    listingPagesRead,
    feedsRead,
    sourceFailureCount,
    budgetExhausted: budgetExhausted || remainingMs() <= 250,
    executionDurationMs: Date.now() - startedAt,
    executionBudgetRemainingMs: remainingMs()
  };
}

async function discoverSite(baseUrl, extraSeeds = [], options = {}) {
  const batch = await discoverSiteBatch(baseUrl, extraSeeds, options);
  return batch.posts;
}

function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); } catch (_) { return value; }
}

function normalizeNewsRows(posts) {
  if (!Array.isArray(posts)) throw new Error('Danh sách tin không hợp lệ.');
  return posts.map(post => {
    const published = parsePublishedDate(post.published_at);
    const date = isValidIsoDate(post.date) ? post.date : (published ? vietnamDate(published) : null);
    return {
      title: cleanText(post.title || '').slice(0, 400),
      description: cleanText(post.description || '').slice(0, 900),
      url: String(post.url || ''),
      source: cleanText(post.source || SOURCE_CONFIG.institution || 'Đại học Tôn Đức Thắng').slice(0, 200),
      category: ['news', 'notice', 'activity'].includes(post.category) ? post.category : 'news',
      date,
      published_at: published ? published.toISOString() : null,
      image_url: secureImageUrl(post.image_url || '', post.url || DEFAULT_BASE_URL) || null,
      source_url: String(post.source_url || ''),
      source_lastmod: typeof post.source_lastmod === 'string' ? post.source_lastmod.slice(0, 80) : null,
      field_provenance: post.field_provenance && typeof post.field_provenance === 'object' && !Array.isArray(post.field_provenance)
        ? post.field_provenance : {},
      updated_at: new Date().toISOString()
    };
  }).filter(row => row.title && row.title.length >= 3 && row.url.length <= 2048 &&
    isOfficialTdtuUrl(row.url) && (!row.source_url || isOfficialTdtuUrl(row.source_url)));
}

async function saveToSupabase(posts, env = process.env) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY.');
  const supabaseBase = new URL(url);
  if (supabaseBase.protocol !== 'https:' || supabaseBase.username || supabaseBase.password) {
    throw new Error('SUPABASE_URL phải là HTTPS hợp lệ.');
  }
  const rows = normalizeNewsRows(posts);
  if (!rows.length) return { insertedOrUpdated: 0 };
  const result = await callSupabaseRpc('tdtu_news_upsert', { p_rows: rows }, env, 5000);
  const affected = Number(result);
  return { insertedOrUpdated: Number.isFinite(affected) ? affected : rows.length };
}

async function commitCrawlBatch(batch, lockToken, env = process.env) {
  if (!/^[\da-f-]{36}$/i.test(String(lockToken || ''))) throw new Error('Lock token không hợp lệ khi commit crawl batch.');
  const rows = normalizeNewsRows(batch.posts || []);
  const failures = (batch.failedArticles || []).filter(item => isOfficialTdtuUrl(item.url) && isOfficialTdtuUrl(item.source_group))
    .slice(0, 100).map(item => ({
      url: item.url,
      source_group: item.source_group,
      error: String(item.error || 'Unknown crawl failure').slice(0, 500),
      retryable: Boolean(item.retryable),
      max_attempts: DEFAULT_DISCOVERY.retryMaxAttempts,
      base_delay_seconds: DEFAULT_DISCOVERY.retryBaseDelaySeconds,
      max_delay_seconds: DEFAULT_DISCOVERY.retryMaxDelaySeconds
    }));
  const completed = [...new Set((batch.successfulArticleUrls || []).filter(isOfficialTdtuUrl))].slice(0, 100);
  const state = {
    articleCursors: batch.nextArticleCursors || {},
    candidateCursors: batch.nextCandidateCursors || {},
    sitemapCursorUrl: batch.nextSitemapCursor || null,
    listingCursorUrl: batch.nextListingCursorUrl || null,
    groupCursorUrl: batch.nextGroupCursorUrl || null
  };
  for (const cursor of [state.sitemapCursorUrl, state.listingCursorUrl, state.groupCursorUrl]) {
    if (cursor && !isOfficialTdtuUrl(cursor)) throw new Error('Checkpoint chứa URL ngoài domain TDTU.');
  }
  const cleanMap = value => {
    const cleaned = Object.create(null);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, target] of Object.entries(value).slice(-1000)) {
        if (isOfficialTdtuUrl(key) && isOfficialTdtuUrl(target)) cleaned[key] = target;
      }
    }
    return cleaned;
  };
  const result = await callSupabaseRpc('tdtu_news_commit_crawl_batch', {
    p_lock_token: lockToken,
    p_news_rows: rows,
    p_failed_rows: failures,
    p_successful_urls: completed,
    p_article_cursors: cleanMap(state.articleCursors),
    p_candidate_cursors: cleanMap(state.candidateCursors),
    p_sitemap_cursor_url: state.sitemapCursorUrl,
    p_listing_cursor_url: state.listingCursorUrl,
    p_group_cursor_url: state.groupCursorUrl
  }, env, 8000);
  if (!result || typeof result !== 'object' || result.committed !== true) {
    throw new Error('PostgreSQL did not confirm the atomic crawler batch commit.');
  }
  return {
    insertedOrUpdated: Number(result.saved) || 0,
    retriesQueued: Number(result.retry_enqueued) || 0,
    retryItemsCompleted: Number(result.retry_completed) || 0,
    committed: true
  };
}

function supabaseRestEndpoint(env = process.env, path) {
  const base = new URL(env.SUPABASE_URL || '');
  if (base.protocol !== 'https:' || base.username || base.password) {
    throw new Error('SUPABASE_URL phải là HTTPS hợp lệ.');
  }
  return new URL(`/rest/v1/${path}`, base.origin);
}

// New Supabase sb_secret_* values are API keys, not JWTs. Send them only
// as apikey; legacy service_role JWTs still require the Bearer header.
function supabaseApiHeaders(key, extra = {}) {
  const headers = { apikey: key, ...extra };
  if (!String(key).startsWith('sb_secret_')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function getCrawlerState(env = process.env) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY.');
  const endpoint = supabaseRestEndpoint(env, 'tdtu_news_crawler_state');
  endpoint.searchParams.set('select', 'cursor_url,sitemap_cursor_url,listing_cursor_url,article_cursors,candidate_cursors,group_cursor_url');
  endpoint.searchParams.set('id', 'eq.1');
  endpoint.searchParams.set('limit', '1');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(endpoint, {
      signal: controller.signal,
      headers: supabaseApiHeaders(key, { Accept: 'application/json' })
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Không đọc được trạng thái crawler (HTTP ${response.status}): ${body.slice(0, 250)}. Hãy chạy supabase/schema.sql phiên bản mới.`);
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Trạng thái crawler từ Supabase không hợp lệ.');
    const row = rows[0] || {};
    const articleCursors = Object.create(null);
    if (row.article_cursors && typeof row.article_cursors === 'object' && !Array.isArray(row.article_cursors)) {
      for (const [key, value] of Object.entries(row.article_cursors).slice(-1000)) {
        if (isOfficialTdtuUrl(key) && isOfficialTdtuUrl(value)) articleCursors[key] = value;
      }
    }
    const candidateCursors = Object.create(null);
    if (row.candidate_cursors && typeof row.candidate_cursors === 'object' && !Array.isArray(row.candidate_cursors)) {
      for (const [key, value] of Object.entries(row.candidate_cursors).slice(-1000)) {
        if (isOfficialTdtuUrl(key) && isOfficialTdtuUrl(value)) candidateCursors[key] = value;
      }
    }
    return {
      cursorUrl: isOfficialTdtuUrl(row.cursor_url) ? row.cursor_url : null,
      sitemapCursorUrl: isOfficialTdtuUrl(row.sitemap_cursor_url) ? row.sitemap_cursor_url : null,
      listingCursorUrl: isOfficialTdtuUrl(row.listing_cursor_url) ? row.listing_cursor_url : null,
      groupCursorUrl: isOfficialTdtuUrl(row.group_cursor_url) ? row.group_cursor_url : null,
      articleCursors,
      candidateCursors
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callSupabaseRpc(functionName, payload, env = process.env, timeoutMs = 7000) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY.');
  const endpoint = supabaseRestEndpoint(env, `rpc/${functionName}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: supabaseApiHeaders(key, {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      }),
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Supabase RPC ${functionName} lỗi HTTP ${response.status}: ${body.slice(0, 300)}. Hãy chạy supabase/schema.sql phiên bản mới.`);
    }
    const text = await response.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch (_) { throw new Error(`Supabase RPC ${functionName} trả dữ liệu không hợp lệ.`); }
  } finally {
    clearTimeout(timer);
  }
}

async function acquireCrawlerLock(lockToken, leaseSeconds = 120, env = process.env) {
  if (!/^[\da-f-]{36}$/i.test(String(lockToken || ''))) throw new Error('Lock token không hợp lệ.');
  const result = await callSupabaseRpc('tdtu_news_acquire_lock', {
    p_lock_token: lockToken,
    p_lease_seconds: Math.max(30, Math.min(180, Number(leaseSeconds) || 120))
  }, env, 4500);
  return result === true || result === 1 || (Array.isArray(result) && result[0] === true);
}

async function releaseCrawlerLock(lockToken, env = process.env) {
  if (!/^[\da-f-]{36}$/i.test(String(lockToken || ''))) return false;
  const result = await callSupabaseRpc('tdtu_news_release_lock', { p_lock_token: lockToken }, env, 3000);
  return result === true || result === 1 || (Array.isArray(result) && result[0] === true);
}

async function saveCrawlerState(state, lockToken, env = process.env) {
  if (!/^[\da-f-]{36}$/i.test(String(lockToken || ''))) throw new Error('Lock token không hợp lệ khi commit checkpoint.');
  const sitemapCursorUrl = state?.sitemapCursorUrl || null;
  const groupCursorUrl = state?.groupCursorUrl || null;
  const articleCursors = state?.articleCursors;
  const candidateCursors = state?.candidateCursors;
  if (sitemapCursorUrl && !isOfficialTdtuUrl(sitemapCursorUrl)) throw new Error('Sitemap cursor phải là URL HTTPS thuộc domain TDTU.');
  if (groupCursorUrl && !isOfficialTdtuUrl(groupCursorUrl)) throw new Error('Group cursor phải là URL HTTPS thuộc domain TDTU.');
  const cleanMap = value => {
    const cleaned = Object.create(null);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, target] of Object.entries(value).slice(-1000)) {
        if (isOfficialTdtuUrl(key) && isOfficialTdtuUrl(target)) cleaned[key] = target;
      }
    }
    return cleaned;
  };
  const cleanArticleCursors = cleanMap(articleCursors);
  const cleanCandidateCursors = cleanMap(candidateCursors);
  const result = await callSupabaseRpc('tdtu_news_commit_checkpoint', {
    p_lock_token: lockToken,
    p_article_cursors: cleanArticleCursors,
    p_candidate_cursors: cleanCandidateCursors,
    p_sitemap_cursor_url: sitemapCursorUrl,
    p_group_cursor_url: groupCursorUrl
  }, env, 7000);
  const committed = result === true || result === 1 || (Array.isArray(result) && result[0] === true);
  if (!committed) throw new Error('Crawler lock đã hết hạn hoặc không còn thuộc worker này; checkpoint không được ghi để tránh ghi đè tiến độ worker khác.');
  return { articleCursors: cleanArticleCursors, candidateCursors: cleanCandidateCursors, sitemapCursorUrl, groupCursorUrl, committed: true };
}

async function getDueRetryItems(limit = 12, env = process.env) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY.');
  const endpoint = supabaseRestEndpoint(env, 'tdtu_news_retry_queue');
  endpoint.searchParams.set('select', 'url,source_group,attempt_count,max_attempts,next_attempt_at,last_error');
  endpoint.searchParams.set('status', 'eq.pending');
  endpoint.searchParams.set('next_attempt_at', `lte.${new Date().toISOString()}`);
  endpoint.searchParams.set('order', 'next_attempt_at.asc');
  endpoint.searchParams.set('limit', String(Math.max(1, Math.min(50, Number(limit) || 12))));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(endpoint, {
      signal: controller.signal,
      headers: supabaseApiHeaders(key, { Accept: 'application/json' })
    });
    if (!response.ok) throw new Error(`Không đọc được retry queue (HTTP ${response.status}). Hãy chạy schema v1.6.0 hoặc migration tương ứng.`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Retry queue trả dữ liệu không hợp lệ.');
    return rows.filter(row => isOfficialTdtuUrl(row.url) && isOfficialTdtuUrl(row.source_group))
      .map(row => ({ url: row.url, source_group: row.source_group, attempt_count: Number(row.attempt_count) || 0 }));
  } finally { clearTimeout(timer); }
}

async function persistRetryResults(failedArticles = [], successfulUrls = [], env = process.env) {
  const cleanFailures = (failedArticles || []).filter(item => isOfficialTdtuUrl(item.url) && isOfficialTdtuUrl(item.source_group))
    .slice(0, 100).map(item => ({
      url: item.url,
      source_group: item.source_group,
      error: String(item.error || 'Unknown crawl failure').slice(0, 500),
      retryable: Boolean(item.retryable),
      max_attempts: DEFAULT_DISCOVERY.retryMaxAttempts,
      base_delay_seconds: DEFAULT_DISCOVERY.retryBaseDelaySeconds,
      max_delay_seconds: DEFAULT_DISCOVERY.retryMaxDelaySeconds
    }));
  const completed = [...new Set((successfulUrls || []).filter(isOfficialTdtuUrl))].slice(0, 100);
  if (cleanFailures.length) {
    await callSupabaseRpc('tdtu_news_retry_enqueue', { p_rows: cleanFailures }, env, 7000);
  }
  if (completed.length) {
    await callSupabaseRpc('tdtu_news_retry_complete', { p_urls: completed }, env, 7000);
  }
  return { enqueued: cleanFailures.length, completed: completed.length };
}

async function recordCrawlerRun(run, env = process.env) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY.');
  const endpoint = supabaseRestEndpoint(env, 'tdtu_news_crawl_runs');
  const row = {
    started_at: run.startedAt || new Date().toISOString(),
    completed_at: run.completedAt || new Date().toISOString(),
    status: ['success', 'partial', 'failed', 'skipped'].includes(run.status) ? run.status : 'failed',
    duration_ms: Math.max(0, Math.min(600000, Number(run.durationMs) || 0)),
    source: String(run.source || DEFAULT_BASE_URL).slice(0, 500),
    sitemap_files_read: Math.max(0, Number(run.sitemapFilesRead) || 0),
    source_failure_count: Math.max(0, Number(run.sourceFailureCount) || 0),
    listing_pages_read: Math.max(0, Number(run.listingPagesRead) || 0),
    feeds_read: Math.max(0, Number(run.feedsRead) || 0),
    candidate_count: Math.max(0, Number(run.candidateCount) || 0),
    attempted_count: Math.max(0, Number(run.attemptedCount) || 0),
    successful_count: Math.max(0, Number(run.successfulCount) || 0),
    failed_count: Math.max(0, Number(run.failedCount) || 0),
    retry_count: Math.max(0, Number(run.retryCount) || 0),
    inserted_or_updated: Math.max(0, Number(run.insertedOrUpdated) || 0),
    budget_exhausted: Boolean(run.budgetExhausted),
    error_summary: String(run.errorSummary || '').slice(0, 1000)
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST', signal: controller.signal,
      headers: supabaseApiHeaders(key, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify(row)
    });
    if (!response.ok) throw new Error(`Không ghi được lịch sử crawler (HTTP ${response.status}).`);
    return true;
  } finally { clearTimeout(timer); }
}

async function getCrawlerMonitoring(limit = 20, env = process.env) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY.');
  const endpoint = supabaseRestEndpoint(env, 'tdtu_news_crawl_runs');
  endpoint.searchParams.set('select', 'id,started_at,completed_at,status,duration_ms,sitemap_files_read,source_failure_count,listing_pages_read,feeds_read,candidate_count,attempted_count,successful_count,failed_count,retry_count,inserted_or_updated,budget_exhausted,error_summary');
  endpoint.searchParams.set('order', 'started_at.desc');
  endpoint.searchParams.set('limit', String(Math.max(1, Math.min(50, Number(limit) || 20))));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  const headers = supabaseApiHeaders(key, { Accept: 'application/json' });
  const countStatus = async status => {
    const countUrl = supabaseRestEndpoint(env, 'tdtu_news_retry_queue');
    countUrl.searchParams.set('select', 'url');
    countUrl.searchParams.set('status', `eq.${status}`);
    countUrl.searchParams.set('limit', '1');
    const response = await fetch(countUrl, {
      signal: controller.signal,
      headers: { ...headers, Prefer: 'count=exact', Range: '0-0' }
    });
    if (!response.ok) return null;
    const contentRange = response.headers.get('content-range') || '';
    const match = contentRange.match(/\/(\d+|\*)$/);
    return match && match[1] !== '*' ? Number(match[1]) : null;
  };
  try {
    const [runsResponse, pending, deadLetter] = await Promise.all([
      fetch(endpoint, { signal: controller.signal, headers }),
      countStatus('pending'),
      countStatus('dead')
    ]);
    if (!runsResponse.ok) throw new Error(`Không đọc được lịch sử crawler (HTTP ${runsResponse.status}).`);
    const runs = await runsResponse.json();
    if (!Array.isArray(runs)) throw new Error('Lịch sử crawler không hợp lệ.');
    return { runs, retryQueue: { pending, deadLetter } };
  } finally { clearTimeout(timer); }
}

module.exports = {
  DEFAULT_BASE_URL,
  DEFAULT_DISCOVERY,
  cleanText,
  normalizeText,
  parsePublishedDate,
  normalizeLastmod,
  isOfficialTdtuUrl,
  isValidIsoDate,
  canonicalizeUrl,
  secureImageUrl,
  extractSitemapEntries,
  extractSitemapLocations,
  extractLinks,
  parseRobotsTxt,
  isAllowedByRobots,
  extractArticle,
  parseFeed,
  inferCategory,
  isAllowedHost,
  isAllowedUrlScope,
  fetchText,
  discoverSite,
  discoverSiteBatch,
  selectCandidateBatch,
  selectRotatingWindow,
  selectGroupedCandidateBatch,
  selectCandidateWindow,
  selectRetryItemsFairly,
  limitCandidatesFairly,
  advanceArticleCursors,
  recordFieldScore,
  mergeNewsRecords,
  normalizeNewsRows,
  saveToSupabase,
  commitCrawlBatch,
  getCrawlerState,
  saveCrawlerState,
  acquireCrawlerLock,
  releaseCrawlerLock,
  getDueRetryItems,
  persistRetryResults,
  recordCrawlerRun,
  getCrawlerMonitoring,
  callSupabaseRpc,
  vietnamDate
};
