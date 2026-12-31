'use strict';

const FACEBOOK_HOSTS = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com']);
const ACTIVITY_KEYWORDS = [
  /điểm\s*rèn\s*luyện|đrl|cộng\s*điểm|tích\s*lũy\s*điểm|minh\s*chứng/i,
  /tình\s*nguyện|hiến\s*máu|chủ\s*nhật\s*xanh|tiếp\s*sức/i,
  /hội\s*thảo|tọa\s*đàm|workshop|seminar|talk\s*show|talkshow/i,
  /cuộc\s*thi|ngày\s*hội|sự\s*kiện|hoạt\s*động|chương\s*trình/i,
  /đăng\s*ký\s*tham\s*gia|mời\s*tham\s*gia|tham\s*gia\s*ngay|tuyển\s*cộng\s*tác\s*viên/i,
  /văn\s*hóa|thể\s*thao|học\s*thuật|đoàn\s*thanh\s*niên|hội\s*sinh\s*viên/i
];

function safeFacebookUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return url.protocol === 'https:' && FACEBOOK_HOSTS.has(host) &&
      !url.username && !url.password && !url.port && !url.hash && url.pathname.length > 1;
  } catch (_) {
    return false;
  }
}

function normalizeFacebookUrl(value) {
  if (!safeFacebookUrl(value)) throw new Error('URL phải là liên kết HTTPS hợp lệ của Facebook Page hoặc Group.');
  const url = new URL(String(value).trim());
  url.hostname = 'www.facebook.com';
  if (url.pathname.toLowerCase() === '/profile.php' && url.searchParams.has('id')) {
    const id = url.searchParams.get('id');
    url.search = '';
    url.searchParams.set('id', id);
  } else {
    url.search = '';
  }
  url.hash = '';
  return url.href.replace(/\/$/, '');
}

function derivePageIdentifier(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.pathname.toLowerCase() === '/profile.php') return url.searchParams.get('id') || '';
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0]?.toLowerCase() === 'pages' && parts.length >= 3) return parts[2];
    if (parts[0]?.toLowerCase() === 'people' && parts.length >= 3) return parts[2];
    if (parts[0]?.toLowerCase() === 'groups') return '';
    return parts[0] || '';
  } catch (_) {
    return '';
  }
}

function normalizeSocialSource(input = {}) {
  const sourceType = input.source_type === 'group' ? 'group' : 'page';
  const name = String(input.name || '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 120) throw new Error('Tên nguồn phải có từ 1 đến 120 ký tự.');
  const rawUrl = String(input.url || '').trim();
  const url = normalizeFacebookUrl(rawUrl);
  const path = new URL(url).pathname.toLowerCase();
  if (sourceType === 'page' && path.startsWith('/groups/')) throw new Error('URL này là Group; hãy chọn loại nguồn Group.');
  const requestedMode = input.collect_mode === 'meta_graph' ? 'meta_graph' : 'manual';
  const collectMode = sourceType === 'page' ? requestedMode : 'manual';
  const externalId = String(input.external_id || derivePageIdentifier(rawUrl)).trim();
  if (sourceType === 'page' && collectMode === 'meta_graph' && !/^[A-Za-z0-9._-]{2,100}$/.test(externalId)) {
    throw new Error('Page ID/username không hợp lệ. Hãy nhập ID số hoặc username của Facebook Page.');
  }
  if (sourceType === 'group' && !/^\/groups\//i.test(new URL(url).pathname)) {
    throw new Error('Nguồn loại Group phải có URL dạng facebook.com/groups/...');
  }
  return {
    platform: 'facebook',
    source_type: sourceType,
    name,
    url,
    external_id: sourceType === 'page' && collectMode === 'meta_graph' ? externalId : null,
    collect_mode: collectMode,
    active: input.active !== false
  };
}

function safeFacebookPostUrl(value) {
  if (!safeFacebookUrl(value)) return false;
  try {
    const path = new URL(String(value)).pathname.toLowerCase();
    return /\/(posts|permalink|photo\.php|watch|videos|reel|reels)\//.test(`${path}/`) ||
      path.includes('/posts/') || path === '/watch' || path === '/photo.php';
  } catch (_) {
    return false;
  }
}

function isPotentialDrlActivity(message) {
  const text = String(message || '').trim();
  if (text.length < 20) return false;
  return ACTIVITY_KEYWORDS.some(pattern => pattern.test(text));
}

function vietnamDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const mapped = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${mapped.year}-${mapped.month}-${mapped.day}`;
}

function toActivityRows(source, graphPosts = []) {
  const rows = [];
  for (const post of graphPosts) {
    const message = String(post?.message || '').trim();
    const permalink = String(post?.permalink_url || '').trim();
    const publishedAt = post?.created_time && !Number.isNaN(Date.parse(post.created_time))
      ? new Date(post.created_time).toISOString() : null;
    if (!message || !publishedAt || !safeFacebookPostUrl(permalink) || !isPotentialDrlActivity(message)) continue;
    const firstLine = message.split(/\r?\n/).map(line => line.trim()).find(Boolean) || message;
    const title = firstLine.replace(/\s+/g, ' ').slice(0, 180) || `Hoạt động từ ${source.name}`;
    const imageUrl = (() => {
      try {
        const url = new URL(String(post.full_picture || ''));
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
      } catch (_) { return null; }
    })();
    rows.push({
      title,
      description: message.slice(0, 4000),
      url: permalink,
      source: `Facebook · ${source.name}`.slice(0, 200),
      source_url: source.url,
      source_kind: 'facebook_page',
      category: 'activity',
      date: vietnamDate(publishedAt),
      published_at: publishedAt,
      image_url: imageUrl,
      source_lastmod: publishedAt,
      field_provenance: {
        social: {
          platform: 'facebook',
          source_id: source.id,
          source_type: 'page',
          classifier: 'keyword-v1',
          review_required: true
        }
      }
    });
  }
  return rows;
}

module.exports = {
  safeFacebookUrl,
  normalizeFacebookUrl,
  derivePageIdentifier,
  normalizeSocialSource,
  safeFacebookPostUrl,
  isPotentialDrlActivity,
  vietnamDate,
  toActivityRows
};
