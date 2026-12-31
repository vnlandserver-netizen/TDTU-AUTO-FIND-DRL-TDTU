/*
 * Kiểm tra khởi tạo JS không cần thư viện ngoài.
 * Đây là kiểm tra smoke với DOM giả lập, không thay thế kiểm thử trình duyệt thật.
 * Chạy từ thư mục dự án: node tests/startup-smoke.js
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeClassList {
  add() {}
  remove() {}
  toggle() {}
  contains() { return false; }
}

class FakeElement {
  constructor(id = '') {
    this.id = id;
    this.innerHTML = '';
    this.textContent = '';
    this.value = '';
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = new FakeClassList();
    this.attributes = {};
    this.listeners = {};
    this.hidden = false;
    this.files = [];
  }
  addEventListener(name, callback) {
    (this.listeners[name] ||= []).push(callback);
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] || ''; }
  click() {}
  closest() { return null; }
}

const root = path.resolve(__dirname, '..');
const ids = [
  'todayLabel', 'overviewScore', 'overviewScoreRing', 'overviewScoreTrack', 'overviewRing',
  'overviewScoreHint', 'overviewNewsCount', 'overviewEventsCount', 'newsNavCount', 'overviewFeed',
  'overviewUpcoming', 'newsList', 'newsEmpty', 'newsResultLabel', 'countAll', 'newsSort',
  'newsCategoryFilter', 'semesterSelect', 'pointsTotal', 'pointsTotalTrack', 'pointsPending',
  'pointsEntryCount', 'pointsSummaryText', 'criteriaGrid', 'entryFilter', 'entriesList', 'trashCount',
  'calendarMonthTitle', 'calendarGrid', 'selectedDateTitle', 'selectedDayCount', 'dayEvents',
  'crumbTitle', 'dialogTitle', 'dialogEyebrow', 'dialogContent', 'dialogActions', 'dialogCancel',
  'dialogClose', 'dialogForm', 'themeToggle', 'openDataBtn', 'openDataBtnTop', 'addPostBtn',
  'emptyAddPost', 'addPointBtn', 'addEventBtn', 'addEventOnDay', 'addSemesterBtn',
  'renameSemesterBtn', 'deleteSemesterBtn', 'openTrashBtn', 'newsFilters', 'prevMonth',
  'nextMonth', 'todayMonth', 'globalSearch', 'backTop', 'appDialog', 'newsSyncStatus', 'refreshNewsBtn'
];
const elements = new Map(ids.map(id => [id, new FakeElement(id)]));
const document = {
  querySelector(selector) {
    if (selector.startsWith('#')) return elements.get(selector.slice(1)) || new FakeElement(selector);
    if (selector === 'meta[name="theme-color"]') return new FakeElement('theme-color');
    return new FakeElement(selector);
  },
  querySelectorAll(selector) {
    if (selector === '[data-page]') {
      return ['overview', 'news', 'points', 'calendar', 'overview', 'news', 'points', 'calendar'].map(value => {
        const element = new FakeElement(); element.dataset.page = value; return element;
      });
    }
    if (selector === '[data-goto]') {
      return ['points', 'news', 'calendar', 'news'].map(value => {
        const element = new FakeElement(); element.dataset.goto = value; return element;
      });
    }
    if (selector === '.page') return ['overview', 'news', 'points', 'calendar'].map(() => new FakeElement());
    if (selector === '#newsFilters .filter-chip') {
      return ['all', 'news', 'activity', 'notice'].map(value => {
        const element = new FakeElement(); element.dataset.filter = value; return element;
      });
    }
    if (selector === '.calendar-tabs button') {
      return ['mine', 'university'].map(value => {
        const element = new FakeElement(); element.dataset.calFilter = value; return element;
      });
    }
    return [];
  },
  documentElement: new FakeElement('html'),
  addEventListener() {},
  body: new FakeElement('body')
};

const context = {
  console,
  document,
  window: { TDTU_HUB_CONFIG: null, addEventListener() {}, scrollTo() {}, setTimeout() {}, clearTimeout() {}, location: { hash: '' } },
  localStorage: { getItem() { return null; }, setItem() {} },
  location: { hash: '', protocol: 'file:' },
  history: { replaceState() {} },
  navigator: {},
  Intl,
  Date,
  Math,
  JSON,
  URL,
  Blob,
  FileReader: function FileReader() {},
  setTimeout() {},
  confirm() { return true; }
};

vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root, 'data.js'), 'utf8'), context, { filename: 'data.js' });
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
if (!appSource.includes('function syncLinkedEventStatus(entryId, isConfirmed)')) throw new Error('Linked event status synchronization is missing.');
if (!appSource.includes("syncLinkedEventStatus(entry.id, data.status === 'confirmed')")) throw new Error('Editing a point entry must synchronize the linked event.');
if (!appSource.includes('lastPersistedState = serialized')) throw new Error('Persistence snapshot rollback protection is missing.');
vm.runInContext(appSource, context, { filename: 'app.js' });

if (elements.get('overviewScore').textContent !== 0 && elements.get('overviewScore').textContent !== '0') {
  throw new Error('Tổng điểm mặc định không khởi tạo về 0.');
}
if (elements.get('calendarGrid').innerHTML.length < 1000) {
  throw new Error('Lưới lịch không được dựng khi khởi tạo.');
}
// A malformed but parseable backup must be sanitized instead of crashing the interface.
context.localStorage = {
  getItem() {
    return JSON.stringify({
      currentSemester: 'toString',
      semesters: {
        Broken: { entries: [null, { title: 'Học tập', points: 10, category: 'I', status: 'confirmed' }, { title: 'Chưa rõ trạng thái', points: 7, category: 'I' }], events: [null] },
        constructor: { entries: [], events: [] }
      },
      posts: [null, { title: 'Tin cục bộ không có ID', type: 'unknown', date: '2026-12-31' }, { title: 'Tin backup thiếu ngày', type: 'news' }],
      trash: [null],
      feedback: [null],
      preferences: { theme: 'unknown' }
    });
  },
  setItem() {}
};
vm.runInContext(appSource, context, { filename: 'app-malformed-backup-smoke.js' });
if (elements.get('overviewNewsCount').textContent !== 2) throw new Error('Dữ liệu bài viết lỗi không được làm hỏng trạng thái khởi tạo.');
if (!elements.get('newsList').innerHTML.includes('Chưa có ngày')) throw new Error('Bản sao lưu thiếu ngày phải hiển thị không xác định, không tự gán ngày hiện tại.');
if (elements.get('pointsTotal').textContent !== 10) throw new Error('Chỉ hoạt động được xác nhận mới được tính điểm sau khi làm sạch bản sao lưu.');
if (elements.get('pointsPending').textContent !== 7) throw new Error('Hoạt động thiếu trạng thái phải được đưa về chờ xác nhận, không tự cộng điểm xác nhận.');
// Exercise real remote-news sanitization with a timestamp near the UTC/Vietnam date boundary.
context.location.protocol = 'https:';
context.AbortController = AbortController;
context.fetch = async () => ({
  ok: true,
  json: async () => ({
    ok: true,
    configured: true,
    fetchedAt: '2026-12-31T18:05:00.000Z',
    posts: [{
      id: 'timezone-smoke',
      title: 'Kiểm tra ngày đăng theo múi giờ Việt Nam',
      url: 'https://tdtu.edu.vn/tin-tuc/timezone-smoke',
      source: 'TDTU',
      published_at: '2026-12-31T18:00:00.000Z',
      date: null,
      category: 'news'
    }]
  })
});
vm.runInContext(appSource, context, { filename: 'app-remote-news-timezone-smoke.js' });
setImmediate(() => {
  if (!elements.get('newsList').innerHTML.includes('01/01/2027')) {
    throw new Error('Remote published_at must be converted to the Vietnam local date instead of slicing the UTC date.');
  }
  console.log('TDTU HUB startup, malformed-backup and remote-date smoke tests: PASS');
});
