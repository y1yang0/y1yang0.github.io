'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const nunjucks = require('nunjucks');
const Hexo = require('hexo');
const { JSDOM } = require('jsdom');

const rootDir = path.resolve(__dirname, '../themes/shiro');
const templates = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(rootDir, 'layout')));
const head = fs.readFileSync(path.join(rootDir, 'layout/_partial/common/head.njk'), 'utf8');
const header = fs.readFileSync(path.join(rootDir, 'layout/_partial/common/header.njk'), 'utf8');
const layout = fs.readFileSync(path.join(rootDir, 'layout/_layout.njk'), 'utf8');
const main = fs.readFileSync(path.join(rootDir, 'source/js/main.js'), 'utf8');
const firstPaint = head.match(/<script>([\s\S]*?)<\/script>/)[1];

function element(dataset = {}) {
  return {
    dataset, attributes: {}, events: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, listener) { this.events[name] = listener; },
    focus() {}
  };
}

function loadTheme(saved = {}, blocked = false) {
  const storage = new Map(Object.entries(saved));
  const classes = new Set();
  const root = { dataset: { theme: 'warm' }, classList: {
    toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); }
  } };
  const toggle = element();
  const meta = element();
  const windowEvents = {};
  const sandbox = vm.createContext({
    document: {
      documentElement: root,
      addEventListener() {},
      getElementById: id => id === 'themeToggle' ? toggle : null,
      querySelector: () => meta
    },
    window: { addEventListener: (name, listener) => { windowEvents[name] = listener; } },
    localStorage: {
      getItem(key) { if (blocked) throw new Error('存储不可用'); return storage.get(key) ?? null; },
      setItem(key, value) { if (blocked) throw new Error('存储不可用'); storage.set(key, value); },
      removeItem(key) { if (blocked) throw new Error('存储不可用'); storage.delete(key); }
    },
    getComputedStyle: () => ({ getPropertyValue: () => ({ white: '#ffffff', warm: '#fffdf7', dark: '#3a3632' })[root.dataset.theme] })
  });
  vm.runInContext(firstPaint, sandbox);
  const initial = root.dataset.theme;
  vm.runInContext(main, sandbox);
  vm.runInContext('initializeTheme()', sandbox);
  return { root, initial, toggle, meta, windowEvents, storage, classes, sandbox };
}

test('首次访问和存储不可用时默认暖纸，红印提示下一次切换为黑', () => {
  for (const blocked of [false, true]) {
    const page = loadTheme({}, blocked);
    assert.equal(page.initial, 'warm');
    assert.equal(page.root.dataset.theme, 'warm');
    assert.equal(page.classes.has('dark'), false);
    assert.equal(page.toggle.attributes['aria-label'], '当前主题：暖；点击切换为黑');
    assert.equal(page.meta.attributes.content, '#fffdf7');
    assert.equal(page.storage.size, 0);
  }
});

test('已保存的三个主题优先于默认值，旧深色设置仍兼容', () => {
  for (const theme of ['white', 'warm', 'dark']) {
    const page = loadTheme({ 'shiro-theme': theme, 'shiro-dark-mode': '1' });
    assert.equal(page.initial, theme);
    assert.equal(page.root.dataset.theme, theme);
    assert.equal(page.classes.has('dark'), theme === 'dark');
    assert.equal(page.storage.get('shiro-theme'), theme);
    assert.equal(page.toggle.attributes['aria-label'], {
      white: '当前主题：白；点击切换为暖',
      warm: '当前主题：暖；点击切换为黑',
      dark: '当前主题：黑；点击切换为白'
    }[theme]);
  }
  assert.equal(loadTheme({ 'shiro-dark-mode': '1' }).initial, 'dark');
  assert.equal(loadTheme({ 'shiro-dark-mode': '0' }).initial, 'warm');
  assert.equal(loadTheme({ 'shiro-theme': 'invalid' }).initial, 'warm');
});

test('脚本回退和跨页清除设置恢复暖纸，其他页面切换后从当前主题继续循环', () => {
  const page = loadTheme({ 'shiro-theme': 'white' });
  page.root.dataset.theme = 'invalid';
  vm.runInContext('initializeTheme()', page.sandbox);
  assert.equal(page.root.dataset.theme, 'warm');
  page.toggle.events.click();
  assert.equal(page.root.dataset.theme, 'dark');
  assert.equal(page.storage.get('shiro-theme'), 'dark');
  page.windowEvents.storage({ key: 'shiro-theme', newValue: null });
  assert.equal(page.root.dataset.theme, 'warm');
  page.windowEvents.storage({ key: 'shiro-theme', newValue: 'white' });
  assert.equal(page.root.dataset.theme, 'white');
  page.toggle.events.click();
  assert.equal(page.root.dataset.theme, 'warm');
  page.windowEvents.storage({ key: 'shiro-theme', newValue: 'dark' });
  assert.equal(page.root.dataset.theme, 'dark');
  page.windowEvents.storage({ key: 'unrelated', newValue: 'white' });
  assert.equal(page.root.dataset.theme, 'dark');
  page.windowEvents.storage({ key: 'shiro-theme', newValue: 'invalid' });
  assert.equal(page.root.dataset.theme, 'warm');
  page.windowEvents.storage({ key: null, newValue: null });
  assert.equal(page.root.dataset.theme, 'warm');
});

test('红印按黑、白、暖循环，保存选择并清理旧设置；存储被禁时仍可连续切换', () => {
  const next = { dark: 'white', white: 'warm', warm: 'dark' };
  const colors = { white: '#ffffff', warm: '#fffdf7', dark: '#3a3632' };
  const names = { dark: '黑', white: '白', warm: '暖' };
  for (const blocked of [false, true]) {
    for (const start of ['dark', 'white', 'warm']) {
      const page = loadTheme({ 'shiro-theme': start, 'shiro-dark-mode': '1' }, blocked);
      page.root.dataset.theme = start;
      vm.runInContext('initializeTheme()', page.sandbox);
      let current = start;
      for (let i = 0; i < 6; i++) {
        current = next[current];
        page.toggle.events.click();
        assert.equal(page.root.dataset.theme, current);
        assert.equal(page.classes.has('dark'), current === 'dark');
        assert.equal(page.meta.attributes.content, colors[current]);
        const label = `当前主题：${names[current]}；点击切换为${names[next[current]]}`;
        assert.equal(page.toggle.attributes['aria-label'], label);
        assert.equal(page.toggle.attributes.title, label);
        if (!blocked) {
          assert.equal(page.storage.get('shiro-theme'), current);
          assert.equal(page.storage.has('shiro-dark-mode'), false);
          assert.equal(loadTheme(Object.fromEntries(page.storage)).initial, current);
        }
      }
    }
  }
});

test('静态页面默认暖纸，红印不再具有菜单结构或弹出菜单语义', () => {
  assert.match(layout, /<html[^>]*data-theme="warm"/);
  assert.match(head, /<meta name="theme-color" content="#fffdf7"/);
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  assert.match(css, /html\[data-theme=warm\] \{[^}]*--paper:#fffdf7/);
  assert.doesNotMatch(css, /\.theme-(?:picker|menu|option|swatch|check)/);
  assert.doesNotMatch(main, /themeMenu|themePicker|themeOptions|openThemeMenu|closeThemeMenu/);
  const rendered = templates.renderString(header, {
    config: { title: '楊易', subtitle: 'Yi Yang' }, url_for: value => value,
    theme: { menu: [], site: { rss: { enabled: false } } }, is_post: () => false
  });
  assert.match(rendered, /class="site-title"[^]*楊易/);
  assert.doesNotMatch(rendered, />Yi Yang</);
  assert.match(rendered, /<svg class="theme-seal"[^>]*data-seal-text="𓄃"/);
  assert.match(rendered, /<path class="seal-symbol"[^>]* d="M/);
  assert.doesNotMatch(rendered, /<text class="seal-text"/);
  assert.match(rendered, /aria-label="当前主题：暖；点击切换为黑"/);
  assert.doesNotMatch(rendered, /themeMenu|data-theme-choice|aria-haspopup|aria-expanded|aria-controls|menuitemradio/);
});

test('点击红印直接循环切换主题，历史 𓄃 图案和按钮焦点始终不变', () => {
  const html = templates.renderString(header, {
    config: { title: '楊易' }, url_for: value => value,
    theme: { menu: [], site: { rss: { enabled: false } } }, is_post: () => false
  });
  const dom = new JSDOM(html, { url: 'https://example.test/', runScripts: 'outside-only' });
  try {
    dom.window.eval(main);
    dom.window.eval('initializeTheme()');
    const doc = dom.window.document;
    const stamp = doc.querySelector('.theme-seal').outerHTML;
    const toggle = doc.getElementById('themeToggle');
    toggle.focus();
    assert.equal(doc.documentElement.dataset.theme, 'warm');
    for (const theme of ['dark', 'white', 'warm', 'dark', 'white', 'warm']) {
      toggle.click();
      assert.equal(doc.documentElement.dataset.theme, theme);
      assert.equal(doc.getElementById('themeMenu'), null);
      assert.equal(toggle.hasAttribute('aria-haspopup'), false);
      assert.equal(toggle.hasAttribute('aria-expanded'), false);
      assert.equal(doc.activeElement, toggle);
      assert.equal(dom.window.localStorage.getItem('shiro-theme'), theme);
      assert.equal(doc.querySelector('.theme-seal').outerHTML, stamp);
    }
  } finally { dom.window.close(); }
});

test('自定义印章仍可配置，缺省值和空配置均回到历史字样', () => {
  for (const seal_text of [undefined, '', '楊']) {
    const html = templates.renderString(header, {
      config: { title: '楊易' }, url_for: value => value,
      theme: { menu: [], site: { seal_text, rss: { enabled: false } } }, is_post: () => false
    });
    const dom = new JSDOM(html);
    try {
      const svg = dom.window.document.querySelector('.theme-seal');
      assert.equal(svg.dataset.sealText, seal_text || '𓄃');
      assert.equal(Boolean(svg.querySelector('.seal-symbol')), seal_text !== '楊');
      if (seal_text === '楊') assert.equal(svg.querySelector('.seal-text').textContent, '楊');
      assert.equal(svg.getAttribute('aria-hidden'), 'true');
    } finally { dom.window.close(); }
  }
});

test('Shiro 使用本地衬线与局部标题字体，不依赖外部字体服务', () => {
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  assert.match(css, /--serif:Georgia,'Journal Serif'/);
  assert.match(css, /--hand:var\(--serif\)/);
  assert.match(css, /body \{[^}]*font:16px\/1\.8 var\(--serif\)/);
  assert.doesNotMatch(`${head}\n${css}`, /fonts\.googleapis|fonts\.gstatic/);
  assert.match(head, /journal_asset\('css\/hand-font\.css'\)/);
  assert.match(head, /fonts\/noto-serif-sc-400\.woff2/);
  const hand = fs.readFileSync(path.join(rootDir, 'source/css/hand-font.css'), 'utf8');
  for (const [, font] of `${css}\n${hand}`.matchAll(/src:url\('\.\.\/fonts\/([^']+)'\)/g)) {
    assert.ok(fs.existsSync(path.join(rootDir, 'source/fonts', font)), font);
  }
});

test('中英字体按用途分工，页面标题使用文楷，长文、代码和旅行操作文字不受影响', () => {
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  const sheet = require('cssom').parse(css);
  const fontFor = selector => {
    let font = '';
    for (const rule of sheet.cssRules) {
      if (!rule.selectorText?.split(',').includes(selector)) continue;
      if (rule.style.font) font = rule.style.font;
      if (rule.style['font-family']) font = rule.style['font-family'];
    }
    return font;
  };
  assert.match(css, /--latin:'Palatino Linotype','Book Antiqua',Palatino,Georgia;/);
  assert.match(css, /--heading:var\(--latin\),'Journal Hand'/);
  for (const selector of ['.entry-content h2', '.article-header h1', '.section-intro h1',
    '.section-intro h2', '.archive-entry h3', '.river-card h3', '.post-navigation strong']) {
    assert.equal(fontFor(selector), 'var(--heading)', selector);
  }
  assert.match(fontFor('.site-title'), /var\(--display\)/);
  assert.match(fontFor('.shiro-note'), /var\(--display\)/);
  assert.match(fontFor('.site-nav'), /var\(--editorial\)/);
  for (const selector of ['body', '.prose-shiro', '.entry-excerpt', '.toc']) assert.match(fontFor(selector), /var\(--serif\)/);
  assert.equal(fontFor('.prose-shiro code'), 'var(--mono)');
  const travel = fs.readFileSync(path.join(rootDir, 'source/css/travel-journal.css'), 'utf8');
  assert.match(travel, /\.travel-journal \{[^}]*font:14px\/1\.8 var\(--sans\)/);
  assert.match(css, /--hand:var\(--serif\)/);
});

test('纸张、印章、首页与直线归档使用 Shiro 视觉，阅读和旅行加载入口仍保留', () => {
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  const index = fs.readFileSync(path.join(rootDir, 'layout/index.njk'), 'utf8');
  assert.match(css, /--accent:#b0171a/);
  assert.match(css, /--paper:#3a3632/);
  const paper = require('cssom').parse(css).cssRules.find(rule => rule.selectorText === '.shiro-paper').style;
  assert.equal(paper['max-width'], '1024px');
  assert.equal(paper['box-shadow'], undefined);
  assert.equal(paper['border-radius'], undefined);
  assert.doesNotMatch(header, /lake-art|home-intro/);
  assert.doesNotMatch(css, /\.home-page\b/);
  assert.match(index, /class="post-topics"/);
  for (const asset of ['lake.webp', 'lake-left.webp', 'study.webp', 'paper.svg']) {
    assert.ok(fs.existsSync(path.join(rootDir, 'source/art', asset)), asset);
  }
  assert.match(css, /\.site-header \{position:relative/);
  assert.match(css, /\.reading-progress \{position:fixed[^}]*top:0/);
  assert.match(css, /\.river-year::before \{[^}]*width:1px/);
  assert.doesNotMatch(css, /feTurbulence|transform:\s*rotate\(|--link-wave/);
  assert.match(layout, /class="shiro-frame"/);
  assert.match(layout, /shiro-paper--travel/);
  assert.match(layout, /shiro-paper--reading/);
  assert.match(layout, /js\/main\.js/);
  assert.match(layout, /js\/travel-journal\.js/);
  assert.match(layout, /has_gallery_images/);
  assert.match(head, /journal_module_preloads\(\)/);
  assert.doesNotMatch(index, /journal-hero|banner-line-art/);
  assert.match(index, /post-card\.njk/);
  const card = fs.readFileSync(path.join(rootDir, 'layout/_partial/components/post-card.njk'), 'utf8');
  assert.doesNotMatch(card, /entry-open|entry-art|Read more/i);
  assert.doesNotMatch(css, /\.entry-open|\.entry-art/);
});

test('首页文章悬停不再位移，标题仍保留链接反馈且正文未改为全手写', () => {
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  const sheet = require('cssom').parse(css);
  const entry = sheet.cssRules.find(rule => rule.selectorText === '.post-entry').style;
  assert.equal(entry.transform, undefined);
  assert.equal(entry.transition, undefined);
  assert.doesNotMatch(css, /\.post-entry:hover\s*\{/);
  assert.match(css, /\.entry-content h2 a:hover[^{}]*\{[^}]*text-decoration:underline/);
  assert.match(css, /--serif:Georgia,'Journal Serif'/);
  assert.match(css, /--heading:var\(--latin\),'Journal Hand'/);
});

test('全站纸张统一收窄为 1024px，响应式、正文列宽与打印规则保持独立', () => {
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  const sheet = require('cssom').parse(css);
  const paper = sheet.cssRules.find(rule => rule.selectorText === '.shiro-paper').style;
  assert.equal(paper.width, '100%');
  assert.equal(paper['max-width'], '1024px');
  assert.equal(paper.margin, 'auto');
  assert.doesNotMatch(css, /\.shiro-paper--(?:reading|travel)\s*\{/);
  for (const media of sheet.cssRules.filter(rule => rule.media)) {
    for (const rule of media.cssRules) {
      if (!rule.selectorText?.includes('.shiro-paper') || !rule.style['max-width']) continue;
      assert.equal(media.media.mediaText, 'print');
      assert.equal(rule.style['max-width'], 'none');
    }
  }
  assert.equal(sheet.cssRules.find(rule => rule.selectorText === '.prose-shiro').style['max-width'], '720px');
  assert.equal(sheet.cssRules.find(rule => rule.selectorText === '.standalone-page').style['max-width'], '720px');
});

test('首页日期、字数和分类按顺序共用一行，以点分隔且没有多余分隔符', () => {
  const variants = [
    { categories: [], words: 0 },
    { categories: [{ name: 'Compiler', path: 'categories/Compiler/' }], words: 1234 },
    { categories: [
      { name: 'Compiler', path: 'categories/Compiler/' },
      { name: 'Golang', path: 'categories/Golang/' },
      { name: '很长的分类名称 & 编译器优化', path: 'categories/long-topic/' }
    ], words: 5678 }
  ];
  for (const { categories, words } of variants) {
    const html = templates.render('_partial/components/post-card.njk', {
      post: { title: '文章标题', path: '2024/12/30/example/', date: '2024-12-30',
        content: '正文', categories: { length: categories.length, toArray: () => categories } },
      theme: { excerpt: { fallback: { enabled: true, length: 120 } } },
      url_for: value => `/${value}`,
      date: (value, format) => {
        assert.equal(value, '2024-12-30');
        assert.ok(['YYYY-MM-DD', 'MMM DD, YYYY'].includes(format));
        return format === 'YYYY-MM-DD' ? value : 'Dec 30, 2024';
      },
      wordcount: content => { assert.equal(content, '正文'); return words; },
      journal_excerpt: () => '文章摘要'
    });
    const dom = new JSDOM(html);
    try {
      const entry = dom.window.document.querySelector('.post-entry');
      const meta = entry.querySelector('.entry-bottom');
      const expected = ['Dec 30, 2024', `${words} words`, ...categories.map(cat => cat.name)];
      assert.deepEqual([...meta.children].map(child => child.textContent.trim()),
        expected.flatMap((value, index) => index ? ['·', value] : [value]));
      assert.equal(entry.querySelectorAll('.entry-date').length, 1);
      assert.equal(meta.firstElementChild.tagName, 'TIME');
      assert.equal(meta.firstElementChild.getAttribute('datetime'), '2024-12-30');
      const separators = [...meta.querySelectorAll('.entry-separator')];
      assert.equal(separators.length, 1 + categories.length);
      assert.ok(separators.every(separator => separator.getAttribute('aria-hidden') === 'true'));
      assert.deepEqual([...meta.querySelectorAll('.entry-topic')].map(link => link.getAttribute('href')),
        categories.map(cat => `/${cat.path}`));
      assert.deepEqual([...entry.querySelector('.entry-content').children].map(child => child.className || child.tagName),
        ['H2', 'entry-bottom', 'entry-excerpt']);
      assert.equal(entry.querySelector('h2>a').getAttribute('href'), '/2024/12/30/example/');
      assert.equal(entry.querySelector('.entry-open'), null);
    } finally { dom.window.close(); }
  }
});

test('首页元信息始终不换行，窄屏长分类可横向滚动', () => {
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  const sheet = require('cssom').parse(css);
  const styleFor = (selector, rules = sheet.cssRules) => rules.find(rule => rule.selectorText === selector)?.style;
  const meta = styleFor('.entry-bottom');
  assert.equal(styleFor('.post-entry')['align-items'], 'center');
  for (const [property, value] of Object.entries({ display: 'flex', 'align-items': 'baseline',
    'flex-wrap': 'nowrap', 'white-space': 'nowrap', 'max-width': '100%', 'min-width': '0',
    'overflow-x': 'auto', order: '1', gap: '8px' })) {
    assert.equal(meta[property], value, property);
  }
  assert.ok(!meta['justify-content'] || meta['justify-content'] === 'flex-start');
  assert.equal(styleFor('.entry-bottom>*').flex, '0 0 auto');
  assert.equal(styleFor('.entry-date').order, undefined);
  assert.equal(styleFor('.entry-excerpt').order, '2');
  assert.doesNotMatch(css, /\.entry-date time|\.entry-year/);
  const mobile = sheet.cssRules.find(rule => rule.media?.mediaText === '(max-width:720px)');
  assert.equal(styleFor('.entry-bottom', mobile.cssRules)['font-size'], '11px');
  assert.equal(styleFor('.entry-bottom', mobile.cssRules).gap, '6px');
});

test('首页按分类名称筛选，多分类文章只计一次，All 恢复全部文章', t => {
  const dom = new JSDOM(`
    <div class="post-topics" hidden><button data-filter="">All</button><button data-filter="Go">Go</button></div>
    <p id="filterSummary"></p>
    <div class="post-entry"><a class="entry-topic">Go</a></div>
    <div class="post-entry"><a class="entry-topic">Compiler</a><a class="entry-topic">Go</a></div>
    <div class="post-entry"><a class="entry-topic">Golang</a></div>
    <div class="post-entry"></div>`, { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  dom.window.eval(main.slice(main.indexOf('function initializePostFilters'), main.indexOf('function initializeArchives')));
  dom.window.eval('initializePostFilters()');
  assert.equal(doc.querySelector('.post-topics').hidden, false);
  doc.querySelector('[data-filter="Go"]').click();
  assert.deepEqual([...doc.querySelectorAll('.post-entry')].map(entry => entry.hidden), [false, false, true, true]);
  assert.equal(doc.querySelector('#filterSummary').textContent, '2 posts in Go');
  doc.querySelector('[data-filter=""]').click();
  assert.equal(doc.querySelectorAll('.post-entry[hidden]').length, 0);
  assert.equal(doc.querySelector('[aria-pressed="true"]').textContent, 'All');
});

test('首页记住列表密度，返回文章列表时恢复当次筛选', t => {
  const dom = new JSDOM(`<section class="writing-section">
    <button id="compactPosts" hidden></button>
    <div class="post-topics" hidden><button data-filter="">All</button><button data-filter="Go">Go</button></div>
    <p id="filterSummary"></p>
    <div class="post-entry"><a class="entry-topic">Go</a></div>
    <div class="post-entry"><a class="entry-topic">Misc</a></div>
  </section>`, {runScripts: 'outside-only', url: 'https://example.test/'});
  t.after(() => dom.window.close());
  const {window} = dom;
  const doc = window.document;
  window.localStorage.setItem('shiro-compact', 'true');
  window.history.replaceState({homeTopic: 'Go', other: 'keep'}, '');
  window.eval(main.slice(main.indexOf('function initializePostFilters'), main.indexOf('function initializeArchives')));
  window.eval('initializePostFilters()');
  assert.equal(doc.querySelectorAll('.post-entry[hidden]').length, 1);
  assert.equal(doc.querySelector('[data-filter=Go]').dataset.count, '1');
  assert.equal(doc.querySelector('.post-topics [aria-pressed=true]').dataset.filter, 'Go');
  assert.equal(doc.querySelector('#compactPosts').getAttribute('aria-pressed'), 'true');
  assert.ok(doc.querySelector('.writing-section.is-compact'));
  doc.querySelector('#compactPosts').click();
  assert.equal(window.localStorage.getItem('shiro-compact'), 'false');
  doc.querySelector('[data-filter=""]').click();
  assert.equal(window.history.state.homeTopic, '');
  assert.equal(window.history.state.other, 'keep');
});

test('归档按完整分类路径筛选并随浏览器历史恢复', async t => {
  const dom = new JSDOM(`
    <title>Archives · 楊易</title>
    <section data-river data-total="2" data-summary="2 notes">
      <h1 data-river-title>Archives</h1><p data-river-count></p>
      <nav class="river-filter">
        <a href="/archives/" data-title="Archives" data-topic="">All</a>
        <a href="/categories/Compiler/Go/" data-title="Go" data-topic="categories/Compiler/Go/">Compiler / Go</a>
      </nav>
      <label class="year-jump"><select><option value="">Jump</option></select></label>
      <section class="river-year" id="y2024"><div class="river-entry" data-topics="|categories/Go/|"></div></section>
      <section class="river-year" id="y2023"><div class="river-entry" data-topics="|categories/Compiler/|categories/Compiler/Go/|"></div></section>
    </section>`, { runScripts: 'outside-only', url: 'https://example.test/archives/' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const doc = window.document;
  window.eval(main.slice(main.indexOf('function initializeRiver'), main.indexOf('const codeLanguages')));
  window.eval('initializeRiver()');
  doc.querySelector('[data-title="Go"]').click();
  assert.equal(window.location.pathname, '/categories/Compiler/Go/');
  assert.equal(doc.querySelector('.is-muted').dataset.topics, '|categories/Go/|');
  assert.equal(doc.title, 'Go · Archives · 楊易');
  assert.ok(doc.querySelector('#y2024').hidden);
  assert.equal(doc.querySelector('#y2023').hidden, false);
  assert.equal(doc.querySelector('.year-jump').hidden, true);
  assert.equal(doc.querySelector('[data-river-count]').textContent, '1 of 2 posts');
  const restored = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));
  window.history.back();
  await restored;
  assert.equal(doc.querySelectorAll('.is-muted').length, 0);
  assert.equal(doc.querySelectorAll('.river-year[hidden]').length, 0);
  assert.equal(doc.querySelector('.year-jump').hidden, false);
  assert.deepEqual([...doc.querySelectorAll('option')].map(item => item.value), ['', 'y2024', 'y2023']);
  assert.equal(doc.querySelector('[aria-current]').textContent, 'All');
  assert.equal(doc.title, 'Archives · 楊易');
});

test('所有年份里程碑共用纯文字徽章，保留原文并转义自定义标签', () => {
  for (const label of ['AI era', 'Novel', 'ai era', 'NOVEL', 'COVID pandemic', '自定义 <b>纪念日</b> & 回顾']) {
    const html = templates.renderString('{% from "_macro/archive.njk" import render_milestone %}{{ render_milestone(label) }}', { label });
    const dom = new JSDOM(html);
    try {
      const badge = dom.window.document.querySelector('.milestone-badge');
      assert.ok(badge, label);
      assert.equal(badge.className, 'milestone-badge');
      assert.equal(badge.textContent, label);
      assert.equal(badge.children.length, 0);
      assert.equal(badge.querySelector('svg,img,a,button'), null);
    } finally { dom.window.close(); }
  }
});

test('时间线起始标记与配置里程碑共用徽章，传统列表的 AI 标记仍保留', () => {
  for (const eraStart of [true, false]) {
    const html = templates.renderString('{% import "_macro/archive.njk" as archive with context %}{{ archive.render_river(posts, "Archives", "", false) }}', {
      posts: [], url_for: path => '/' + path, theme: { archive: { milestones: { 2026: 'AI era', 2025: 'Novel', 2020: 'COVID pandemic' } } },
      journal_timeline: () => ({ total: 3, matched: 3, first: 2020, last: 2026,
        stretches: [2026, 2025, 2020].map(year => ({ type: 'year', year, era: year === 2026,
          eraStart: year === 2026 && eraStart, entries: [] })) })
    });
    const dom = new JSDOM(html);
    try {
      const doc = dom.window.document;
      assert.equal(doc.querySelectorAll('.milestone-badge').length, 3);
      assert.ok(doc.querySelector('#y2026.is-era .milestone-badge'));
      assert.ok(doc.querySelector('#y2025 .milestone-badge'));
      assert.equal(doc.querySelector('#y2020 small .milestone-badge').textContent, 'COVID pandemic');
      assert.equal(doc.querySelector('#y2026').getAttribute('aria-labelledby'), 'river-2026');
    } finally { dom.window.close(); }
  }
  const list = templates.renderString('{% import "_macro/archive.njk" as archive with context %}{{ archive.render_list(posts) }}', {
    posts: { toArray: () => [{ date: '2026-02-27', title: '文章', path: 'example/' }] },
    date: (value, format) => format === 'YYYY' ? '2026' : value,
    is_archive: () => true, url_for: value => `/${value}`
  });
  const dom = new JSDOM(list);
  try {
    assert.ok(dom.window.document.querySelector('.archive-era-note .milestone-badge'));
    assert.equal(dom.window.document.querySelector('.archive-entry h3>a').getAttribute('href'), '/example/');
  } finally { dom.window.close(); }
});

test('页脚版权从 2018 年延续到构建当年', () => {
  const html = templates.render('_partial/common/footer.njk', {
    config: { author: 'Yi Yang' },
    date: (value, format) => {
      assert.equal(value, null);
      assert.equal(format, 'YYYY');
      return '2032';
    }
  });
  assert.equal(JSDOM.fragment(html).querySelector('.site-footer p').textContent, '© 2018–2032 Yi Yang');
});

test('徽章统一红色文字、细边框与浅底色，没有图案和渐变阴影，保留移动端和打印适配', () => {
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  const sheet = require('cssom').parse(css);
  const styleFor = (selector, rules = sheet.cssRules) => rules.find(rule => rule.selectorText === selector)?.style;
  const badge = styleFor('.milestone-badge');
  assert.equal(badge.display, 'inline-block');
  assert.equal(badge['border-radius'], '999px');
  assert.match(badge.border, /^1px solid color-mix.*var\(--accent\)/);
  assert.equal(badge.background, 'color-mix(in srgb,var(--accent) 8%,var(--paper))');
  assert.equal(badge.color, 'var(--accent)');
  assert.equal(badge['box-shadow'], undefined);
  assert.equal(badge['white-space'], 'nowrap');
  assert.equal(badge.cursor, undefined);
  assert.doesNotMatch(css, /milestone-badge--|milestone-badge__|\.milestone-badge svg|--badge-ink/);
  assert.equal(styleFor('.archive-era-note').left, '0');
  const mobile = sheet.cssRules.find(rule => rule.media?.mediaText === '(max-width:720px)');
  assert.equal(styleFor('.archive-era-note', mobile.cssRules).position, 'static');
  assert.equal(styleFor('.milestone-badge', mobile.cssRules).padding, '5px 8px');
  const print = sheet.cssRules.find(rule => rule.media?.mediaText === 'print');
  assert.equal(styleFor('.milestone-badge', print.cssRules).background, 'none');
  assert.equal(styleFor('.milestone-badge', print.cssRules)['border-color'], 'currentColor');
});

test('全站与旅行样式能完整解析，主题配色令牌和组件依赖保持完整', () => {
  const { parse } = require('cssom');
  const css = fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8');
  const travel = fs.readFileSync(path.join(rootDir, 'source/css/travel-journal.css'), 'utf8');
  for (const sheet of [css, travel]) {
    assert.ok(parse(sheet).cssRules.length > 100);
  }
  const variables = new Set([...css.matchAll(/(--[\w-]+):/g)].map(match => match[1]));
  for (const [, name] of `${css}\n${travel}`.matchAll(/var\((--[\w-]+)/g)) {
    if (name.startsWith('--travel-') || ['--tools-left', '--table-min-width', '--archive-row-height'].includes(name)) continue;
    assert.ok(variables.has(name), `未定义的主题令牌：${name}`);
  }
});

test('Hexo 实际渲染：首页、归档、文章、About 和两国 Journal 均保留功能并使用纸张外壳', async t => {
  const hexo = new Hexo(path.resolve(rootDir, '../..'), { silent: true });
  t.after(() => {
    // 只验证内存中的渲染结果，不让测试缓存使后续构建跳过尚未写出的静态资源。
    hexo.database.save = async () => {};
    return hexo.exit();
  });
  await hexo.init();
  await hexo.load();
  const paperRules = require('cssom').parse(fs.readFileSync(path.join(rootDir, 'source/css/journal.css'), 'utf8'))
    .cssRules.filter(rule => rule.selectorText?.includes('.shiro-paper') && rule.style['max-width']);
  const goCompilerTopics = ['categories/Compiler/', 'categories/Golang/'];
  assert.ok(!hexo.route.list().includes('categories/Compiler/Golang/index.html'));
  const postCategories = {
    '2023/05/27/golang-sccp/index.html': goCompilerTopics,
    '2024/12/30/anatomy-go-race-crash/index.html': ['categories/Golang/']
  };
  const routes = ['archives/index.html', 'index.html', ...hexo.route.list().filter(route => /^page\/\d+\/index\.html$/.test(route)),
    'categories/index.html', ...goCompilerTopics.map(topic => `${topic}index.html`), 'about/index.html',
    ...Object.keys(postCategories), 'journal/index.html', 'journal/japan/index.html'];
  let archiveHeader;
  for (const route of routes) {
    const stream = hexo.route.get(route);
    assert.ok(stream, route);
    let html = '';
    for await (const chunk of stream) html += chunk;
    const dom = new JSDOM(html);
    const doc = dom.window.document;
    try {
      assert.equal(doc.documentElement.dataset.theme, 'warm', route);
      assert.ok(doc.querySelector('.shiro-paper>#main'), route);
      const paper = doc.querySelector('.shiro-paper');
      const matchingWidths = paperRules.filter(rule => paper.matches(rule.selectorText));
      assert.ok(matchingWidths.length, route);
      assert.ok(matchingWidths.every(rule => rule.style['max-width'] === '1024px'), route);
      assert.ok(doc.querySelector('.site-title a'), route);
      const sharedHeader = paper.querySelector(':scope > .site-header').cloneNode(true);
      const currentTab = sharedHeader.querySelector('.site-nav [aria-current="page"]');
      const expectedTab = route.startsWith('journal/') ? 'Journal' : route.startsWith('about/') ? 'About'
        : /^(archives|categories)\//.test(route) ? 'Archives' : /^(index\.html|page\/)/.test(route) ? 'Home' : null;
      assert.equal(currentTab?.textContent.trim() ?? null, expectedTab, route);
      currentTab?.removeAttribute('aria-current');
      sharedHeader.querySelector('.reading-progress')?.remove();
      if (route === 'archives/index.html') archiveHeader = sharedHeader.innerHTML.trim();
      else assert.equal(sharedHeader.innerHTML.trim(), archiveHeader, route);

      const intro = doc.querySelector('.home-intro');
      if (route === 'index.html') {
        assert.equal(intro?.parentElement.id, 'main');
        assert.equal(intro.nextElementSibling.id, 'writing');
        assert.equal(intro.textContent.trim(), hexo.theme.config.journal.motto);
        assert.equal(intro.querySelector('h1.shiro-note').textContent, '致广大，尽精微。');
        const art = [...intro.querySelectorAll(':scope > img')];
        assert.deepEqual(art.map(img => img.className), ['lake-art-left', 'lake-art']);
        assert.ok(art.every(img => img.getAttribute('alt') === '' && img.parentElement === intro));
        assert.match(art[0].getAttribute('src'), /^\/art\/lake-left\.webp\?v=[\da-f]{12}$/);
        assert.match(art[1].getAttribute('src'), /^\/art\/lake\.webp\?v=[\da-f]{12}$/);
      } else {
        assert.equal(intro, null, route);
        assert.equal(doc.querySelector('.lake-art, .lake-art-left'), null, route);
      }
      assert.equal(doc.querySelector('.entry-art'), null, route);
      assert.ok(doc.querySelector('#openSearch'), route);
      assert.match(doc.querySelector('#postSearch').dataset.index, /^\/search\.json\?v=[\da-f]{12}$/, route);
      assert.ok(doc.querySelector('script[src^="/js/search.js?v="]'), route);
      assert.equal(doc.querySelectorAll('#themeToggle').length, 1, route);
      assert.equal(doc.querySelector('#themeMenu'), null, route);
      assert.equal(doc.querySelector('#themeToggle').hasAttribute('aria-haspopup'), false, route);
      assert.equal(doc.querySelector('meta[name="theme-color"]').content, '#fffdf7', route);
      assert.equal(doc.querySelector('#themeToggle .theme-seal').dataset.sealText, '𓄃', route);
      assert.ok(doc.querySelector('#themeToggle .seal-symbol'), route);
      assert.ok(doc.querySelector('link[href^="/css/hand-font.css?v="]'), route);
      assert.ok(doc.querySelector('.site-nav a[href="/journal/"]'), route);
      assert.ok(doc.querySelector('script[src^="/js/main.js?v="]'), route);
      assert.equal(doc.querySelector('.journal-hero'), null, route);
      if (postCategories[route]) {
        const header = doc.querySelector('.post-page .article-header');
        assert.equal(header.firstElementChild.tagName, 'H1', route);
        assert.equal(header.querySelector('.article-topics'), null, route);
        const details = header.querySelector('.post-byline > .article-meta');
        assert.ok(details.querySelector('time[datetime]'), route);
        assert.match(details.textContent, /\b\d+(?:\.\d+)?k?\s+words\b/, route);
        const links = [...details.querySelectorAll('.article-meta-categories a')];
        assert.deepEqual(links.map(link => link.getAttribute('href')).sort(), postCategories[route].map(topic => `/${topic}`), route);
      }
      const selectedTopic = goCompilerTopics.find(topic => route === `${topic}index.html`);
      if (route === 'archives/index.html' || selectedTopic) {
        for (const topic of goCompilerTopics) {
          const filter = doc.querySelector(`.river-filter a[data-topic="${topic}"]`);
          assert.equal(filter?.dataset.title, topic.split('/')[1], route);
          assert.equal(filter.getAttribute('aria-current'), topic === selectedTopic ? 'page' : null, route);
        }
        for (const slug of ['golang-sccp', 'golang-licm']) {
          const entry = doc.querySelector(`.river-entry h3 a[href$="/${slug}/"]`)?.closest('.river-entry');
          assert.deepEqual(entry?.dataset.topics.split('|').filter(Boolean).sort(), goCompilerTopics, route);
          assert.ok(!entry.classList.contains('is-muted'), route);
        }
        const count = doc.querySelector('.visually-hidden[data-river-count][aria-live="polite"]');
        assert.ok(count?.textContent.includes('posts'), route);
        assert.ok(doc.querySelector('#y2026 .milestone-badge'), route);
        assert.ok(doc.querySelector('#y2025 .milestone-badge'), route);
        assert.equal(doc.querySelector('#y2020 .milestone-badge').textContent, 'COVID pandemic', route);
        assert.equal(doc.querySelectorAll('.milestone-badge').length, 3, route);
        for (const badge of doc.querySelectorAll('.milestone-badge')) {
          assert.equal(badge.className, 'milestone-badge', route);
          assert.equal(badge.children.length, 0, route);
          assert.ok(badge.textContent.trim(), route);
        }
      }
      if (route.startsWith('journal/')) {
        assert.ok(doc.querySelector('.shiro-paper--travel'), route);
        assert.ok(doc.querySelector('#travelMap'), route);
        assert.ok(doc.querySelector('#travelJournalData'), route);
        assert.ok(doc.querySelector('#travelPhotoViewer'), route);
        assert.ok(doc.querySelector('link[href^="/css/photo-viewer.css?v="]'), route);
        const journal = JSON.parse(doc.querySelector('#travelJournalData').textContent);
        const covers = [...doc.querySelectorAll('.travel-cover')];
        assert.equal(covers.length, Object.keys(journal.albums).length, route);
        assert.ok(covers.length > 0);
        for (const cover of covers) {
          const album = journal.albums[cover.dataset.album];
          const photos = album.entries.flatMap(entry => entry.photos || []);
          const backs = [...cover.querySelectorAll('.travel-cover-back')];
          const src = cover.querySelector('.travel-cover-frame img')?.getAttribute('src');
          const front = photos.find(photo => (photo.preview || photo.src) === src);
          const others = new Set(photos.map(photo => photo.thumbnail).filter(url => url && url !== front?.thumbnail));
          assert.equal(backs.length, Math.min(2, others.size), route);
          for (const back of backs) {
            assert.ok(others.delete(back.getAttribute('src')), route);
            assert.equal(back.getAttribute('alt'), '', route);
            assert.equal(back.getAttribute('loading'), 'lazy', route);
          }
          if (!photos.length) continue;
          assert.ok(front, route);
          assert.ok(photos.filter(photo => photo.src.startsWith('/images/travel/'))
            .every(photo => photo.preview?.startsWith('/journal/previews/') && photo.previewBytes > 0));
        }
        assert.ok(doc.querySelector('script[type="module"][src^="/js/travel-journal.js?v="]'), route);
        assert.ok(doc.querySelector('link[rel="modulepreload"]'), route);
      } else if (route.startsWith('2024/')) {
        assert.ok(doc.querySelector('.post-page .prose-shiro'), route);
        assert.ok(doc.querySelector('#tocFab'), route);
        assert.ok(doc.querySelector('#tocPanel'), route);
        assert.ok(doc.querySelector('#readingProgress'), route);
        assert.ok(doc.querySelector('.highlight'), route);
      } else if (route.startsWith('archives/')) {
        assert.ok(doc.querySelector('[data-river]'), route);
        assert.ok(doc.querySelector('.river-filter a[data-topic]'), route);
        assert.match(doc.querySelector('.time-river').textContent, /COVID pandemic/);
        assert.equal(doc.querySelectorAll('.river-card').length, hexo.locals.get('posts').length);
      } else if (route === 'index.html' || /^page\/\d+\/index\.html$/.test(route)) {
        const entries = [...doc.querySelectorAll('.post-entry')];
        assert.ok(entries.length, route);
        assert.equal(doc.querySelector('.post-entry .entry-open'), null, route);
        for (const entry of entries) {
          const title = entry.querySelector('h2>a[href]');
          assert.ok(title?.textContent.trim(), route);
          const articleRoute = title.getAttribute('href').replace(/^\//, '').replace(/\/$/, '/index.html');
          assert.ok(hexo.route.get(articleRoute), articleRoute);
          const meta = entry.querySelector('.entry-bottom');
          assert.ok(meta, articleRoute);
          const fields = [...meta.children];
          assert.equal(fields[0].tagName, 'TIME', articleRoute);
          assert.equal(fields[0].className, 'entry-date', articleRoute);
          assert.match(fields[0].getAttribute('datetime'), /^\d{4}-\d{2}-\d{2}$/, articleRoute);
          assert.match(fields[0].textContent, /^[A-Za-z]{3} \d{2}, \d{4}$/, articleRoute);
          assert.equal(fields[2].className, 'entry-meta-item', articleRoute);
          assert.match(fields[2].textContent, /^\d+(?:\.\d+)?[kKmM]? words$/, articleRoute);
          assert.equal(entry.querySelectorAll('.entry-date').length, 1, articleRoute);
          assert.equal(fields.length, 3 + meta.querySelectorAll('.entry-topic').length * 2, articleRoute);
          for (let index = 1; index < fields.length; index += 2) {
            assert.equal(fields[index].className, 'entry-separator', articleRoute);
            assert.equal(fields[index].textContent, '·', articleRoute);
            assert.equal(fields[index].getAttribute('aria-hidden'), 'true', articleRoute);
          }
          for (const category of meta.querySelectorAll('.entry-topic')) {
            const categoryRoute = category.getAttribute('href').replace(/^\//, '').replace(/\/$/, '/index.html');
            assert.ok(hexo.route.get(categoryRoute), categoryRoute);
          }
        }
      }
    } finally { dom.window.close(); }
  }
});
