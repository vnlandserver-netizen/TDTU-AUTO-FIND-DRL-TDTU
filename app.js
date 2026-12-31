(() => {
  'use strict';

  const CONFIG = window.TDTU_HUB_CONFIG || { criteria: [], officialWebsite: 'https://tdtu.edu.vn/' };
  const STORAGE_KEY = 'tdtu-hub-local-v1';
  const DEFAULT_SEMESTER = 'Học kỳ 1 · Năm học 2026–2027';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const dialog = $('#appDialog');
  let state = loadState();
  let lastPersistedState = JSON.stringify(state);
  let activePage = 'overview';
  let newsFilter = 'all';
  let newsSortDesc = true;
  let newsCategoryFilter = 'all';
  let calendarFilter = 'mine';
  let calendarCursor = new Date();
  calendarCursor.setDate(1);
  let selectedDate = localISODate(new Date());
  let currentDialogSubmit = null;
  let toastTimer = null;
  let searchQuery = '';
  let remotePosts = [];
  let adminSessionAuthenticated = false; // Server verifies an HttpOnly cookie; no admin token is kept in frontend state.
  let activeAdminSessionRenderer = null;
  let newsSyncMessage = 'Đang kết nối nguồn tin tự động…';
  let newsSyncTone = 'loading';
  const REMOTE_NEWS_CACHE_KEY = 'tdtu-hub-remote-news-cache-v1';

  function defaultSemester(name) {
    return { name, entries: [], events: [] };
  }

  function newState() {
    const name = DEFAULT_SEMESTER;
    const semesters = Object.create(null);
    semesters[name] = defaultSemester(name);
    return {
      version: 1,
      currentSemester: name,
      semesters,
      posts: [],
      trash: [],
      feedback: [],
      preferences: { theme: 'light' }
    };
  }

  function isPlainRecord(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
  }

  function validISODate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    const [year, month, day] = String(value).split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  function safeStoredText(value, maxLength = 2000) {
    return String(value ?? '').slice(0, maxLength);
  }

  function sanitizePost(post) {
    if (!isPlainRecord(post) || !String(post.title || '').trim()) return null;
    const type = ['news', 'notice', 'activity'].includes(post.type) ? post.type : 'news';
    return {
      id: safeStoredText(post.id || uid(), 120),
      type,
      date: validISODate(post.date) ? post.date : '',
      title: safeStoredText(post.title, 400),
      source: safeStoredText(post.source, 200),
      url: safeURL(post.url),
      category: safeStoredText(post.category, 40),
      description: safeStoredText(post.description, 3000),
      updatedAt: Number(post.updatedAt) || Date.now()
    };
  }

  function sanitizeEntry(entry) {
    if (!isPlainRecord(entry) || !String(entry.title || '').trim()) return null;
    const points = Number(entry.points);
    const validCategory = currentCategories().some(category => category.id === entry.category)
      ? entry.category : (currentCategories()[0]?.id || '');
    return {
      id: safeStoredText(entry.id || uid(), 120),
      title: safeStoredText(entry.title, 400),
      category: safeStoredText(validCategory, 40),
      points: Number.isFinite(points) ? Math.max(0, Math.min(100, points)) : 0,
      date: validISODate(entry.date) ? entry.date : '',
      status: entry.status === 'confirmed' ? 'confirmed' : 'pending',
      evidence: safeURL(entry.evidence),
      note: safeStoredText(entry.note, 3000)
    };
  }

  function sanitizeEvent(event) {
    if (!isPlainRecord(event) || !String(event.name || '').trim()) return null;
    const plannedPoints = Number(event.plannedPoints);
    const validCategory = currentCategories().some(category => category.id === event.category)
      ? event.category : (currentCategories()[0]?.id || '');
    return {
      id: safeStoredText(event.id || uid(), 120),
      name: safeStoredText(event.name, 400),
      date: validISODate(event.date) ? event.date : '',
      time: safeStoredText(event.time, 80),
      place: safeStoredText(event.place, 300),
      type: event.type === 'university' ? 'university' : 'mine',
      category: safeStoredText(validCategory, 40),
      plannedPoints: Number.isFinite(plannedPoints) ? Math.max(0, Math.min(100, plannedPoints)) : 0,
      link: safeURL(event.link),
      status: event.status === 'done' ? 'done' : 'planned',
      entryId: safeStoredText(event.entryId, 120)
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return newState();
      const parsed = JSON.parse(raw);
      if (!isPlainRecord(parsed) || !isPlainRecord(parsed.semesters)) return newState();

      // A null-prototype map prevents names such as 'toString' or 'constructor'
      // from resolving to inherited JavaScript properties.
      const semesters = Object.create(null);
      Object.entries(parsed.semesters).forEach(([name, semester]) => {
        if (!name || name === '__proto__' || !isPlainRecord(semester)) return;
        semesters[name.slice(0, 120)] = {
          name: name.slice(0, 120),
          entries: Array.isArray(semester.entries) ? semester.entries.map(sanitizeEntry).filter(Boolean) : [],
          events: Array.isArray(semester.events) ? semester.events.map(sanitizeEvent).filter(Boolean) : []
        };
      });
      if (!Object.keys(semesters).length) semesters[DEFAULT_SEMESTER] = defaultSemester(DEFAULT_SEMESTER);

      const currentSemester = typeof parsed.currentSemester === 'string' && Object.prototype.hasOwnProperty.call(semesters, parsed.currentSemester)
        ? parsed.currentSemester
        : Object.keys(semesters)[0];
      const feedback = Array.isArray(parsed.feedback)
        ? parsed.feedback.filter(isPlainRecord).slice(0, 500).map(item => ({
          id: safeStoredText(item.id || uid(), 120),
          kind: ['bug', 'content', 'suggestion', 'other'].includes(item.kind) ? item.kind : 'other',
          message: safeStoredText(item.message, 5000),
          date: safeStoredText(item.date, 80)
        }))
        : [];
      const trash = Array.isArray(parsed.trash)
        ? parsed.trash.filter(item => isPlainRecord(item) && ['post', 'entry', 'event'].includes(item.kind) && isPlainRecord(item.item))
          .slice(0, 150)
          .map(item => ({
            id: safeStoredText(item.id || uid(), 120),
            kind: item.kind,
            item: item.kind === 'post' ? sanitizePost(item.item) : item.kind === 'entry' ? sanitizeEntry(item.item) : sanitizeEvent(item.item),
            semesterName: safeStoredText(item.semesterName, 120),
            deletedAt: Number(item.deletedAt) || Date.now()
          })).filter(item => item.item)
        : [];

      return {
        version: 1,
        currentSemester,
        semesters,
        posts: Array.isArray(parsed.posts) ? parsed.posts.map(sanitizePost).filter(Boolean).slice(0, 1000) : [],
        trash,
        feedback,
        preferences: { theme: parsed.preferences?.theme === 'dark' ? 'dark' : 'light' }
      };
    } catch (error) {
      console.warn('Không đọc được dữ liệu đã lưu:', error);
      return newState();
    }
  }

  function saveState() {
    try {
      const serialized = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, serialized);
      lastPersistedState = serialized;
      return true;
    } catch (error) {
      console.error('Không thể lưu dữ liệu:', error);
      // Roll back the in-memory mutation so the interface never pretends an
      // unsaved change was committed when storage is full or unavailable.
      try { state = JSON.parse(lastPersistedState); } catch (_) { state = newState(); }
      renderAll();
      toast('Không thể lưu. Thay đổi vừa thực hiện đã được hoàn tác vì bộ nhớ trình duyệt không khả dụng hoặc đã đầy.', true);
      return false;
    }
  }

  function sem() {
    return state.semesters[state.currentSemester];
  }

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function localISODate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function isoDateInVietnam(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function dateFromISO(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatDate(value, options = {}) {
    const date = dateFromISO(value);
    if (!date) return 'Chưa có ngày';
    return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: options.year === false ? undefined : 'numeric' }).format(date);
  }

  function formatLongDate(value) {
    const date = dateFromISO(value);
    if (!date) return 'Ngày chưa xác định';
    return new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  }

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  function safeURL(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (!/^https?:\/\//i.test(raw)) return '';
    try {
      const url = new URL(raw);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  function toast(message, isError = false) {
    const region = $('#toastRegion');
    if (!region) return;
    const node = document.createElement('div');
    node.className = `toast${isError ? ' error' : ''}`;
    node.textContent = message;
    region.appendChild(node);
    window.setTimeout(() => node.remove(), 3200);
  }

  function showDialog(title, eyebrow, contentHTML, submitLabel, onSubmit, options = {}) {
    $('#dialogTitle').textContent = title;
    $('#dialogEyebrow').textContent = eyebrow || 'TDTU HUB';
    $('#dialogContent').innerHTML = contentHTML;
    const actions = $('#dialogActions');
    actions.innerHTML = `${options.dangerLabel ? `<button type="button" class="dialog-danger" id="dialogDanger">${escapeHTML(options.dangerLabel)}</button>` : ''}<span style="flex:1"></span><button type="button" class="dialog-secondary" id="dialogCancel">Hủy</button>${submitLabel ? `<button type="button" class="dialog-primary" id="dialogSubmit">${escapeHTML(submitLabel)}</button>` : ''}`;
    currentDialogSubmit = onSubmit || null;
    $('#dialogCancel').addEventListener('click', () => dialog.close());
    const submitButton = $('#dialogSubmit');
    if (submitButton) submitButton.addEventListener('click', () => {
      if (typeof currentDialogSubmit === 'function') currentDialogSubmit();
    });
    const dangerButton = $('#dialogDanger');
    if (dangerButton && options.onDanger) dangerButton.addEventListener('click', options.onDanger);
    if (!dialog.open) dialog.showModal();
  }

  function field(label, name, type = 'text', value = '', opts = {}) {
    const full = opts.full ? ' full' : '';
    const id = `field-${name}`;
    const required = opts.required ? ' required' : '';
    const placeholder = opts.placeholder ? ` placeholder="${escapeHTML(opts.placeholder)}"` : '';
    if (type === 'select') {
      const optionsHTML = (opts.options || []).map(option => `<option value="${escapeHTML(option.value)}" ${String(option.value) === String(value) ? 'selected' : ''}>${escapeHTML(option.label)}</option>`).join('');
      return `<div class="form-field${full}"><label for="${id}">${escapeHTML(label)}</label><select id="${id}" name="${name}"${required}>${optionsHTML}</select>${opts.hint ? `<p class="form-hint">${escapeHTML(opts.hint)}</p>` : ''}</div>`;
    }
    if (type === 'textarea') {
      return `<div class="form-field${full}"><label for="${id}">${escapeHTML(label)}</label><textarea id="${id}" name="${name}"${required}${placeholder}>${escapeHTML(value)}</textarea>${opts.hint ? `<p class="form-hint">${escapeHTML(opts.hint)}</p>` : ''}</div>`;
    }
    return `<div class="form-field${full}"><label for="${id}">${escapeHTML(label)}</label><input id="${id}" name="${name}" type="${type}" value="${escapeHTML(value)}"${required}${placeholder}${opts.min !== undefined ? ` min="${opts.min}"` : ''}${opts.max !== undefined ? ` max="${opts.max}"` : ''}${opts.step !== undefined ? ` step="${opts.step}"` : ''}>${opts.hint ? `<p class="form-hint">${escapeHTML(opts.hint)}</p>` : ''}</div>`;
  }

  function getFormValue(name) {
    const element = $(`[name="${name}"]`, dialog);
    return element ? element.value.trim() : '';
  }

  function currentCategories() {
    return Array.isArray(CONFIG.criteria) ? CONFIG.criteria : [];
  }

  function categoryOptions() {
    return currentCategories().map(cat => ({ value: cat.id, label: `Mục ${cat.id} · ${cat.shortName || cat.name}` }));
  }

  function categoryById(id) {
    return currentCategories().find(cat => cat.id === id) || currentCategories()[0] || { id: '?', name: 'Chưa phân loại', max: 0, shortName: 'Khác' };
  }

  function pointsSummary(semester = sem()) {
    const confirmed = {};
    const pending = {};
    currentCategories().forEach(cat => { confirmed[cat.id] = 0; pending[cat.id] = 0; });
    (semester.entries || []).forEach(entry => {
      const target = entry.status === 'confirmed' ? confirmed : pending;
      if (target[entry.category] !== undefined) target[entry.category] += Math.max(0, Number(entry.points) || 0);
    });
    const capped = {};
    currentCategories().forEach(cat => { capped[cat.id] = Math.min(cat.max, confirmed[cat.id] || 0); });
    const total = Object.values(capped).reduce((sum, value) => sum + value, 0);
    const pendingTotal = Object.values(pending).reduce((sum, value) => sum + value, 0);
    return { confirmed, pending, capped, total, pendingTotal };
  }

  function syncLinkedEventStatus(entryId, isConfirmed) {
    if (!entryId || !sem()) return;
    sem().events = sem().events.map(event => event.entryId === entryId
      ? { ...event, status: isConfirmed ? 'done' : 'planned' }
      : event);
  }

  function allPosts() {
    const merged = new Map();
    [...remotePosts, ...(Array.isArray(state.posts) ? state.posts : [])].forEach(post => {
      const key = post.url ? String(post.url).replace(/\/$/, '') : `id:${post.id}`;
      if (!merged.has(key) || !post.isRemote) merged.set(key, post);
    });
    return [...merged.values()];
  }

  function setNewsSync(message, tone = 'muted') {
    newsSyncMessage = message;
    newsSyncTone = tone;
    const node = $('#newsSyncStatus');
    if (node) {
      node.textContent = message;
      node.dataset.tone = tone;
    }
  }

  function sanitizeRemotePost(post) {
    if (!isPlainRecord(post) || !String(post.title || '').trim()) return null;
    const rawType = post.type || post.category;
    const publishedAt = post.published_at && !Number.isNaN(Date.parse(post.published_at))
      ? new Date(post.published_at).toISOString() : '';
    return {
      id: safeStoredText(post.id || post.url || uid(), 500),
      title: safeStoredText(post.title, 400),
      source: safeStoredText(post.source, 200),
      url: safeURL(post.url),
      image_url: safeURL(post.image_url),
      description: safeStoredText(post.description, 3000),
      type: ['news', 'notice', 'activity'].includes(rawType) ? rawType : 'news',
      category: '',
      date: validISODate(post.date) ? post.date : (publishedAt ? isoDateInVietnam(publishedAt) : ''),
      publishedAt,
      isRemote: true,
      sourceKind: ['facebook_page', 'manual'].includes(post.source_kind) ? post.source_kind : 'tdtu_website',
      sourceUrl: safeURL(post.source_url),
      intelligence: (() => {
        const item = isPlainRecord(post.intelligence) ? post.intelligence : null;
        if (!item) return null;
        const date = value => validISODate(value) ? value : null;
        return {
          classification: ['activity', 'not_activity', 'uncertain'].includes(item.classification) ? item.classification : 'uncertain',
          activityType: safeStoredText(item.activity_type || 'other', 40),
          eventDate: date(item.event_date),
          registrationDeadline: date(item.registration_deadline),
          location: safeStoredText(item.location, 180),
          organizer: safeStoredText(item.organizer, 180),
          suggestedCriterion: ['I', 'II', 'III', 'IV', 'V'].includes(item.suggested_criterion) ? item.suggested_criterion : '',
          confidence: Math.min(1, Math.max(0, Number(item.confidence) || 0)),
          summary: safeStoredText(item.summary, 700),
          provider: ['gemini', 'groq'].includes(item.provider) ? item.provider : 'rules',
          reviewStatus: ['pending', 'relevant', 'irrelevant'].includes(item.review_status) ? item.review_status : 'pending',
          registrationUrl: safeURL(item.registration_url)
        };
      })()
    };
  }

  function restoreRemoteNewsCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(REMOTE_NEWS_CACHE_KEY) || '[]');
      remotePosts = Array.isArray(cached) ? cached.map(sanitizeRemotePost).filter(Boolean).slice(0, 100) : [];
    } catch (_) {
      remotePosts = [];
    }
  }

  async function loadRemoteNews(showToast = false) {
    const button = $('#refreshNewsBtn');
    if (button) { button.disabled = true; button.classList.add('is-loading'); }
    setNewsSync('Đang đồng bộ tin từ máy chủ…', 'loading');
    try {
      const controller = new AbortController();
      const requestTimer = window.setTimeout(() => controller.abort(), 12000);
      let response;
      let payload;
      try {
        response = await fetch('/api/news?limit=80', { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        payload = await response.json();
      } finally {
        window.clearTimeout(requestTimer);
      }
      if (!isPlainRecord(payload)) throw new Error('Máy chủ trả về dữ liệu không hợp lệ.');
      if (!payload.configured) {
        setNewsSync('Máy chủ tin tự động chưa được cấu hình.', 'warning');
        if (showToast) toast('Chưa cấu hình Supabase cho nguồn tin tự động.', true);
        return;
      }
      if (!payload.ok) throw new Error(payload.message || 'Không tải được tin.');
      remotePosts = (Array.isArray(payload.posts) ? payload.posts : [])
        .map(post => sanitizeRemotePost(post))
        .filter(Boolean)
        .slice(0, 100);
      try { localStorage.setItem(REMOTE_NEWS_CACHE_KEY, JSON.stringify(remotePosts)); } catch (_) { /* cache is optional */ }
      const fetchedAt = payload.fetchedAt && !Number.isNaN(Date.parse(payload.fetchedAt)) ? new Date(payload.fetchedAt) : new Date();
      setNewsSync(`Tự động: ${remotePosts.length} bài · tải lúc ${new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' }).format(fetchedAt)}`, 'success');
      renderAll();
      if (showToast) toast(`Đã tải ${remotePosts.length} tin từ máy chủ.`);
    } catch (error) {
      console.warn('Không tải được tin TDTU:', error);
      if (remotePosts.length) {
        setNewsSync(`Không kết nối được máy chủ · đang hiển thị ${remotePosts.length} tin đã lưu gần nhất.`, 'warning');
      } else {
        setNewsSync('Chưa kết nối được nguồn tin tự động.', 'warning');
      }
      if (showToast) toast('Không thể tải tin tự động. Kiểm tra cấu hình máy chủ.', true);
    } finally {
      if (button) { button.disabled = false; button.classList.remove('is-loading'); }
    }
  }

  function labelForType(type) {
    return ({ news: 'Tin mới', activity: 'Hoạt động & ĐRL', notice: 'Thông báo' })[type] || 'Nội dung';
  }

  function iconForType(type) {
    return ({ news: '▤', activity: '✦', notice: '◉' })[type] || '▤';
  }

  function intelligenceBadge(post) {
    if (post.sourceKind !== 'facebook_page') return '';
    const intel = post.intelligence;
    if (!intel) return '<span class="intel-tag waiting">CHỜ PHÂN TÍCH</span>';
    const prefix = intel.provider === 'gemini' ? 'GEMINI' : intel.provider === 'groq' ? 'GROQ' : 'BỘ LỌC';
    const label = intel.classification === 'activity' ? `${prefix} · CÓ DẤU HIỆU HOẠT ĐỘNG` : intel.classification === 'not_activity' ? `${prefix} · CÓ THỂ KHÔNG PHẢI HOẠT ĐỘNG` : `${prefix} · CẦN XEM XÉT`;
    const tone = intel.classification === 'activity' ? 'candidate' : intel.classification === 'not_activity' ? 'not-activity' : 'waiting';
    return `<span class="intel-tag ${tone}">${label}</span>`;
  }

  function intelligenceDetails(intel) {
    if (!intel) return '<div class="settings-notice">Bài đăng đang chờ hệ thống phân tích. Khi hoàn tất, thông tin trích xuất sẽ xuất hiện tại đây.</div>';
    const kindLabels = { volunteer: 'Tình nguyện', academic: 'Học thuật', competition: 'Cuộc thi', sports: 'Thể thao', culture: 'Văn hóa', blood_donation: 'Hiến máu', club: 'Câu lạc bộ', event: 'Sự kiện', recruitment: 'Tuyển thành viên', other: 'Khác' };
    const criterion = intel.suggestedCriterion ? `Mục ${intel.suggestedCriterion} (gợi ý)` : 'Chưa xác định';
    const provider = intel.provider === 'gemini' ? 'Gemini AI' : intel.provider === 'groq' ? 'Groq AI' : 'Bộ quy tắc';
    const rows = [
      ['Phân loại', intel.classification === 'activity' ? 'Có dấu hiệu là hoạt động' : intel.classification === 'not_activity' ? 'Có thể không phải hoạt động' : 'Chưa đủ thông tin'],
      ['Loại hoạt động', kindLabels[intel.activityType] || 'Khác'],
      ['Ngày diễn ra', intel.eventDate ? formatDate(intel.eventDate) : 'Không tìm thấy'],
      ['Hạn đăng ký', intel.registrationDeadline ? formatDate(intel.registrationDeadline) : 'Không tìm thấy'],
      ['Địa điểm', intel.location || 'Không tìm thấy'],
      ['Đơn vị tổ chức', intel.organizer || 'Không xác định'],
      ['Tiêu chí ĐRL', criterion],
      [intel.provider === 'gemini' ? 'Mức tự đánh giá của Gemini' : intel.provider === 'groq' ? 'Mức tự đánh giá của Groq' : 'Mức tín hiệu bộ quy tắc', `${Math.round((intel.confidence || 0) * 100)}%`],
      ['Bộ phân tích', provider]
    ];
    const registration = intel.registrationUrl ? `<p class="intel-registration"><a href="${escapeHTML(intel.registrationUrl)}" target="_blank" rel="noopener noreferrer">Mở đường dẫn đăng ký ↗</a></p>` : '';
    return `<section class="intel-details"><div class="intel-details-head"><strong>KẾT QUẢ PHÂN TÍCH</strong><span>${escapeHTML(provider)}</span></div><div class="intel-summary">${escapeHTML(intel.summary || 'Chưa có tóm tắt.')}</div><div class="intel-facts">${rows.map(([label, value]) => `<div><small>${escapeHTML(label)}</small><strong>${escapeHTML(value)}</strong></div>`).join('')}</div>${registration}<p class="intel-disclaimer">Đây là gợi ý tự động, không phải xác nhận chính thức về việc được cộng điểm rèn luyện. Hãy kiểm tra bài gốc và quy định của trường.</p></section>`;
  }

  function displayPost(post, compact = false) {
    const safeLink = safeURL(post.url);
    const safeImage = safeURL(post.image_url);
    const date = formatDate(post.date);
    const sourceBadge = post.isRemote ? (post.sourceKind === 'facebook_page' ? '<span class="auto-source-tag">FACEBOOK</span>' : post.sourceKind === 'manual' ? '<span class="auto-source-tag">NGUỒN THỦ CÔNG</span>' : '<span class="auto-source-tag">TỰ ĐỘNG</span>') : ''; 
    const intelBadge = intelligenceBadge(post);
    if (compact) {
      return `<article class="feed-card"><div class="feed-symbol">${iconForType(post.type)}</div><div class="feed-card-body"><div class="feed-meta"><span class="type-tag ${escapeHTML(post.type)}">${escapeHTML(labelForType(post.type))}</span>${sourceBadge}${intelBadge}<span>${escapeHTML(post.source || 'Nguồn do người dùng thêm')}</span><span>· ${escapeHTML(date)}</span></div><h3 class="feed-title">${escapeHTML(post.title)}</h3><p class="feed-excerpt">${escapeHTML(post.description || 'Mở nội dung để xem thông tin chi tiết.')}</p><div class="feed-actions"><button data-action="view-post" data-id="${escapeHTML(post.id)}">Xem chi tiết →</button><button data-action="schedule-post" data-id="${escapeHTML(post.id)}">Lưu lịch +</button>${safeLink ? `<a href="${escapeHTML(safeLink)}" target="_blank" rel="noopener noreferrer">Nguồn ↗</a>` : ''}</div></div></article>`;
    }
    const image = safeImage ? `<a class="news-card-image-link" href="${escapeHTML(safeLink || safeImage)}" target="_blank" rel="noopener noreferrer"><img class="news-card-image" src="${escapeHTML(safeImage)}" alt="Ảnh minh họa bài viết" loading="lazy" referrerpolicy="no-referrer"></a>` : '';
    const localActions = post.isRemote ? '' : `<button data-action="edit-post" data-id="${escapeHTML(post.id)}">Sửa</button><button data-action="delete-post" data-id="${escapeHTML(post.id)}">Xóa</button>`;
    return `<article class="news-card">${image}<div class="news-card-head"><span><span class="type-tag ${escapeHTML(post.type)}">${escapeHTML(labelForType(post.type))}</span>${sourceBadge}${intelBadge}${post.category ? ` <span class="type-tag">Mục ${escapeHTML(post.category)}</span>` : ''}</span><span class="feed-meta">${escapeHTML(date)}</span></div><h3>${escapeHTML(post.title)}</h3><p>${escapeHTML(post.description || 'Chưa có mô tả.')}</p><div class="news-card-foot"><small>${escapeHTML(post.source || 'Nguồn do người dùng thêm')}</small><div class="news-card-actions"><button data-action="view-post" data-id="${escapeHTML(post.id)}">Chi tiết</button><button data-action="schedule-post" data-id="${escapeHTML(post.id)}">Lưu lịch</button>${safeLink ? `<a href="${escapeHTML(safeLink)}" target="_blank" rel="noopener noreferrer">Mở nguồn ↗</a>` : ''}${localActions}</div></div></article>`;
  }

  function postSortValue(post) {
    if (post.publishedAt && !Number.isNaN(Date.parse(post.publishedAt))) return Date.parse(post.publishedAt);
    if (validISODate(post.date)) return Date.parse(`${post.date}T12:00:00Z`);
    return 0;
  }

  function renderOverview() {
    const summary = pointsSummary();
    $('#overviewScore').textContent = summary.total;
    $('#overviewScoreRing').textContent = summary.total;
    $('#overviewScoreTrack').style.width = `${Math.min(100, summary.total)}%`;
    $('#overviewRing').style.setProperty('--progress', `${Math.min(100, summary.total) * 3.6}deg`);
    $('#overviewScoreHint').textContent = summary.total >= 100 ? 'Bạn đã chạm mốc 100 điểm tham khảo.' : summary.total ? `Còn ${100 - summary.total} điểm đến mốc 100.` : 'Bắt đầu ghi nhận hoạt động của bạn.';
    $('#overviewNewsCount').textContent = allPosts().length;
    const futureEvents = sem().events.filter(event => event.date >= localISODate(new Date())).sort((a, b) => a.date.localeCompare(b.date));
    $('#overviewEventsCount').textContent = futureEvents.length;
    $('#newsNavCount').textContent = allPosts().length;
    const sortedPosts = [...allPosts()].sort((a, b) => postSortValue(b) - postSortValue(a));
    $('#overviewFeed').innerHTML = sortedPosts.slice(0, 3).map(post => displayPost(post, true)).join('') || `<div class="empty-inline">Chưa có bài viết được lưu. Mở mục Tin tức & hoạt động để thêm nội dung TDTU.</div>`;
    $('#overviewUpcoming').innerHTML = futureEvents.slice(0, 4).map(event => {
      const date = dateFromISO(event.date);
      return `<div class="upcoming-item"><div class="date-block"><strong>${date ? date.getDate() : '—'}</strong><small>${date ? new Intl.DateTimeFormat('vi-VN', { month: 'short' }).format(date) : ''}</small></div><div class="upcoming-copy"><strong>${escapeHTML(event.name)}</strong><small>${escapeHTML(event.place || 'Chưa có địa điểm')} · ${event.type === 'university' ? 'Toàn trường' : 'Cá nhân'}</small></div></div>`;
    }).join('') || `<div class="empty-inline">Chưa có sự kiện sắp tới.</div>`;
  }

  function normalizeSearch(value) {
    return String(value || '').toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  }

  function renderNews() {
    const normalizedQuery = normalizeSearch(searchQuery);
    const posts = [...allPosts()].sort((a, b) => newsSortDesc ? postSortValue(b) - postSortValue(a) : postSortValue(a) - postSortValue(b));
    const filtered = posts.filter(post => {
      if (newsFilter !== 'all' && post.type !== newsFilter) return false;
      if (newsCategoryFilter !== 'all' && post.category !== newsCategoryFilter) return false;
      if (!searchQuery) return true;
      const text = normalizeSearch(`${post.title || ''} ${post.description || ''} ${post.source || ''}`);
      return text.includes(normalizedQuery);
    });
    $('#newsList').innerHTML = filtered.map(post => displayPost(post)).join('');
    $('#newsEmpty').classList.toggle('hidden', filtered.length > 0);
    $('#newsResultLabel').textContent = searchQuery ? `${filtered.length} kết quả phù hợp với “${searchQuery}”` : `${filtered.length} nội dung · ${remotePosts.length} tin tự động`;
    const syncNode = $('#newsSyncStatus');
    if (syncNode) { syncNode.textContent = newsSyncMessage; syncNode.dataset.tone = newsSyncTone; }
    $('#countAll').textContent = allPosts().length;
    $$('#newsFilters .filter-chip').forEach(button => button.classList.toggle('active', button.dataset.filter === newsFilter));
    $('#newsSort').textContent = newsSortDesc ? 'Mới nhất ↓' : 'Cũ nhất ↑';
    $('#newsCategoryFilter').value = newsCategoryFilter;
  }

  function renderPoints() {
    const semesterNames = Object.keys(state.semesters);
    $('#semesterSelect').innerHTML = semesterNames.map(name => `<option value="${escapeHTML(name)}" ${name === state.currentSemester ? 'selected' : ''}>${escapeHTML(name)}</option>`).join('');
    const summary = pointsSummary();
    $('#pointsTotal').textContent = summary.total;
    $('#pointsTotalTrack').style.width = `${Math.min(100, summary.total)}%`;
    const plannedEventPoints = sem().events.filter(event => event.status !== 'done').reduce((sum, event) => sum + Math.max(0, Number(event.plannedPoints) || 0), 0);
    $('#pointsPending').textContent = summary.pendingTotal + plannedEventPoints;
    $('#pointsEntryCount').textContent = sem().entries.length;
    $('#pointsSummaryText').textContent = summary.total >= 100 ? 'Đã đạt giới hạn điểm ghi nhận tham khảo.' : `Còn ${100 - summary.total} điểm đến mốc 100.`;
    $('#criteriaGrid').innerHTML = currentCategories().map(cat => {
      const score = summary.capped[cat.id] || 0;
      const percent = cat.max ? Math.min(100, score / cat.max * 100) : 0;
      return `<article class="criteria-card"><div class="criteria-top"><span class="criteria-number">${escapeHTML(cat.id)}</span><span class="criteria-max">Tối đa ${cat.max}</span></div><h3>${escapeHTML(cat.name)}</h3><div class="criteria-score"><strong>${score}</strong><small>/ ${cat.max} điểm</small></div><div class="criteria-track"><i style="width:${percent}%"></i></div><div class="criteria-note">${escapeHTML(cat.description)}</div></article>`;
    }).join('');
    const filter = $('#entryFilter').value;
    const entries = [...sem().entries].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const filtered = entries.filter(entry => filter === 'all' || entry.status === filter);
    $('#entriesList').innerHTML = filtered.map(entry => {
      const cat = categoryById(entry.category);
      return `<div class="entry-row"><span class="entry-cat">${escapeHTML(cat.id)}</span><div class="entry-main"><strong>${escapeHTML(entry.title)}</strong><small>${escapeHTML(cat.shortName || cat.name)} · ${escapeHTML(formatDate(entry.date))}${entry.evidence ? ' · Có minh chứng' : ''}</small></div><span class="entry-points">+${Number(entry.points) || 0}</span><span class="entry-status ${entry.status === 'confirmed' ? 'confirmed' : 'pending'}">${entry.status === 'confirmed' ? 'Đã ghi nhận' : 'Dự kiến'}</span><div class="entry-menu">${entry.status !== 'confirmed' ? `<button title="Ghi nhận đã tham gia" data-action="confirm-entry" data-id="${escapeHTML(entry.id)}">✓</button>` : ''}<button title="Sửa" data-action="edit-entry" data-id="${escapeHTML(entry.id)}">✎</button><button title="Xóa" data-action="delete-entry" data-id="${escapeHTML(entry.id)}">×</button></div></div>`;
    }).join('') || `<div class="empty-inline">${filter === 'all' ? 'Chưa có hoạt động nào. Hãy thêm hoạt động đầu tiên.' : 'Không có hoạt động ở trạng thái này.'}</div>`;
    $('#trashCount').textContent = state.trash.length;
  }

  function visibleEvents() {
    return sem().events.filter(event => calendarFilter === 'mine' ? event.type !== 'university' : event.type === 'university');
  }

  function renderCalendar() {
    const year = calendarCursor.getFullYear();
    const month = calendarCursor.getMonth();
    $('#calendarMonthTitle').textContent = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(calendarCursor);
    $$('.calendar-tabs button').forEach(button => button.classList.toggle('active', button.dataset.calFilter === calendarFilter));
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7;
    const start = new Date(year, month, 1 - startOffset);
    const events = visibleEvents();
    const cells = [];
    for (let index = 0; index < 42; index++) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const iso = localISODate(date);
      const dayEvents = events.filter(event => event.date === iso);
      const dots = dayEvents.slice(0, 3).map(event => `<i class="${event.status === 'done' ? 'done-dot' : (event.type === 'university' ? 'uni-dot' : '')}"></i>`).join('');
      const classes = ['calendar-day'];
      if (date.getMonth() !== month) classes.push('muted-day');
      if (iso === localISODate(new Date())) classes.push('today');
      if (iso === selectedDate) classes.push('selected');
      cells.push(`<button class="${classes.join(' ')}" data-date="${iso}" aria-label="${escapeHTML(formatLongDate(iso))}"><strong>${date.getDate()}</strong><span class="calendar-day-dots">${dots}</span></button>`);
    }
    $('#calendarGrid').innerHTML = cells.join('');
    renderSelectedDay();
  }

  function renderSelectedDay() {
    const events = visibleEvents().filter(event => event.date === selectedDate).sort((a, b) => String(a.name).localeCompare(String(b.name), 'vi'));
    $('#selectedDateTitle').textContent = formatLongDate(selectedDate);
    $('#selectedDayCount').textContent = events.length;
    $('#dayEvents').innerHTML = events.map(event => `<article class="day-event ${event.type === 'university' ? 'university' : ''}"><strong>${escapeHTML(event.name)}</strong><small>${escapeHTML(event.time || 'Chưa có giờ')} · ${escapeHTML(event.place || 'Chưa có địa điểm')}</small><div class="day-event-actions">${event.status !== 'done' ? `<button data-action="attend-event" data-id="${escapeHTML(event.id)}">Xác nhận tham gia</button>` : '<span class="entry-status confirmed">Đã tham gia</span>'}<button data-action="edit-event" data-id="${escapeHTML(event.id)}">Sửa</button><button data-action="delete-event" data-id="${escapeHTML(event.id)}">Xóa</button></div></article>`).join('') || `<div class="no-day-events">Không có sự kiện trong ngày này.</div>`;
  }

  function renderAll() {
    renderOverview();
    renderNews();
    renderPoints();
    renderCalendar();
  }

  function goToPage(page) {
    const allowed = ['overview', 'news', 'points', 'calendar'];
    if (!allowed.includes(page)) return;
    activePage = page;
    $$('.page').forEach(section => section.classList.toggle('active', section.id === `page-${page}`));
    $$('[data-page]').forEach(button => button.classList.toggle('active', button.dataset.page === page));
    $('#crumbTitle').textContent = ({ overview: 'Tổng quan', news: 'Tin tức & hoạt động', points: 'Điểm rèn luyện', calendar: 'Lịch hoạt động' })[page];
    if (location.hash !== `#${page}`) history.replaceState(null, '', `#${page}`);
    if (page === 'news') renderNews();
    if (page === 'points') renderPoints();
    if (page === 'calendar') renderCalendar();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openPostDialog(post = null) {
    const isEdit = Boolean(post);
    const today = localISODate(new Date());
    const content = `<div class="form-grid">${field('Loại nội dung', 'type', 'select', post?.type || 'news', { options: [{ value: 'news', label: 'Tin mới' }, { value: 'activity', label: 'Hoạt động & ĐRL' }, { value: 'notice', label: 'Thông báo' }] })}${field('Ngày đăng / diễn ra', 'date', 'date', post?.date || today, { required: true })}${field('Tiêu đề', 'title', 'text', post?.title || '', { full: true, required: true, placeholder: 'Nhập tiêu đề nội dung' })}${field('Đơn vị / nguồn đăng', 'source', 'text', post?.source || '', { placeholder: 'Ví dụ: Đơn vị tổ chức, Khoa/Viện' })}${field('Đường dẫn nguồn', 'url', 'url', post?.url || '', { placeholder: 'https://...' })}${field('Nhóm rèn luyện liên quan', 'category', 'select', post?.category || '', { options: [{ value: '', label: 'Chưa phân loại' }, ...categoryOptions()] })}${field('Mô tả / nội dung tóm tắt', 'description', 'textarea', post?.description || '', { full: true, placeholder: 'Ghi lại thông tin chính, thời hạn, điều kiện tham gia...' })}<p class="form-hint full">Nội dung bạn tự thêm được lưu trên trình duyệt. Tin từ nguồn TDTU chính thức sẽ được hệ thống tự thu thập riêng khi máy chủ đã cấu hình.</p></div>`;
    showDialog(isEdit ? 'Chỉnh sửa nội dung' : 'Thêm nội dung', 'TIN TỨC & HOẠT ĐỘNG', content, isEdit ? 'Lưu thay đổi' : 'Lưu nội dung', () => {
      const title = getFormValue('title');
      const date = getFormValue('date');
      if (!title || title.length > 400 || !validISODate(date)) return toast('Vui lòng nhập tiêu đề (tối đa 400 ký tự) và ngày hợp lệ.', true);
      const urlText = getFormValue('url');
      if (urlText && !safeURL(urlText)) return toast('Đường dẫn phải bắt đầu bằng http:// hoặc https://.', true);
      const item = {
        id: post?.id || uid(), type: getFormValue('type'), date, title: safeStoredText(title, 400),
        source: safeStoredText(getFormValue('source'), 200), url: urlText ? safeURL(urlText) : '', category: getFormValue('category'),
        description: safeStoredText(getFormValue('description'), 3000), updatedAt: Date.now()
      };
      if (isEdit) state.posts = state.posts.map(existing => existing.id === post.id ? item : existing);
      else state.posts.unshift(item);
      if (!saveState()) return; dialog.close(); renderAll(); toast(isEdit ? 'Đã cập nhật nội dung.' : 'Đã lưu nội dung.');
    });
  }

  function openPostDetails(post) {
    const safeLink = safeURL(post.url);
    const isFacebookActivity = post.isRemote && post.sourceKind === 'facebook_page';
    const provenance = post.isRemote ? (isFacebookActivity ? 'Bài đăng được thu thập tự động từ Facebook Page mà quản trị viên đã kết nối. Nội dung chỉ là ứng viên hoạt động; sinh viên cần kiểm tra bài gốc và xác nhận điều kiện ĐRL.' : post.sourceKind === 'manual' ? 'Nguồn này được quản trị viên thêm thủ công vào dữ liệu công khai của TDTU HUB. Hãy mở liên kết gốc để kiểm chứng.' : 'Bài viết được thu thập tự động từ website nguồn. Hãy mở bài viết gốc để xem nội dung đầy đủ và đối chiếu thông tin.') : 'Nội dung do bạn tự thêm và lưu trên thiết bị.';
    const sourceLink = isFacebookActivity ? safeURL(post.sourceUrl) : '';
    const sourceBadge = post.isRemote ? `<span class="auto-source-tag">${isFacebookActivity ? 'FACEBOOK' : post.sourceKind === 'manual' ? 'NGUỒN THỦ CÔNG' : 'TỰ ĐỘNG'}</span>` : '';
    const content = `<div class="feed-meta"><span class="type-tag ${escapeHTML(post.type)}">${escapeHTML(labelForType(post.type))}</span><span>${escapeHTML(formatDate(post.date))}</span>${sourceBadge}${intelligenceBadge(post)}</div><h3 style="font-size:14px;line-height:1.6;margin:10px 0">${escapeHTML(post.title)}</h3><p style="font-size:10px;color:var(--muted);white-space:pre-line;line-height:1.8">${escapeHTML(post.description || 'Chưa có mô tả chi tiết.')}</p><div class="settings-notice">Nguồn: ${escapeHTML(post.source || 'Người dùng tự nhập')}. ${escapeHTML(provenance)}</div>${post.sourceKind === 'facebook_page' ? intelligenceDetails(post.intelligence) : ''}${safeLink ? `<p style="margin:13px 0 0"><a class="external-link" style="border:0;padding:0" href="${escapeHTML(safeLink)}" target="_blank" rel="noopener noreferrer">Mở bài viết gốc ↗</a></p>` : ''}${sourceLink ? `<p style="margin:9px 0 0"><a class="external-link" style="border:0;padding:0" href="${escapeHTML(sourceLink)}" target="_blank" rel="noopener noreferrer">Mở Fanpage nguồn ↗</a></p>` : ''}`;
    showDialog('Chi tiết nội dung', labelForType(post.type).toUpperCase(), `${content}<button type="button" class="outline-button full-button" id="detailSaveEvent" style="margin-top:16px">＋ Lưu nội dung này vào lịch</button>`, post.isRemote ? '' : 'Sửa nội dung', post.isRemote ? null : () => openPostDialog(post));
    $('#detailSaveEvent').addEventListener('click', () => schedulePost(post));
  }

  function schedulePost(post) {
    const date = post.intelligence?.eventDate || post.date || selectedDate;
    openEventDialog(null, date, {
      name: post.title,
      date,
      type: 'mine',
      category: post.intelligence?.suggestedCriterion || post.category || (currentCategories()[0]?.id || 'I'),
      plannedPoints: 0,
      place: post.source || '',
      link: post.url || ''
    });
  }

  function openPointDialog(entry = null, initial = {}, onSaved = null) {
    const isEdit = Boolean(entry);
    const item = entry || initial;
    const content = `<div class="form-grid">${field('Tên hoạt động', 'title', 'text', item.title || '', { full: true, required: true, placeholder: 'Ví dụ: Tham gia chương trình tình nguyện' })}${field('Nhóm tiêu chí', 'category', 'select', item.category || (currentCategories()[0]?.id || 'I'), { options: categoryOptions() })}${field('Điểm tự ghi nhận', 'points', 'number', item.points ?? 0, { required: true, min: 0, max: 100, step: '0.5', hint: 'Điểm do bạn tự nhập; tổng điểm mỗi nhóm được giới hạn theo khung tham khảo.' })}${field('Ngày hoạt động', 'date', 'date', item.date || localISODate(new Date()), { required: true })}${field('Trạng thái', 'status', 'select', item.status || 'pending', { options: [{ value: 'confirmed', label: 'Đã tham gia (tự ghi nhận)' }, { value: 'pending', label: 'Dự kiến / chờ xác nhận' }] })}${field('Link minh chứng', 'evidence', 'url', item.evidence || '', { placeholder: 'https://...' })}${field('Ghi chú', 'note', 'textarea', item.note || '', { full: true, placeholder: 'Mô tả ngắn hoặc thông tin minh chứng...' })}<p class="form-hint full">“Đã ghi nhận” chỉ là trạng thái do bạn tự quản lý, không có nghĩa nhà trường đã xác nhận hoặc duyệt điểm.</p></div>`;
    showDialog(isEdit ? 'Chỉnh sửa hoạt động' : 'Thêm hoạt động rèn luyện', 'ĐIỂM RÈN LUYỆN', content, isEdit ? 'Lưu thay đổi' : 'Thêm hoạt động', () => {
      const title = getFormValue('title');
      const pointsText = getFormValue('points');
      const points = Number(pointsText);
      const date = getFormValue('date');
      const evidenceText = getFormValue('evidence');
      if (!title || title.length > 400 || !validISODate(date) || pointsText === '' || !Number.isFinite(points) || points < 0 || points > 100) return toast('Kiểm tra tên hoạt động, ngày và điểm (0–100).', true);
      if (evidenceText && !safeURL(evidenceText)) return toast('Link minh chứng không hợp lệ.', true);
      const data = { id: entry?.id || uid(), title: safeStoredText(title, 400), category: getFormValue('category'), points, date, status: getFormValue('status') === 'confirmed' ? 'confirmed' : 'pending', evidence: evidenceText ? safeURL(evidenceText) : '', note: safeStoredText(getFormValue('note'), 3000) };
      if (isEdit) {
        sem().entries = sem().entries.map(existing => existing.id === entry.id ? data : existing);
        syncLinkedEventStatus(entry.id, data.status === 'confirmed');
      } else sem().entries.unshift(data);
      if (typeof onSaved === 'function') onSaved(data);
      if (!saveState()) return; dialog.close(); renderAll(); toast(isEdit ? 'Đã cập nhật hoạt động.' : 'Đã thêm hoạt động.');
    });
  }

  function openEventDialog(event = null, initialDate = selectedDate, initial = {}) {
    const isEdit = Boolean(event);
    const item = event || initial;
    const content = `<div class="form-grid">${field('Tên sự kiện', 'name', 'text', item.name || '', { full: true, required: true, placeholder: 'Tên chương trình / sự kiện' })}${field('Ngày diễn ra', 'date', 'date', item.date || initialDate, { required: true })}${field('Giờ', 'time', 'text', item.time || '', { placeholder: 'Ví dụ: 08:00–11:00' })}${field('Địa điểm', 'place', 'text', item.place || '', { placeholder: 'Tòa nhà / cơ sở / phòng' })}${field('Phạm vi lịch', 'eventType', 'select', item.type || 'mine', { options: [{ value: 'mine', label: 'Lịch cá nhân' }, { value: 'university', label: 'Toàn trường (tự thêm)' }] })}${field('Mục rèn luyện liên quan', 'category', 'select', item.category || (currentCategories()[0]?.id || 'I'), { options: categoryOptions() })}${field('Điểm dự kiến', 'plannedPoints', 'number', item.plannedPoints ?? 0, { min: 0, max: 100, step: '0.5' })}${field('Link thông tin / đăng ký', 'link', 'url', item.link || '', { full: true, placeholder: 'https://...' })}<p class="form-hint full">Sự kiện được lưu cục bộ. Điểm chỉ được ghi nhận khi bạn xác nhận đã tham gia và tự nhập mức điểm.</p></div>`;
    showDialog(isEdit ? 'Chỉnh sửa sự kiện' : 'Thêm sự kiện vào lịch', 'LỊCH HOẠT ĐỘNG', content, isEdit ? 'Lưu thay đổi' : 'Lưu sự kiện', () => {
      const name = getFormValue('name');
      const date = getFormValue('date');
      const plannedPoints = Number(getFormValue('plannedPoints'));
      const linkText = getFormValue('link');
      if (!name || name.length > 400 || !validISODate(date) || !Number.isFinite(plannedPoints) || plannedPoints < 0 || plannedPoints > 100) return toast('Vui lòng nhập tên, ngày và điểm dự kiến hợp lệ.', true);
      if (linkText && !safeURL(linkText)) return toast('Link sự kiện không hợp lệ.', true);
      const data = { id: event?.id || uid(), name: safeStoredText(name, 400), date, time: safeStoredText(getFormValue('time'), 80), place: safeStoredText(getFormValue('place'), 300), type: getFormValue('eventType') === 'university' ? 'university' : 'mine', category: getFormValue('category'), plannedPoints, link: linkText ? safeURL(linkText) : '', status: event?.status || 'planned', entryId: event?.entryId || '' };
      if (isEdit) sem().events = sem().events.map(existing => existing.id === event.id ? data : existing);
      else sem().events.unshift(data);
      selectedDate = date;
      const parsedDate = dateFromISO(date);
      if (parsedDate) calendarCursor = new Date(parsedDate.getFullYear(), parsedDate.getMonth(), 1);
      if (!saveState()) return; dialog.close(); renderAll(); goToPage('calendar'); toast(isEdit ? 'Đã cập nhật sự kiện.' : 'Đã thêm sự kiện vào lịch.');
    });
  }

  function attendEvent(event) {
    const cat = event.category || currentCategories()[0]?.id;
    openPointDialog(null, { title: event.name, category: cat, points: event.plannedPoints || 0, date: event.date, status: 'confirmed', note: `Xác nhận tham gia sự kiện${event.place ? ` tại ${event.place}` : ''}.` }, entry => {
      sem().events = sem().events.map(item => item.id === event.id ? { ...item, status: 'done', entryId: entry.id } : item);
    });
    $('#dialogTitle').textContent = 'Xác nhận tham gia';
  }

  function deleteToTrash(kind, item, semesterName = state.currentSemester) {
    state.trash.unshift({ id: uid(), kind, item: structuredCloneSafe(item), semesterName, deletedAt: Date.now() });
    if (state.trash.length > 150) state.trash.length = 150;
  }

  function structuredCloneSafe(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function confirmDelete(kind, item, onDelete) {
    const kindText = ({ post: 'nội dung', entry: 'hoạt động', event: 'sự kiện' })[kind] || 'mục';
    const content = `<p style="font-size:10px;color:var(--muted);line-height:1.8;margin:0">Bạn muốn chuyển <strong>${escapeHTML(item.title || item.name || 'mục đã chọn')}</strong> vào lịch sử đã xóa? Bạn có thể khôi phục lại sau.</p>`;
    showDialog(`Xóa ${kindText}?`, 'XÁC NHẬN', content, 'Chuyển vào đã xóa', () => {
      onDelete();
      deleteToTrash(kind, item);
      if (!saveState()) return; dialog.close(); renderAll(); toast(`Đã chuyển ${kindText} vào lịch sử đã xóa.`);
    });
  }

  function openTrashDialog() {
    const content = state.trash.length ? state.trash.map(item => `<div class="trash-row"><div><strong>${escapeHTML(item.item.title || item.item.name || 'Mục đã xóa')}</strong><small>${escapeHTML(({ post: 'Nội dung', entry: 'Hoạt động', event: 'Sự kiện' })[item.kind] || 'Mục')} · ${escapeHTML(new Date(item.deletedAt).toLocaleString('vi-VN'))}${item.semesterName ? ` · ${escapeHTML(item.semesterName)}` : ''}</small></div><button data-action="restore-trash" data-id="${escapeHTML(item.id)}">Khôi phục</button></div>`).join('') : `<div class="empty-inline">Lịch sử đã xóa đang trống.</div>`;
    showDialog('Lịch sử đã xóa', 'KHÔI PHỤC DỮ LIỆU', content, 'Đóng', () => dialog.close(), { dangerLabel: state.trash.length ? 'Xóa vĩnh viễn tất cả' : '', onDanger: () => {
      if (!confirm('Xóa vĩnh viễn toàn bộ mục trong lịch sử?')) return;
      state.trash = []; if (!saveState()) return; dialog.close(); renderAll(); toast('Đã xóa lịch sử.');
    } });
    $('#dialogSubmit').textContent = 'Đóng';
  }

  function restoreTrash(id) {
    const index = state.trash.findIndex(item => item.id === id);
    if (index < 0) return;
    const item = state.trash[index];
    if (item.kind === 'post') state.posts.unshift(item.item);
    else {
      const targetSemester = state.semesters[item.semesterName] ? item.semesterName : state.currentSemester;
      if (item.kind === 'entry') {
        state.semesters[targetSemester].entries.unshift(item.item);
        state.semesters[targetSemester].events = state.semesters[targetSemester].events.map(event => event.entryId === item.item.id
          ? { ...event, status: item.item.status === 'confirmed' ? 'done' : 'planned' }
          : event);
      }
      if (item.kind === 'event') {
        const linkedEntryExists = item.item.entryId && state.semesters[targetSemester].entries.some(entry => entry.id === item.item.entryId);
        state.semesters[targetSemester].events.unshift({ ...item.item, status: item.item.status === 'done' && linkedEntryExists ? 'done' : 'planned' });
      }
    }
    state.trash.splice(index, 1);
    if (!saveState()) return; openTrashDialog(); renderAll(); toast('Đã khôi phục mục đã xóa.');
  }

  function openSemesterDialog() {
    const content = `<div class="form-grid">${field('Tên học kỳ', 'semesterName', 'text', '', { full: true, required: true, placeholder: 'Ví dụ: Học kỳ 2 · Năm học 2026–2027' })}</div>`;
    showDialog('Tạo học kỳ mới', 'QUẢN LÝ HỌC KỲ', content, 'Tạo học kỳ', () => {
      const name = getFormValue('semesterName');
      if (!name || name.length > 120 || name === '__proto__') return toast('Tên học kỳ phải có từ 1 đến 120 ký tự và không dùng tên dành riêng.', true);
      if (Object.prototype.hasOwnProperty.call(state.semesters, name)) return toast('Tên học kỳ đã tồn tại.', true);
      state.semesters[name] = defaultSemester(name);
      state.currentSemester = name;
      if (!saveState()) return; dialog.close(); renderAll(); toast('Đã tạo học kỳ mới.');
    });
  }

  function renameSemester() {
    const oldName = state.currentSemester;
    const content = `<div class="form-grid">${field('Tên học kỳ mới', 'semesterName', 'text', oldName, { full: true, required: true })}</div>`;
    showDialog('Đổi tên học kỳ', 'QUẢN LÝ HỌC KỲ', content, 'Lưu tên mới', () => {
      const name = getFormValue('semesterName');
      if (!name || name.length > 120 || name === '__proto__') return toast('Tên học kỳ phải có từ 1 đến 120 ký tự và không dùng tên dành riêng.', true);
      if (name !== oldName && Object.prototype.hasOwnProperty.call(state.semesters, name)) return toast('Tên học kỳ đã tồn tại.', true);
      state.semesters[name] = { ...state.semesters[oldName], name };
      if (name !== oldName) delete state.semesters[oldName];
      state.currentSemester = name;
      if (!saveState()) return; dialog.close(); renderAll(); toast('Đã đổi tên học kỳ.');
    });
  }

  function deleteSemester() {
    const names = Object.keys(state.semesters);
    if (names.length <= 1) return toast('Cần giữ lại ít nhất một học kỳ.', true);
    const oldName = state.currentSemester;
    const content = `<p style="font-size:10px;color:var(--muted);line-height:1.8;margin:0">Học kỳ <strong>${escapeHTML(oldName)}</strong> và các hoạt động, sự kiện trong đó sẽ được chuyển vào lịch sử đã xóa.</p>`;
    showDialog('Xóa học kỳ?', 'QUẢN LÝ HỌC KỲ', content, 'Xóa học kỳ', () => {
      const old = state.semesters[oldName];
      old.entries.forEach(item => deleteToTrash('entry', item, oldName));
      old.events.forEach(item => deleteToTrash('event', item, oldName));
      delete state.semesters[oldName];
      state.currentSemester = Object.keys(state.semesters)[0];
      if (!saveState()) return; dialog.close(); renderAll(); toast('Đã xóa học kỳ và lưu lịch sử dữ liệu.');
    });
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `tdtu-hub-backup-${localISODate(new Date())}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('Đã tạo file sao lưu JSON.');
  }

  function importDataFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return toast('File sao lưu vượt quá giới hạn 5 MB.', true);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result || ''));
        if (!isPlainRecord(imported) || !isPlainRecord(imported.semesters) || !Array.isArray(imported.posts)) throw new Error('invalid');
        const content = `<p style="font-size:10px;color:var(--muted);line-height:1.8;margin:0">Nhập bản sao lưu sẽ thay thế dữ liệu hiện có trên trình duyệt này. Hãy chắc chắn bạn đã xuất bản sao lưu hiện tại nếu cần.</p>`;
        showDialog('Xác nhận nhập dữ liệu', 'SAO LƯU & KHÔI PHỤC', content, 'Thay thế dữ liệu', () => {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(imported));
            state = loadState();
          } catch (error) { return toast('Không thể nhập dữ liệu vào bộ nhớ trình duyệt.', true); }
          if (!saveState()) {
            try { localStorage.setItem(STORAGE_KEY, lastPersistedState); } catch (_) { /* keep the in-memory rollback and report storage failure */ }
            return;
          }
          dialog.close(); applyTheme(); renderAll(); openSettingsDialog(); toast('Đã nhập dữ liệu sao lưu.');
        });
      } catch (_) { toast('File không đúng định dạng sao lưu TDTU HUB.', true); }
    };
    reader.onerror = () => toast('Không thể đọc file.', true);
    reader.readAsText(file);
  }

  function openSettingsDialog() {
    const content = `<div class="settings-group"><h3>DỮ LIỆU CÁ NHÂN</h3><div class="settings-row"><div><strong>Xuất dữ liệu</strong><small>Tạo file JSON gồm học kỳ, điểm, lịch, nội dung và lịch sử xóa.</small></div><button class="outline-button" id="settingsExport">Xuất file</button></div><div class="settings-row"><div><strong>Nhập dữ liệu</strong><small>Khôi phục từ file JSON đã xuất trước đó.</small></div><button class="outline-button" id="settingsImport">Chọn file</button><input id="importFileInput" type="file" accept="application/json,.json" hidden></div><div class="settings-row"><div><strong>Lịch sử đã xóa</strong><small>Khôi phục mục đã xóa trước đây.</small></div><button class="outline-button" id="settingsTrash">Mở lịch sử</button></div></div><div class="settings-group"><h3>NGUỒN SOCIAL & HOẠT ĐỘNG ĐRL</h3><div class="settings-row"><div><strong>Quản lý nguồn Facebook</strong><small>Đăng ký Fanpage và Group. Fanpage có thể tự thu thập qua Meta Graph API khi đã cấp quyền; Group được lưu để theo dõi thủ công.</small></div><button class="outline-button" id="settingsSocialSources">Quản lý nguồn</button></div><div class="settings-row"><div><strong>Phân tích hoạt động bằng AI</strong><small>Phân loại bài đăng, trích xuất ngày, hạn đăng ký, địa điểm và đưa kết quả vào hàng chờ kiểm duyệt.</small></div><button class="outline-button" id="settingsActivityIntel">Mở phân tích</button></div></div><div class="settings-group"><h3>GÓP Ý & PHẢN HỒI</h3><div class="settings-row"><div><strong>Gửi góp ý cho người phát triển</strong><small>Góp ý sẽ được lưu trong file dữ liệu của bạn; trang này chưa có máy chủ nhận góp ý.</small></div><button class="outline-button" id="settingsFeedback">Viết góp ý</button></div></div><div class="settings-group"><h3>THÔNG TIN ỨNG DỤNG</h3><div class="settings-row"><div><strong>TDTU HUB · Bản cộng đồng</strong><small>Không phải sản phẩm chính thức của TDTU. Tin công khai được tải từ máy chủ; điểm, lịch và dữ liệu cá nhân chỉ lưu trên thiết bị, chưa có đăng nhập hoặc đồng bộ cá nhân.</small></div><span class="reference-chip">${escapeHTML(CONFIG.version || 'v1.6.6')}</span></div><div class="settings-row"><div><strong>Website chính thức</strong><small>Tham khảo thông báo và quy định do trường công bố.</small></div><a class="outline-button" href="https://tdtu.edu.vn/" target="_blank" rel="noopener noreferrer">Mở ↗</a></div></div><div class="settings-notice">Dữ liệu được lưu cục bộ trong trình duyệt và có thể mất khi xóa dữ liệu website, đổi trình duyệt hoặc thiết bị. Hãy xuất file sao lưu định kỳ. Không nhập mật khẩu hoặc thông tin nhạy cảm vào ứng dụng.</div><div class="settings-row" style="margin-top:12px"><div><strong>Xóa toàn bộ dữ liệu trên thiết bị</strong><small>Thao tác này không thể hoàn tác nếu bạn chưa có file sao lưu.</small></div><button class="dialog-danger" id="settingsClear">Xóa dữ liệu</button></div>`;
    showDialog('Dữ liệu & cài đặt', 'TÙY CHỌN ỨNG DỤNG', content, 'Đóng', () => dialog.close());
    $('#dialogSubmit').textContent = 'Đóng';
    $('#settingsExport').addEventListener('click', exportData);
    $('#settingsImport').addEventListener('click', () => $('#importFileInput').click());
    $('#importFileInput').addEventListener('change', event => importDataFile(event.target.files?.[0]));
    $('#settingsTrash').addEventListener('click', openTrashDialog);
    $('#settingsFeedback').addEventListener('click', openFeedbackDialog);
    $('#settingsSocialSources').addEventListener('click', openSocialSourcesDialog);
    $('#settingsActivityIntel').addEventListener('click', openActivityIntelligenceDialog);
    $('#settingsClear').addEventListener('click', () => {
      if (!confirm('Xóa toàn bộ dữ liệu TDTU HUB đang lưu trên thiết bị này?')) return;
      state = newState(); if (!saveState()) return; dialog.close(); applyTheme(); renderAll(); toast('Đã xóa dữ liệu cục bộ.');
    });
  }



  async function checkAdminSession() {
    const response = await fetch('/api/admin/session', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    adminSessionAuthenticated = Boolean(response.ok && data.ok && data.authenticated);
    return adminSessionAuthenticated;
  }

  async function createAdminSession(token) {
    const response = await fetch('/api/admin/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok || !data.authenticated) throw new Error(data.error || `Máy chủ trả về HTTP ${response.status}.`);
    adminSessionAuthenticated = true;
    return data;
  }

  async function destroyAdminSession() {
    const response = await fetch('/api/admin/session', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || `Máy chủ trả về HTTP ${response.status}.`);
    adminSessionAuthenticated = false;
  }

  function mountAdminSessionPanel(panelId, controlsId, onLogin, submitButtonId = '') {
    const panel = $(`#${panelId}`);
    const controls = $(`#${controlsId}`);
    if (!panel || !controls) return;
    const tokenInputId = `${panelId}Token`;
    const loginButtonId = `${panelId}Login`;
    const logoutButtonId = `${panelId}Logout`;
    const footerButton = submitButtonId ? $(`#${submitButtonId}`) : null;

    function render(message = '') {
      controls.hidden = !adminSessionAuthenticated;
      if (footerButton) footerButton.hidden = !adminSessionAuthenticated;
      if (adminSessionAuthenticated) {
        panel.innerHTML = `<div class="admin-session-state"><span><strong>Đã đăng nhập quản trị</strong><small>Phiên bảo mật tự hết hạn sau 8 giờ. Admin Token không được lưu trong trình duyệt.</small></span><button type="button" class="outline-button" id="${logoutButtonId}">Đăng xuất</button></div>`;
      } else {
        panel.innerHTML = `<div class="settings-notice">${message ? `${escapeHTML(message)}<br>` : ''}Nhập Admin Token đã cấu hình trong Vercel để đăng nhập. Máy chủ sẽ tạo cookie HttpOnly; token không được lưu trong localStorage hay gửi kèm các thao tác tiếp theo.</div><div class="admin-session-login"><div class="form-field"><label for="${tokenInputId}">TDTU HUB Admin Token</label><input id="${tokenInputId}" type="password" autocomplete="current-password" spellcheck="false" placeholder="Dán token quản trị lần đầu"></div><button type="button" class="primary-button" id="${loginButtonId}">Đăng nhập quản trị</button></div>`;
      }
    }

    panel.addEventListener('click', async event => {
      const loginButton = event.target.closest(`#${loginButtonId}`);
      const logoutButton = event.target.closest(`#${logoutButtonId}`);
      if (loginButton) {
        const token = $(`#${tokenInputId}`)?.value.trim() || '';
        if (token.length < 32) return toast('Admin Token phải có tối thiểu 32 ký tự.', true);
        loginButton.disabled = true;
        loginButton.textContent = 'Đang xác thực…';
        try {
          await createAdminSession(token);
          render();
          toast('Đăng nhập quản trị thành công.');
          if (typeof onLogin === 'function') {
            try { await onLogin(); }
            catch (error) { toast(`Đã đăng nhập nhưng chưa tải được dữ liệu: ${error.message}`, true); }
          }
        } catch (error) {
          adminSessionAuthenticated = false;
          render(error.message || 'Không thể đăng nhập.');
          toast(error.message, true);
        }
      } else if (logoutButton) {
        logoutButton.disabled = true;
        try {
          await destroyAdminSession();
          render();
          toast('Đã đăng xuất quản trị.');
        } catch (error) {
          toast(error.message, true);
          logoutButton.disabled = false;
        }
      }
    });

    activeAdminSessionRenderer = message => render(message || 'Phiên quản trị đã hết hạn. Hãy đăng nhập lại.');
    render();
    checkAdminSession().then(async authenticated => {
      render();
      if (authenticated && typeof onLogin === 'function') {
        try { await onLogin(); } catch (error) { toast(`Đã có phiên quản trị nhưng chưa tải được dữ liệu: ${error.message}`, true); }
      }
    }).catch(() => render('Không thể kiểm tra phiên đăng nhập. Hãy thử tải lại trang.'));
  }

  function handleAdminUnauthorized(response) {
    if (response.status === 401) {
      adminSessionAuthenticated = false;
      if (typeof activeAdminSessionRenderer === 'function') activeAdminSessionRenderer('Phiên quản trị đã hết hạn. Hãy đăng nhập lại.');
    }
  }

  async function requestSocialApi(method, payload = null, id = '') {
    const url = id ? `/api/social/sources?id=${encodeURIComponent(id)}` : '/api/social/sources';
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(payload ? { 'Content-Type': 'application/json' } : {})
      },
      ...(payload ? { body: JSON.stringify(payload) } : {})
    });
    const data = await response.json().catch(() => ({}));
    handleAdminUnauthorized(response);
    if (!response.ok || !data.ok) {
      const rowErrors = Array.isArray(data.errors) ? data.errors.map(item => `Dòng ${item.row}: ${item.error}`).join('\n') : '';
      throw new Error([data.error || `Máy chủ trả về HTTP ${response.status}.`, rowErrors].filter(Boolean).join('\n'));
    }
    return data;
  }

  function renderSocialSourceList(sources) {
    const root = $('#socialSourcesList');
    if (!root) return;
    if (!sources.length) {
      root.innerHTML = '<div class="empty-inline">Chưa có nguồn Facebook nào. Hãy thêm Fanpage hoặc Group công khai ở biểu mẫu phía trên.</div>';
      return;
    }
    root.innerHTML = sources.map(source => {
      const mode = source.source_type === 'group' || source.collect_mode !== 'meta_graph'
        ? 'Theo dõi thủ công · chưa tự thu thập'
        : 'Tự động qua Meta Graph API';
      const lastRun = source.last_fetched_at ? `Lần thử gần nhất: ${escapeHTML(formatDate(isoDateInVietnam(source.last_fetched_at)))}` : 'Chưa chạy lần nào';
      const lastSuccess = source.last_success_at ? ` · Thành công: ${escapeHTML(formatDate(isoDateInVietnam(source.last_success_at)))}` : '';
      const error = source.last_error ? `<small class="social-source-error">Lỗi gần nhất: ${escapeHTML(source.last_error)}</small>` : '';
      return `<article class="social-source-item"><div class="social-source-heading"><div><strong>${escapeHTML(source.name)}</strong><small>${source.source_type === 'group' ? 'GROUP' : 'FANPAGE'} · ${source.active ? 'ĐANG BẬT' : 'ĐÃ TẮT'}</small></div><span class="social-source-state ${source.active ? 'active' : ''}">${source.active ? 'Đang theo dõi' : 'Tạm dừng'}</span></div><a href="${escapeHTML(safeURL(source.url))}" target="_blank" rel="noopener noreferrer">Mở nguồn Facebook ↗</a><small>${escapeHTML(mode)} · ${lastRun}${lastSuccess}</small>${error}<div class="social-source-actions"><button type="button" class="outline-button" data-social-source-action="toggle" data-social-id="${escapeHTML(source.id)}" data-social-active="${source.active ? 'false' : 'true'}">${source.active ? 'Tạm dừng' : 'Bật lại'}</button><button type="button" class="outline-button" data-social-source-action="delete" data-social-id="${escapeHTML(source.id)}">Xóa nguồn</button></div></article>`;
    }).join('');
  }

  async function loadSocialSourcesList() {
    const root = $('#socialSourcesList');
    if (!adminSessionAuthenticated) {
      if (root) root.innerHTML = '<div class="empty-inline">Đăng nhập quản trị để tải danh sách nguồn.</div>';
      return;
    }
    if (root) root.innerHTML = '<div class="empty-inline">Đang tải danh sách nguồn…</div>';
    try {
      const data = await requestSocialApi('GET');
      renderSocialSourceList(Array.isArray(data.sources) ? data.sources : []);
    } catch (error) {
      if (root) root.innerHTML = `<div class="empty-inline">${escapeHTML(error.message)}</div>`;
      throw error;
    }
  }

  async function requestIntelligenceApi(method, payload = null) {
    const response = await fetch('/api/social/intelligence', {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(payload ? { 'Content-Type': 'application/json' } : {})
      },
      ...(payload ? { body: JSON.stringify(payload) } : {})
    });
    const data = await response.json().catch(() => ({}));
    handleAdminUnauthorized(response);
    if (!response.ok || !data.ok) throw new Error(data.error || `Máy chủ trả về HTTP ${response.status}.`);
    return data;
  }

  function renderActivityIntelligenceList(rows) {
    const root = $('#activityIntelList');
    if (!root) return;
    if (!rows.length) {
      root.innerHTML = '<div class="empty-inline">Chưa có bài Facebook được phân tích. Hãy thu thập Fanpage rồi chọn “Phân tích bài mới”.</div>';
      return;
    }
    const typeLabels = { volunteer: 'Tình nguyện', academic: 'Học thuật', competition: 'Cuộc thi', sports: 'Thể thao', culture: 'Văn hóa', blood_donation: 'Hiến máu', club: 'CLB', event: 'Sự kiện', recruitment: 'Tuyển thành viên', other: 'Khác' };
    const statusLabels = { pending: 'Chờ xem xét', relevant: 'Đã kiểm tra · phù hợp', irrelevant: 'Đã kiểm tra · không phù hợp' };
    root.innerHTML = rows.map(row => {
      const post = isPlainRecord(row.news) ? row.news : {};
      const classification = row.classification === 'activity' ? 'Có dấu hiệu hoạt động' : row.classification === 'not_activity' ? 'Có thể không phải hoạt động' : 'Chưa đủ thông tin';
      const tone = row.classification === 'activity' ? 'candidate' : row.classification === 'not_activity' ? 'not-activity' : 'waiting';
      const facts = [row.event_date ? `Ngày: ${formatDate(row.event_date)}` : '', row.registration_deadline ? `Hạn ĐK: ${formatDate(row.registration_deadline)}` : '', row.location ? `Địa điểm: ${row.location}` : ''].filter(Boolean).join(' · ');
      const evidence = Array.isArray(row.evidence) && row.evidence.length ? `<div class="intel-evidence"><small>DẤU HIỆU TRONG BÀI</small>${row.evidence.map(item => `<q>${escapeHTML(String(item).slice(0, 220))}</q>`).join('')}</div>` : '';
      const actions = row.review_status === 'pending'
        ? `<button type="button" class="outline-button" data-intel-action="relevant" data-intel-id="${escapeHTML(row.id)}">Đánh dấu phù hợp</button><button type="button" class="outline-button" data-intel-action="irrelevant" data-intel-id="${escapeHTML(row.id)}">Không phù hợp</button>`
        : `<button type="button" class="outline-button" data-intel-action="pending" data-intel-id="${escapeHTML(row.id)}">Đưa về chờ xem</button>`;
      return `<article class="intel-queue-item"><div class="intel-queue-top"><span class="intel-tag ${tone}">${classification}</span><span class="intel-queue-status">${escapeHTML(statusLabels[row.review_status] || statusLabels.pending)}</span></div><h4>${escapeHTML(post.title || 'Bài đăng không còn khả dụng')}</h4><p>${escapeHTML(row.summary || '')}</p><div class="intel-queue-facts"><span>${escapeHTML(typeLabels[row.activity_type] || 'Khác')}</span><span>${Math.round((Number(row.confidence) || 0) * 100)}% ${row.provider === 'gemini' || row.provider === 'groq' ? `${row.provider === 'gemini' ? 'Gemini' : 'Groq'} tự đánh giá` : 'tín hiệu quy tắc'}</span><span>${row.provider === 'gemini' ? 'Gemini AI' : row.provider === 'groq' ? 'Groq AI' : 'Quy tắc'}</span>${row.suggested_criterion ? `<span>Gợi ý mục ${escapeHTML(row.suggested_criterion)}</span>` : ''}</div>${facts ? `<small class="intel-queue-facts-line">${escapeHTML(facts)}</small>` : ''}${evidence}<div class="intel-queue-links">${post.url ? `<a href="${escapeHTML(safeURL(post.url))}" target="_blank" rel="noopener noreferrer">Mở bài gốc ↗</a>` : ''}${post.source_url ? `<a href="${escapeHTML(safeURL(post.source_url))}" target="_blank" rel="noopener noreferrer">Mở Fanpage ↗</a>` : ''}</div><div class="social-source-actions">${actions}</div></article>`;
    }).join('');
  }

  async function loadActivityIntelligence() {
    if (!adminSessionAuthenticated) throw new Error('Hãy đăng nhập quản trị trước.');
    const root = $('#activityIntelList');
    if (root) root.innerHTML = '<div class="empty-inline">Đang tải kết quả phân tích…</div>';
    const data = await requestIntelligenceApi('GET');
    renderActivityIntelligenceList(Array.isArray(data.analyses) ? data.analyses : []);
    return data;
  }

  async function analyzeNewActivities(button) {
    if (!adminSessionAuthenticated) return toast('Hãy đăng nhập quản trị trước.', true);
    button.disabled = true;
    const oldText = button.textContent;
    button.textContent = 'Đang phân tích…';
    try {
      const result = await requestIntelligenceApi('POST', { action: 'analyze' });
      await loadActivityIntelligence();
      toast(`Đã phân tích ${result.analyzed || 0} bài mới bằng ${Array.isArray(result.providersUsed) && result.providersUsed.length ? result.providersUsed.join(', ') : (result.provider || 'bộ quy tắc')}.`);
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; button.textContent = oldText; }
  }

  function openActivityIntelligenceDialog() {
    if (dialog.open) dialog.close();
    const content = `<div id="activityAdminPanel" class="admin-session-panel"><div class="empty-inline">Đang kiểm tra phiên quản trị…</div></div><div id="activityAdminControls" hidden><div class="settings-notice">Groq/Gemini API Key chỉ cấu hình tại Vercel; không nhập API Key trên trang này. Nếu các provider AI chưa được cấu hình hoặc đều lỗi, hệ thống dùng bộ quy tắc dự phòng.</div><div class="form-grid" style="margin-top:14px"><div class="form-field"><button type="button" class="outline-button full-button" id="activityIntelRefresh">Tải hàng chờ</button></div><div class="form-field"><button type="button" class="primary-button full-button" id="activityIntelAnalyze">Phân tích bài mới</button></div></div><div class="settings-group" style="margin-top:14px"><h3>HÀNG CHỜ KIỂM TRA HOẠT ĐỘNG</h3><p class="form-hint">AI trích xuất thông tin từ bài đăng Facebook đã thu thập. Quản trị viên cần kiểm tra bài gốc và chọn phù hợp/không phù hợp trước khi xem là nguồn nội dung đã được rà soát.</p><div id="activityIntelList" class="intel-queue-list"><div class="empty-inline">Đang tải…</div></div></div></div><div class="settings-notice">“Phù hợp” chỉ là đánh dấu biên tập của TDTU HUB. Không phải xác nhận của nhà trường, không tự sinh điểm và không đảm bảo hoạt động được công nhận ĐRL.</div>`;
    showDialog('Phân tích hoạt động bằng AI', 'ACTIVITY INTELLIGENCE', content, '', null);
    mountAdminSessionPanel('activityAdminPanel', 'activityAdminControls', () => loadActivityIntelligence());
    $('#activityIntelRefresh').addEventListener('click', async () => {
      try { await loadActivityIntelligence(); toast('Đã tải hàng chờ phân tích.'); }
      catch (error) { toast(error.message, true); }
    });
    $('#activityIntelAnalyze').addEventListener('click', event => analyzeNewActivities(event.currentTarget));
    $('#activityIntelList').addEventListener('click', async event => {
      const button = event.target.closest('[data-intel-action]');
      if (!button) return;
      if (!adminSessionAuthenticated) return toast('Phiên quản trị đã hết hạn.', true);
      button.disabled = true;
      try {
        await requestIntelligenceApi('PATCH', { id: button.dataset.intelId, review_status: button.dataset.intelAction });
        await loadActivityIntelligence();
        toast('Đã cập nhật trạng thái xem xét.');
      } catch (error) { toast(error.message, true); }
      finally { button.disabled = false; }
    });
  }

  function renderSocialCollectionResult(result) {
    const root = $('#socialCollectStatus');
    if (!root) return;
    if (!result || result.configured === false) {
      root.innerHTML = `<div class="settings-notice">${escapeHTML(result?.message || 'Facebook collector chưa được cấu hình. Kiểm tra META_GRAPH_ACCESS_TOKEN và META_GRAPH_API_VERSION trên Vercel.')}</div>`;
      return;
    }
    const sourceRows = Array.isArray(result.sourceResults) ? result.sourceResults : [];
    const summary = `<div class="collection-summary"><strong>${result.sourcesChecked || 0} Fanpage</strong><span>${result.postsRead || 0} bài đã đọc</span><span>${result.activityCandidates || 0} ứng viên</span><span>${result.sourceFailures || 0} lỗi</span><span>${Number(result.durationMs || 0)} ms</span></div>`;
    const rows = sourceRows.length ? `<div class="collection-source-results">${sourceRows.map(source => `<article class="collection-source-result"><div><strong>${escapeHTML(source.name || 'Facebook Page')}</strong><span class="${source.status === 'success' ? 'success' : 'error'}">${source.status === 'success' ? 'Thành công' : 'Có lỗi'}</span></div><small>${Number(source.postsRead || 0)} bài đọc · ${Number(source.activityCandidates || 0)} ứng viên</small>${source.error ? `<small class="social-source-error">${escapeHTML(source.error)}</small>` : ''}</article>`).join('')}</div>` : '<div class="empty-inline">Không có Fanpage nào đang bật chế độ Meta Graph API.</div>';
    root.innerHTML = `${summary}${rows}`;
  }

  async function collectFacebookNow(button) {
    if (!adminSessionAuthenticated) return toast('Hãy đăng nhập quản trị trước.', true);
    button.disabled = true;
    const oldText = button.textContent;
    button.textContent = 'Đang quét Facebook…';
    const status = $('#socialCollectStatus');
    if (status) status.innerHTML = '<div class="empty-inline">Đang kết nối Meta Graph API và thu thập bài đăng…</div>';
    try {
      const response = await fetch('/api/social/collect-now', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      const result = await response.json().catch(() => ({}));
      handleAdminUnauthorized(response);
      if (!response.ok || !result.ok) throw new Error(result.error || `Máy chủ trả về HTTP ${response.status}.`);
      renderSocialCollectionResult(result);
      await loadSocialSourcesList();
      if (result.configured === false) toast(result.message || 'Facebook collector chưa được cấu hình.', true);
      else toast(`Quét xong: ${result.postsRead || 0} bài đọc, ${result.activityCandidates || 0} ứng viên hoạt động.`);
    } catch (error) {
      if (status) status.innerHTML = `<div class="settings-notice">${escapeHTML(error.message)}</div>`;
      toast(error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = oldText;
    }
  }

  function openSocialSourcesDialog() {
    if (dialog.open) dialog.close();
    const searchTopics = [
      ['Đoàn Thanh niên TDTU', 'Đoàn Thanh niên TDTU'],
      ['Hội Sinh viên TDTU', 'Hội Sinh viên TDTU'],
      ['Điểm rèn luyện / ĐRL', 'TDTU điểm rèn luyện OR ĐRL'],
      ['Tình nguyện', 'TDTU tình nguyện'],
      ['Hiến máu', 'TDTU hiến máu'],
      ['Chủ nhật xanh', 'TDTU chủ nhật xanh'],
      ['Tiếp sức mùa thi', 'TDTU tiếp sức mùa thi'],
      ['Hội thảo / Workshop', 'TDTU hội thảo workshop'],
      ['Cuộc thi sinh viên', 'TDTU cuộc thi sinh viên'],
      ['Câu lạc bộ', 'câu lạc bộ TDTU'],
      ['Khoa / Viện', 'TDTU hoạt động khoa viện'],
      ['Sự kiện sinh viên', 'TDTU sự kiện sinh viên']
    ];
    const discoveryCards = searchTopics.map(([label, query]) => {
      const encoded = encodeURIComponent(query);
      return `<article class="social-discovery-card"><strong>${escapeHTML(label)}</strong><small>${escapeHTML(query)}</small><div class="social-discovery-links"><a href="https://www.facebook.com/search/pages/?q=${encoded}" target="_blank" rel="noopener noreferrer">Trang ↗</a><a href="https://www.facebook.com/search/groups/?q=${encoded}" target="_blank" rel="noopener noreferrer">Nhóm ↗</a><a href="https://www.facebook.com/search/posts/?q=${encoded}" target="_blank" rel="noopener noreferrer">Bài viết ↗</a></div></article>`;
    }).join('');
    const content = `<div id="socialAdminPanel" class="admin-session-panel"><div class="empty-inline">Đang kiểm tra phiên quản trị…</div></div><div class="settings-group" style="margin-top:14px"><h3>KHÁM PHÁ NGUỒN FACEBOOK TDTU</h3><p class="form-hint">Mở các truy vấn tìm kiếm trên Facebook để rà Page, Group công khai và bài đăng. Đây là công cụ hỗ trợ tìm nguồn, không phải trình quét tự động.</p><div class="social-discovery-grid">${discoveryCards}</div></div><div id="socialAdminControls" class="admin-controls" hidden><div class="settings-group"><h3>QUÉT FACEBOOK NGAY</h3><p class="form-hint">Quét các Fanpage đang bật chế độ Meta Graph API. Mỗi lượt xử lý tối đa theo META_SOCIAL_MAX_SOURCES và hiển thị lỗi riêng cho từng nguồn.</p><button type="button" class="primary-button full-button" id="socialCollectNow">Quét Facebook ngay</button><div id="socialCollectStatus" class="collection-status" aria-live="polite"></div></div><div class="settings-group"><h3>NHẬP HÀNG LOẠT NGUỒN ĐÃ TÌM ĐƯỢC</h3><div class="form-grid">${field('Chế độ cho Fanpage', 'socialBulkMode', 'select', 'manual', { full: true, options: [{ value: 'manual', label: 'Lưu thủ công trước (khuyến nghị)' }, { value: 'meta_graph', label: 'Tự động qua Meta Graph API (chỉ khi đã có quyền)' }] })}${field('Danh sách nguồn', 'socialBulkInput', 'textarea', '', { full: true, placeholder: 'Mỗi dòng một nguồn:\nTên nguồn | https://www.facebook.com/... | page\nTên Group | https://www.facebook.com/groups/... | group\nHoặc chỉ dán URL Facebook trên mỗi dòng', hint: 'Hỗ trợ tối đa 100 dòng. Có thể dán từ Excel/Google Sheets dạng tab hoặc dùng dấu |. Tự bỏ trùng URL trong một lần nhập.' })}<div class="form-field full"><button type="button" class="outline-button full-button" id="socialBulkImport">Kiểm tra và nhập danh sách</button></div></div><p class="form-hint">Nếu chọn Meta Graph API, chỉ chọn Fanpage mà Meta App/token của bạn thực sự có quyền đọc. Group luôn lưu ở chế độ thủ công.</p></div><div class="settings-group"><h3>THÊM MỘT NGUỒN</h3><div class="form-grid">${field('Loại nguồn', 'socialSourceType', 'select', 'page', { options: [{ value: 'page', label: 'Fanpage' }, { value: 'group', label: 'Group công khai' }] })}${field('Tên nguồn', 'socialSourceName', 'text', '', { required: true, placeholder: 'Tên đơn vị / Fanpage' })}${field('Đường dẫn Facebook', 'socialSourceUrl', 'url', '', { full: true, required: true, placeholder: 'https://www.facebook.com/...' })}${field('Page ID / username', 'socialExternalId', 'text', '', { full: true, placeholder: 'Page ID thực tế hoặc username được Graph API nhận diện', hint: 'Dùng cho Fanpage. Group không hỗ trợ tự thu thập qua luồng này.' })}${field('Cách thu thập', 'socialCollectMode', 'select', 'meta_graph', { full: true, options: [{ value: 'meta_graph', label: 'Meta Graph API · tự động (Fanpage đã cấp quyền)' }, { value: 'manual', label: 'Thủ công · chỉ lưu nguồn' }] })}</div><p class="form-hint">Group luôn được chuyển sang chế độ thủ công; không thu thập nội dung nhóm riêng tư hoặc vượt quyền truy cập.</p></div><div class="settings-group"><h3>DANH SÁCH NGUỒN ĐÃ LƯU</h3><div class="form-field"><button type="button" class="outline-button" id="socialLoadSources">Tải danh sách nguồn đã lưu</button></div><div id="socialSourcesList" class="social-source-list"><div class="empty-inline">Đang tải…</div></div></div><div class="settings-notice">Để bật tự động cho Fanpage, cần cấu hình META_GRAPH_ACCESS_TOKEN và META_GRAPH_API_VERSION trên Vercel. Token phải thuộc ứng dụng Meta có quyền đọc các Page đó. Bài đăng được lọc bằng từ khóa nên chỉ là ứng viên ĐRL.</div></div>`;
    showDialog('Quản lý nguồn Facebook', 'SOCIAL SOURCE DISCOVERY', content, 'Thêm nguồn', async () => {
      if (!adminSessionAuthenticated) return toast('Hãy đăng nhập quản trị trước.', true);
      const sourceType = getFormValue('socialSourceType');
      const name = getFormValue('socialSourceName');
      const url = getFormValue('socialSourceUrl');
      const externalId = getFormValue('socialExternalId');
      const collectMode = sourceType === 'group' ? 'manual' : getFormValue('socialCollectMode');
      if (!name || !safeURL(url)) return toast('Vui lòng nhập tên và URL Facebook hợp lệ.', true);
      const submit = $('#dialogSubmit');
      submit.disabled = true;
      try {
        await requestSocialApi('POST', {
          source_type: sourceType,
          name,
          url,
          external_id: externalId,
          collect_mode: collectMode,
          active: true
        });
        $('#field-socialSourceName').value = '';
        $('#field-socialSourceUrl').value = '';
        $('#field-socialExternalId').value = '';
        await loadSocialSourcesList();
        toast(sourceType === 'group' ? 'Đã lưu Group ở chế độ theo dõi thủ công.' : 'Đã thêm Fanpage. Tự động thu thập cần Meta API được cấu hình.');
      } catch (error) {
        toast(error.message, true);
      } finally {
        if (submit) submit.disabled = false;
      }
    });
    $('#dialogSubmit').textContent = 'Thêm nguồn';
    mountAdminSessionPanel('socialAdminPanel', 'socialAdminControls', () => loadSocialSourcesList(), 'dialogSubmit');
    $('#socialCollectNow').addEventListener('click', event => collectFacebookNow(event.currentTarget));
    $('#socialLoadSources').addEventListener('click', async () => {
      try { await loadSocialSourcesList(); toast('Đã tải danh sách nguồn.'); }
      catch (error) { toast(error.message, true); }
    });
    $('#field-socialSourceType').addEventListener('change', () => {
      const isGroup = getFormValue('socialSourceType') === 'group';
      $('#field-socialCollectMode').value = isGroup ? 'manual' : 'meta_graph';
      $('#field-socialCollectMode').disabled = isGroup;
      $('#field-socialExternalId').disabled = isGroup;
    });
    $('#socialBulkImport').addEventListener('click', async () => {
      if (!adminSessionAuthenticated) return toast('Hãy đăng nhập quản trị trước.', true);
      const raw = $('#field-socialBulkInput').value;
      const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (!lines.length) return toast('Hãy dán ít nhất một URL Facebook.', true);
      if (lines.length > 100) return toast('Mỗi lần chỉ nhập tối đa 100 nguồn.', true);
      const bulkMode = getFormValue('socialBulkMode') === 'meta_graph' ? 'meta_graph' : 'manual';
      const sources = lines.map(line => {
        const separator = line.includes('|') ? '|' : (line.includes('\t') ? '\t' : (line.includes(',') ? ',' : null));
        const parts = separator ? line.split(separator).map(part => part.trim()) : [line];
        const candidateUrl = parts.length === 1 ? parts[0] : parts[1];
        let inferredName = '';
        let inferredType = '';
        try {
          const parsed = new URL(candidateUrl);
          const segments = parsed.pathname.split('/').filter(Boolean);
          inferredType = segments[0]?.toLowerCase() === 'groups' ? 'group' : 'page';
          inferredName = inferredType === 'group' ? (segments[1] || 'Facebook Group') : (segments[0] || 'Facebook Page');
        } catch (_) { inferredName = 'Facebook source'; inferredType = 'page'; }
        const declaredType = String(parts[2] || inferredType).toLowerCase();
        const sourceType = /group|nhóm/.test(declaredType) ? 'group' : 'page';
        return {
          name: parts.length > 1 && parts[0] ? parts[0] : inferredName.replace(/[._-]+/g, ' ').slice(0, 120),
          url: candidateUrl,
          source_type: sourceType,
          external_id: parts[3] || '',
          collect_mode: sourceType === 'group' ? 'manual' : bulkMode,
          active: true
        };
      });
      const button = $('#socialBulkImport');
      button.disabled = true;
      button.textContent = 'Đang kiểm tra và nhập…';
      try {
        const result = await requestSocialApi('POST', { sources });
        $('#field-socialBulkInput').value = '';
        await loadSocialSourcesList();
        const skipped = Math.max(0, Number(result.skippedDuplicates) || 0);
        toast(`Đã lưu ${result.inserted || 0} nguồn mới; bỏ qua ${skipped} nguồn trùng.`);
      } catch (error) {
        toast(error.message, true);
      } finally {
        button.disabled = false;
        button.textContent = 'Kiểm tra và nhập danh sách';
      }
    });
    $('#socialSourcesList').addEventListener('click', async event => {
      const button = event.target.closest('[data-social-source-action]');
      if (!button) return;
      if (!adminSessionAuthenticated) return toast('Phiên quản trị đã hết hạn.', true);
      const action = button.dataset.socialSourceAction;
      const id = button.dataset.socialId;
      button.disabled = true;
      try {
        if (action === 'toggle') {
          await requestSocialApi('PATCH', { id, active: button.dataset.socialActive === 'true' });
        } else if (action === 'delete') {
          if (!confirm('Xóa nguồn Facebook này khỏi danh sách theo dõi?')) return;
          await requestSocialApi('DELETE', { id }, id);
        }
        await loadSocialSourcesList();
        toast(action === 'delete' ? 'Đã xóa nguồn.' : 'Đã cập nhật trạng thái nguồn.');
      } catch (error) {
        toast(error.message, true);
      } finally { button.disabled = false; }
    });
  }

  function openFeedbackDialog() {
    const content = `<div class="form-grid">${field('Loại góp ý', 'kind', 'select', 'suggestion', { full: true, options: [{ value: 'bug', label: 'Báo lỗi' }, { value: 'content', label: 'Sai / thiếu thông tin' }, { value: 'suggestion', label: 'Đề xuất tính năng' }, { value: 'other', label: 'Khác' }] })}${field('Nội dung', 'message', 'textarea', '', { full: true, required: true, placeholder: 'Mô tả góp ý của bạn...' })}<p class="form-hint full">Góp ý chỉ được lưu trong dữ liệu cục bộ của bạn, chưa được gửi đến người phát triển.</p></div>`;
    showDialog('Góp ý cho TDTU HUB', 'PHẢN HỒI', content, 'Lưu góp ý', () => {
      const message = getFormValue('message');
      if (message.length < 3) return toast('Nội dung góp ý quá ngắn.', true);
      state.feedback.unshift({ id: uid(), kind: getFormValue('kind'), message, date: new Date().toISOString() });
      if (!saveState()) return; dialog.close(); toast('Đã lưu góp ý vào dữ liệu cục bộ.');
    });
  }

  function applyTheme() {
    const theme = state.preferences?.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    $('#themeToggle').textContent = theme === 'dark' ? '☼' : '◐';
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0c1a30' : '#102b55');
  }

  function toggleTheme() {
    state.preferences.theme = state.preferences.theme === 'dark' ? 'light' : 'dark';
    saveState(); applyTheme();
  }

  function bindEvents() {
    $$('[data-page]').forEach(button => button.addEventListener('click', () => goToPage(button.dataset.page)));
    $$('[data-goto]').forEach(button => button.addEventListener('click', () => goToPage(button.dataset.goto)));
    $('#themeToggle').addEventListener('click', toggleTheme);
    $('#dialogClose').addEventListener('click', () => dialog.close());
    $('#openDataBtn').addEventListener('click', openSettingsDialog);
    $('#openDataBtnTop').addEventListener('click', openSettingsDialog);
    $('#addPostBtn').addEventListener('click', () => openPostDialog());
    $('#emptyAddPost').addEventListener('click', () => openPostDialog());
    $('#addPointBtn').addEventListener('click', () => openPointDialog());
    $('#addEventBtn').addEventListener('click', () => openEventDialog());
    $('#addEventOnDay').addEventListener('click', () => openEventDialog(null, selectedDate));
    $('#addSemesterBtn').addEventListener('click', openSemesterDialog);
    $('#renameSemesterBtn').addEventListener('click', renameSemester);
    $('#deleteSemesterBtn').addEventListener('click', deleteSemester);
    $('#openTrashBtn').addEventListener('click', openTrashDialog);
    $('#semesterSelect').addEventListener('change', event => { state.currentSemester = event.target.value; if (saveState()) renderAll(); });
    $('#entryFilter').addEventListener('change', renderPoints);
    $('#newsSort').addEventListener('click', () => { newsSortDesc = !newsSortDesc; renderNews(); });
    $('#refreshNewsBtn').addEventListener('click', () => loadRemoteNews(true));
    $('#newsCategoryFilter').innerHTML = `<option value="all">Tất cả tiêu chí</option>${categoryOptions().map(option => `<option value="${escapeHTML(option.value)}">${escapeHTML(option.label)}</option>`).join('')}`;
    $('#newsCategoryFilter').addEventListener('change', event => { newsCategoryFilter = event.target.value; renderNews(); });
    $('#newsFilters').addEventListener('click', event => {
      const button = event.target.closest('[data-filter]');
      if (!button) return;
      newsFilter = button.dataset.filter; renderNews();
    });
    $$('.calendar-tabs button').forEach(button => button.addEventListener('click', () => { calendarFilter = button.dataset.calFilter; renderCalendar(); }));
    $('#prevMonth').addEventListener('click', () => { calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1); renderCalendar(); });
    $('#nextMonth').addEventListener('click', () => { calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1); renderCalendar(); });
    $('#todayMonth').addEventListener('click', () => { const today = new Date(); calendarCursor = new Date(today.getFullYear(), today.getMonth(), 1); selectedDate = localISODate(today); renderCalendar(); });
    $('#calendarGrid').addEventListener('click', event => {
      const button = event.target.closest('[data-date]');
      if (!button) return;
      selectedDate = button.dataset.date;
      const date = dateFromISO(selectedDate);
      calendarCursor = new Date(date.getFullYear(), date.getMonth(), 1);
      renderCalendar();
    });
    $('#globalSearch').addEventListener('input', event => {
      searchQuery = event.target.value.trim();
      if (searchQuery && activePage !== 'news') goToPage('news');
      renderNews();
    });
    $('#dialogForm').addEventListener('submit', event => event.preventDefault());
    document.addEventListener('click', event => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const { action, id } = button.dataset;
      if (action === 'view-post') {
        const post = allPosts().find(item => item.id === id); if (post) openPostDetails(post);
      } else if (action === 'schedule-post') {
        const post = allPosts().find(item => item.id === id); if (post) schedulePost(post);
      } else if (action === 'edit-post') {
        const post = allPosts().find(item => item.id === id); if (post) openPostDialog(post);
      } else if (action === 'delete-post') {
        const post = allPosts().find(item => item.id === id); if (post) confirmDelete('post', post, () => { state.posts = state.posts.filter(item => item.id !== id); });
      } else if (action === 'edit-entry') {
        const entry = sem().entries.find(item => item.id === id); if (entry) openPointDialog(entry);
      } else if (action === 'confirm-entry') {
        sem().entries = sem().entries.map(item => item.id === id ? { ...item, status: 'confirmed' } : item); syncLinkedEventStatus(id, true); if (!saveState()) return; renderAll(); toast('Đã ghi nhận hoạt động do bạn tự khai.');
      } else if (action === 'delete-entry') {
        const entry = sem().entries.find(item => item.id === id); if (entry) confirmDelete('entry', entry, () => { sem().entries = sem().entries.filter(item => item.id !== id); syncLinkedEventStatus(id, false); });
      } else if (action === 'edit-event') {
        const item = sem().events.find(eventItem => eventItem.id === id); if (item) openEventDialog(item);
      } else if (action === 'delete-event') {
        const item = sem().events.find(eventItem => eventItem.id === id); if (item) confirmDelete('event', item, () => { sem().events = sem().events.filter(eventItem => eventItem.id !== id); });
      } else if (action === 'attend-event') {
        const item = sem().events.find(eventItem => eventItem.id === id); if (item) attendEvent(item);
      } else if (action === 'restore-trash') {
        restoreTrash(id);
      }
    });
    $('#backTop').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    window.addEventListener('scroll', () => $('#backTop').classList.toggle('show', window.scrollY > 360), { passive: true });
    window.addEventListener('hashchange', () => {
      const page = location.hash.replace('#', '');
      if (['overview', 'news', 'points', 'calendar'].includes(page) && page !== activePage) goToPage(page);
    });
  }

  function init() {
    $('#todayLabel').textContent = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    applyTheme();
    bindEvents();
    restoreRemoteNewsCache();
    renderAll();
    if (location.protocol === 'http:' || location.protocol === 'https:') loadRemoteNews(false);
    else setNewsSync('Tin tự động cần được chạy trên máy chủ (Vercel).', 'warning');
    const initialPage = location.hash.replace('#', '');
    if (['overview', 'news', 'points', 'calendar'].includes(initialPage)) goToPage(initialPage);
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(error => console.warn('Service worker:', error)));
    }
  }

  init();
})();
