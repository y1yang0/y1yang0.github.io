'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Hexo = require('hexo');
const { highlight } = require('hexo-util');
const { parseDocument, DomUtils } = require('htmlparser2');
const { JSDOM } = require('jsdom');
const { parse } = require('cssom');

const root = path.resolve(__dirname, '..');
const context = { date: value => String(value.getUTCFullYear()) };
const readingCss = fs.readFileSync(path.join(root, 'themes/shiro/source/css/journal.css'), 'utf8');
const readingSheet = parse(readingCss);

function readingStyle(selector, media) {
  const result = {};
  const rules = media ? [...readingSheet.cssRules].filter(rule => rule.media?.mediaText === media)
    .flatMap(rule => [...rule.cssRules]) : readingSheet.cssRules;
  for (const rule of rules) {
    if (!rule.selectorText?.split(/,(?![^(]*\))/).map(value => value.trim()).includes(selector)) continue;
    for (let i = 0; i < rule.style.length; i++) {
      const name = rule.style[i];
      result[name] = rule.style.getPropertyValue(name);
    }
  }
  return result;
}

function readingVariables(theme) {
  const selector = theme === 'dark' ? 'html.dark' : 'html[data-theme=warm]';
  const variables = { ...readingStyle(':root'), ...(theme === 'white' ? {} : readingStyle(selector)),
    ...readingStyle('.prose-shiro'), ...(theme === 'white' ? {} : readingStyle(`${selector} .prose-shiro`)) };
  const resolve = name => {
    assert.ok(variables[name], `缺少 ${theme} 主题变量 ${name}`);
    return variables[name].replace(/var\((--[\w-]+)\)/g, (_, dependency) => resolve(dependency));
  };
  return resolve;
}

function loadTimeline() {
  const helpers = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'themes/shiro/scripts/timeline.js'), 'utf8'), {
    hexo: { extend: { helper: { register: (name, fn) => { helpers[name] = fn; } } } }
  });
  assert.equal(typeof helpers.journal_timeline, 'function');
  return helpers.journal_timeline.bind(context);
}

test('时间线保留空白年份、分类匹配和 AI era 起始标记', () => {
  const timeline = loadTimeline();
  const cat = (name, slug = name) => ({ name, path: `categories/${slug}/` });
  const post = (date, ...categories) => ({ date: new Date(date), title: date, categories });
  const result = timeline([
    post('2020-12-01', cat('JVM')),
    post('2026-02-27', cat('AI')),
    post('2018-03-02', cat('AI')),
    post('2027-01-01', cat('Compiler'), cat('Golang', 'Compiler/Golang')),
    post('2023-05-27', cat('Compiler'))
  ], 2026, 'categories/AI/');
  assert.deepEqual(Array.from(result.stretches, s => s.type === 'year' ? s.year : `${s.from}-${s.to}`),
    [2027, 2026, '2024-2025', 2023, '2021-2022', 2020, '2019-2019', 2018]);
  assert.deepEqual(Array.from(result.stretches.filter(s => s.eraStart), s => s.year), [2026]);
  assert.equal(result.first, 2018);
  assert.equal(result.last, 2027);
  assert.equal(result.total, 5);
  assert.equal(result.matched, 2);
  const entries = Array.from(result.stretches.flatMap(s => s.entries || []));
  assert.deepEqual(entries.map(e => e.side), ['left', 'right', 'left', 'right', 'left']);
  assert.deepEqual(Array.from(entries[0].topics), ['categories/Compiler/', 'categories/Compiler/Golang/']);
  assert.deepEqual(entries.map(e => e.match), [false, true, false, false, true]);
});

test('时间线支持空列表与 Hexo 集合，未配置 AI era 时不添加标记', () => {
  const timeline = loadTimeline();
  const empty = timeline([]);
  assert.equal(empty.stretches.length, 0);
  assert.equal(empty.total, 0);
  assert.equal(empty.matched, 0);
  assert.equal(empty.first, null);
  assert.equal(empty.last, null);
  const result = timeline({ toArray: () => [{ date: new Date('2020-12-01'), categories: { toArray: () => [] } }] });
  assert.equal(result.total, 1);
  assert.equal(result.matched, 1);
  assert.equal(result.stretches[0].year, 2020);
  assert.equal(result.stretches[0].era, false);
  assert.equal(result.stretches[0].eraStart, false);
});

test('全新 Hexo 实例会自动加载并注册归档所需的 journal_timeline', async t => {
  const hexo = new Hexo(root, { silent: true });
  t.after(() => hexo.exit());
  await hexo.init();
  assert.equal(hexo.config.theme, 'shiro');
  const timeline = hexo.extend.helper.get('journal_timeline');
  assert.equal(typeof timeline, 'function');
  assert.equal(timeline.call(context, [{ date: new Date('2020-12-01') }], 2026).stretches[0].year, 2020);
});

test('目录已读状态仅用灰色淡化，不带圆点或删除线，当前章节保留强调色游标', () => {
  const css = fs.readFileSync(path.join(root, 'themes/shiro/source/css/journal.css'), 'utf8');
  const rule = selector => {
    const start = css.indexOf(`\n${selector} {`);
    assert.notEqual(start, -1, `缺少目录样式：${selector}`);
    return css.slice(start + 1, css.indexOf('}', start) + 1);
  };
  const read = rule('.toc a.toc-read:not(.toc-active)');
  assert.match(read, /opacity:\s*\.75\s*;/);
  assert.match(read, /text-decoration:\s*none\s*;/);
  assert.doesNotMatch(css.slice(css.indexOf('.toc {'), css.indexOf('.post-tags {')), /line-through/);
  assert.match(rule('.toc a'), /color:\s*var\(--muted\)/);
  assert.doesNotMatch(css, /\.toc a\.toc-read[^{}]*::(?:before|after)\s*\{/);
  assert.match(rule('.toc a:hover,.toc a.toc-active'), /color:\s*var\(--accent\)/);
  assert.match(rule('.toc a.toc-active'), /font-weight:\s*600/);
  assert.match(rule('.toc a.toc-active::before'), /background:\s*var\(--accent\)/);
  const focused = rule('.toc a.toc-read:hover,.toc a.toc-read:focus-visible');
  assert.match(focused, /opacity:\s*1\s*;/);
  assert.match(focused, /color:\s*var\(--accent\)/);
});

test('侧栏和弹窗目录同步已读状态，保留父级章节并支持向上回读', () => {
  const main = fs.readFileSync(path.join(root, 'themes/shiro/source/js/main.js'), 'utf8');
  const start = main.indexOf('    function updateReading() {');
  assert.notEqual(start, -1);
  const end = main.indexOf('    if (article) {', start);
  assert.notEqual(end, -1);
  const window = { scrollY: 260 };
  const headings = [
    { id: 'intro', tagName: 'H2', top: 0 },
    { id: 'first', tagName: 'H3', top: 120 },
    { id: 'second', tagName: 'H3', top: 240 },
    { id: 'end', tagName: 'H2', top: 480 }
  ].map(heading => ({ ...heading, getBoundingClientRect: () => ({ top: heading.top - window.scrollY }) }));
  const tocLinks = Array.from({ length: 2 }, () => headings.map(heading => {
    const classes = new Set();
    return {
      target: heading.id, classes, attributes: {},
      classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); } },
      setAttribute(name, value) { this.attributes[name] = value; },
      removeAttribute(name) { delete this.attributes[name]; }
    };
  })).flat();
  const sandbox = vm.createContext({
    window, innerHeight: 800,
    // 非固定的 Shiro 页头已滚出视口，不能影响章节判断。
    header: { getBoundingClientRect: () => ({ bottom: -500 }) },
    progress: null, tocIndex: null, readingTools: null, sectionLabel: null,
    article: { getBoundingClientRect: () => ({ top: -window.scrollY, bottom: 2000 - window.scrollY }) },
    headings, headingIndex: new Map(headings.map((heading, index) => [heading.id, index])),
    tocLinks, tocTargets: new Map(tocLinks.map(link => [link, link.target])),
    previousHeading: '', previousIndexHeight: -1
  });
  vm.runInContext(main.slice(start, end), sandbox);
  const check = (scrollY, active, read) => {
    window.scrollY = scrollY;
    vm.runInContext('updateReading()', sandbox);
    for (const link of tocLinks) {
      assert.equal(link.classes.has('toc-read'), read.includes(link.target), `${link.target} 已读状态`);
      assert.equal(link.classes.has('toc-active'), link.target === active, `${link.target} 当前状态`);
      assert.equal(link.attributes['aria-current'], link.target === active ? 'location' : undefined);
    }
  };
  check(260, 'second', ['first']);
  check(500, 'end', ['intro', 'first', 'second']);
  check(0, 'intro', []);
});

test('引用块在桌面和手机上无上下内边距，并清除首尾元素外边距', () => {
  const css = fs.readFileSync(path.join(root, 'themes/shiro/source/css/journal.css'), 'utf8');
  const quotes = [...css.matchAll(/(?:^|\n)[ \t]*\.prose-shiro blockquote \{([^}]+)\}/g)];
  assert.equal(quotes.length, 2);
  for (const [, declarations] of quotes) {
    assert.match(declarations, /padding:\s*0\s+\d+px\s+0\s+\d+px\s*;/);
  }
  assert.match(quotes[0][1], /display:\s*flow-root\s*;/);
  assert.match(css, /\.prose-shiro blockquote>:first-child\s*\{\s*margin-top:0;\s*\}/);
  assert.match(css, /\.prose-shiro blockquote>:last-child\s*\{\s*margin-bottom:0;\s*\}/);
  assert.match(css, /\.prose-shiro blockquote p\+p\s*\{\s*margin-top:12px;\s*\}/);
});

test('正文强调与六级标题保留层级，行内代码恢复轻量排版且不影响代码块', () => {
  assert.equal(readingStyle('.prose-shiro strong')['font-weight'], '600');
  assert.equal(readingStyle('.prose-shiro b')['font-weight'], '600');
  assert.equal(readingStyle('.prose-shiro strong').color, 'var(--ink)');
  assert.equal(readingStyle('.prose-shiro em')['font-style'], 'italic');
  assert.equal(readingStyle('.prose-shiro i')['font-style'], 'italic');
  const sizes = ['1.76em', '1.43em', '1.2em', '1em', '.9375em', '.875em'];
  const weights = ['700', '600', '600', '600', '600', '600'];
  for (let i = 0; i < 6; i++) {
    const style = readingStyle(`.prose-shiro h${i + 1}`);
    assert.equal(style['font-size'], sizes[i]);
    assert.equal(style['font-weight'], weights[i]);
    assert.ok(style.margin && style['line-height']);
    assert.equal(style['font-family'], 'var(--serif)');
    assert.equal(style['scroll-margin-top'], '24px');
  }
  assert.match(readingCss, /:is\(a,blockquote,th,h1,h2,h3,h4,h5,h6\) :is\(strong,b\) \{color:inherit;\}/);
  const inline = readingStyle('.prose-shiro :not(pre)>code');
  assert.equal(inline['font-size'], '.85em');
  assert.equal(inline['font-weight'], '400');
  assert.equal(inline.padding, '0 2px');
  assert.equal(inline.margin, '0 .1em');
  assert.equal(inline.color, 'var(--inline-ink)');
  assert.equal(readingStyle('.prose-shiro :is(a,h1,h2,h3,h4,h5,h6,blockquote,th) code').color, undefined);
  assert.equal(inline.background, 'none');
  assert.equal(inline['overflow-wrap'], 'anywhere');
  assert.equal(readingStyle('.prose-shiro code')['font-family'], 'var(--mono)');
  assert.equal(readingStyle('.prose-shiro code::before').content, 'none');
  assert.equal(readingStyle('.prose-shiro pre code').font, 'inherit');
  assert.equal(readingStyle('.prose-shiro pre code').padding, '0');
});

test('荧光笔强调和行内代码按三主题恢复，装饰局限于正文且选中文字仍用原色', () => {
  const gradient = 'linear-gradient(100deg,transparent 1%,var(--prose-marker) 3%,var(--prose-marker) 97%,transparent 99%) center 85%/100% 40% no-repeat';
  for (const selector of ['.prose-shiro strong', '.prose-shiro b']) {
    const style = readingStyle(selector);
    assert.equal(style.background, gradient);
    assert.equal(style['box-decoration-break'], 'clone');
    assert.equal(style['-webkit-box-decoration-break'], 'clone');
  }
  const expected = {
    white: ['rgb(255 213 79 / .5)', '#0b7285', '#fafbfa', '#b13f2c'],
    warm: ['rgb(240 190 90 / .45)', '#b6432d', '#e4e9db', '#b6432d'],
    dark: ['rgb(227 149 122 / .28)', '#e3957a', '#2a342d', '#e3957a']
  };
  for (const [theme, values] of Object.entries(expected)) {
    const resolve = readingVariables(theme);
    assert.deepEqual(['--prose-marker', '--inline-ink', '--prose-quote-bg', '--prose-quote-rule'].map(resolve), values);
  }
  assert.equal(readingStyle('::selection').background, 'var(--marker)');
  assert.equal(readingStyle(':root')['--marker'], 'rgb(176 23 26 / .1)');
  assert.equal(readingStyle('.post-navigation strong').background, undefined);
  const print = readingStyle('html.dark .prose-shiro', 'print');
  assert.equal(print['--prose-marker'], expected.white[0]);
  assert.equal(print['--inline-ink'], expected.white[1]);
});

test('引用恢复不规则圆角和左侧手绘竖线，手机不裁切且不拦截鼠标', () => {
  const quote = readingStyle('.prose-shiro blockquote');
  assert.equal(quote.padding, '0 23px 0 30px');
  assert.equal(quote['border-left'], undefined);
  assert.equal(quote['border-radius'], '22px 7px 18px 6px/6px 18px 7px 22px');
  assert.equal(quote.font, '400 17px/1.85 var(--serif)');
  assert.equal(quote.quotes, 'none');
  const line = readingStyle('.prose-shiro blockquote::before');
  assert.equal(line.background, 'var(--prose-quote-rule)');
  assert.equal(line.mask, 'var(--prose-quote-mask) center/100% 100% no-repeat');
  assert.equal(line['-webkit-mask'], line.mask);
  assert.equal(line.left, '8px');
  assert.equal(line.top, '4px');
  assert.equal(line.bottom, '4px');
  assert.equal(line.width, '9px');
  assert.equal(line['pointer-events'], 'none');
  assert.match(readingStyle('.prose-shiro')['--prose-quote-mask'], /^url\("data:image\/svg\+xml,/);
  const mobile = readingStyle('.prose-shiro blockquote', '(max-width:720px)');
  assert.equal(mobile.padding, '0 18px 0 27px');
  assert.equal(mobile['font-size'], '16px');
  assert.equal(readingStyle('.prose-shiro a')['text-decoration-color'], 'var(--quote-rule)');
});

test('代码恢复旧 Shiro 完整语法配色，黑色主题有独立配色，引用与列表使用局部令牌', () => {
  const tokens = {
    'hljs-keyword': '--syntax-keyword', 'hljs-doctag': '--syntax-keyword',
    'hljs-type': '--syntax-keyword', 'hljs-variable.language_': '--syntax-keyword',
    'hljs-title': '--syntax-title', 'hljs-number': '--syntax-number',
    'hljs-literal': '--syntax-number', 'hljs-attr': '--syntax-number',
    'hljs-attribute': '--syntax-number', 'hljs-meta': '--syntax-number',
    'hljs-operator': '--syntax-number', 'hljs-variable': '--syntax-number',
    'hljs-string': '--syntax-string', 'hljs-regexp': '--syntax-string',
    'hljs-built_in': '--syntax-built', 'hljs-symbol': '--syntax-built',
    'hljs-comment': '--syntax-comment', 'hljs-name': '--syntax-tag',
    'hljs-quote': '--syntax-tag', 'hljs-selector-tag': '--syntax-tag',
    'hljs-subst': '--syntax-text', 'hljs-section': '--syntax-number',
    'hljs-bullet': '--syntax-bullet', 'hljs-emphasis': '--syntax-text',
    'hljs-strong': '--syntax-text', 'hljs-addition': '--syntax-add', 'hljs-deletion': '--syntax-delete'
  };
  const white = readingVariables('white');
  assert.equal(white('--syntax-keyword'), '#d73a49');
  assert.equal(white('--syntax-string'), '#032f62');
  assert.equal(white('--syntax-built'), '#e36209');
  assert.equal(white('--syntax-tag'), '#22863a');
  assert.equal(white('--syntax-comment'), '#6a737d');
  for (const theme of ['white', 'warm', 'dark']) {
    const value = readingVariables(theme);
    for (const [token, variable] of Object.entries(tokens)) {
      assert.equal(readingStyle(`.prose-shiro .highlight .${token}`).color, `var(${variable})`, token);
      assert.match(value(variable), /^#[\da-f]{6}$/i, `${theme} ${token}`);
    }
    for (const variable of ['--prose-body', '--prose-links', '--prose-bullets',
      '--prose-quotes', '--prose-quote-bg', '--prose-quote-rule', '--gutter-bg', '--gutter-ink']) {
      assert.ok(value(variable), `${theme} ${variable}`);
    }
  }
  const dark = readingVariables('dark');
  assert.equal(dark('--prose-body'), '#c9c4b8');
  assert.equal(dark('--inline-ink'), '#e3957a');
  assert.notEqual(dark('--syntax-keyword'), white('--syntax-keyword'));
  assert.notEqual(dark('--syntax-add-bg'), white('--syntax-add-bg'));
  assert.equal(readingStyle('.prose-shiro .highlight .hljs-addition').background, 'var(--syntax-add-bg)');
  assert.equal(readingStyle('.prose-shiro .highlight .hljs-deletion').background, 'var(--syntax-delete-bg)');
  assert.equal(readingStyle('.prose-shiro .highlight .hljs-strong')['font-weight'], '700');
  assert.equal(readingStyle('.prose-shiro .highlight .hljs-emphasis')['font-style'], 'italic');
  assert.equal(readingStyle('.prose-shiro blockquote').background, 'var(--prose-quote-bg)');
  assert.equal(readingStyle('.prose-shiro ul>li::marker').color, 'var(--prose-bullets)');
  assert.equal(readingStyle('.prose-shiro li>ul').margin, '.75em 0');
  assert.equal(readingStyle('.prose-shiro hr').margin, '3em 0');
});

test('代码行号和正文统一行高，手机沿用旧版隐藏行号，打印不继承深色文字', () => {
  assert.equal(readingStyle('.prose-shiro .highlight pre')['line-height'], '1.5');
  assert.equal(readingStyle('.prose-shiro .highlight pre')['font-size'], '14px');
  assert.equal(readingStyle('.prose-shiro .highlight .gutter').background, 'var(--gutter-bg)');
  assert.equal(readingStyle('.prose-shiro .highlight .gutter', '(max-width:640px)').display, 'none');
  assert.equal(readingStyle('.prose-shiro .highlight pre', '(max-width:720px)')['font-size'], '13px');
  assert.equal(readingStyle('.prose-shiro .highlight pre', '(max-width:360px)')['font-size'], '12px');
  assert.equal(readingStyle('.code-tools').position, 'sticky');
  assert.equal(readingStyle('.prose-shiro .highlight table')['table-layout'], undefined);
  const print = readingStyle('html.dark .prose-shiro', 'print');
  assert.equal(print['--prose-body'], '#1e293b');
  assert.equal(print['--syntax-keyword'], '#d73a49');
  assert.equal(print['--inline-ink'], '#0b7285');
});

test('完整 Hexo 文章管线保留标题、强调和语法 token，代码复制与表格滚动仍可用', async t => {
  const hexo = new Hexo(root, { silent: true });
  t.after(() => {
    hexo.database.save = async () => {};
    return hexo.exit();
  });
  await hexo.init();
  const code = '// 中文注释\n\nconst message = "' + 'long text '.repeat(24) + '";\nconsole.log(message);';
  const markdown = [
    ...Array.from({ length: 6 }, (_, i) => `${'#'.repeat(i + 1)} 标题 Heading ${i + 1}`),
    '**加粗 Bold**、*斜体 Italic*、<b>HTML 加粗</b> 与 `inline_code`。',
    '[链接中的 **强调** 和 `code`](https://example.test/)',
    '> 引用中的 **加粗** 与 `code`。',
    '- 列表项\n  - 嵌套项',
    '---',
    '```javascript\n' + code + '\n```',
    '```go\nfunc main() { println("hello") }\n```',
    '```diff\n-old value\n+new value\n```',
    '```plaintext\nplain code\n```',
    '| Item | Count |\n| --- | ---: |\n| A | 10 |'
  ].join('\n\n');
  const rendered = await hexo.post.render(null, { engine: 'markdown', content: markdown });
  const dom = new JSDOM(`<div class="prose-shiro">${rendered.content}</div>`, {
    url: 'https://example.test/', runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  const { window } = dom;
  const doc = window.document;
  for (let level = 1; level <= 6; level++) assert.ok(doc.querySelector(`h${level}[id]`));
  for (const selector of ['strong', 'em', 'b', 'p>code', 'a strong', 'a code', 'blockquote strong', 'ul ul', 'hr']) {
    assert.ok(doc.querySelector(selector), selector);
  }
  for (const selector of ['.hljs-keyword', '.hljs-string', '.hljs-comment', '.hljs-built_in', '.hljs-addition', '.hljs-deletion']) {
    assert.ok(doc.querySelector(selector), selector);
  }
  window.matchMedia = () => ({ matches: true });
  window.ResizeObserver = class { observe() {} };
  window.setTimeout = () => 1;
  window.clearTimeout = () => {};
  Object.defineProperties(window.HTMLElement.prototype, {
    scrollWidth: { configurable: true, get: () => 1200 },
    clientWidth: { configurable: true, get: () => 320 }
  });
  const copied = [];
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async text => copied.push(text) } });
  const main = fs.readFileSync(path.join(root, 'themes/shiro/source/js/main.js'), 'utf8');
  window.eval(main.slice(main.indexOf('const codeLanguages =')));
  window.eval('initializeArticleTools()');
  assert.equal(doc.querySelectorAll('.highlight-scroll').length, 4);
  assert.equal(doc.querySelectorAll('.copy-btn').length, 4);
  assert.equal(doc.querySelectorAll('.code-tools .code-lang').length, 4);
  assert.equal(doc.querySelectorAll('.code-tools .copy-btn').length, 4);
  assert.ok([...doc.querySelectorAll('.code-lang')].some(label => label.textContent === 'Plain text'));
  const wrap = doc.querySelector('.highlight.javascript .code-wrap');
  wrap.click();
  assert.equal(wrap.getAttribute('aria-pressed'), 'true');
  assert.ok(wrap.closest('.highlight').classList.contains('is-wrapped'));
  assert.equal(doc.querySelector('.highlight.javascript .code-lang').textContent, 'JavaScript');
  assert.equal(doc.querySelector('.highlight .gutter').getAttribute('aria-hidden'), 'true');
  const scroll = doc.querySelector('.highlight-scroll');
  assert.equal(scroll.tabIndex, 0);
  assert.equal(scroll.getAttribute('role'), 'region');
  scroll.scrollLeft = 200;
  scroll.dispatchEvent(new window.Event('scroll'));
  assert.equal(scroll.parentElement.classList.contains('can-scroll-left'), true);
  assert.ok(doc.querySelector('.table-frame>.table-scroll>table'));
  assert.equal(doc.querySelector('.table-scroll th').getAttribute('scope'), 'col');
  doc.querySelector('.highlight.javascript .copy-btn').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(copied.length, 1);
  assert.equal(copied[0].trimEnd(), code);
  assert.equal(doc.querySelector('.highlight.javascript .copy-btn').classList.contains('copied'), true);
});

test('只隐藏高亮器末尾换行，行号同步且保留代码内部及作者显式空行', () => {
  const css = fs.readFileSync(path.join(root, 'themes/shiro/source/css/journal.css'), 'utf8');
  assert.match(css, /\.prose-shiro \.highlight pre>br:last-child,\.prose-shiro \.highlight pre>code>br:last-child\s*\{\s*display:none;\s*\}/);
  const samples = ['console.log("<tag>");', '// 注释\n\nconsole.log("<tag>");', 'const n = 1;\n'];
  for (const hljs of [true, false]) {
    for (const gutter of [true, false]) {
      for (const code of samples) {
        const document = parseDocument(highlight(code, { lang: 'javascript', wrap: true, hljs, gutter }));
        const cells = DomUtils.findAll(node => node.type === 'tag' && node.name === 'td', document.children);
        assert.equal(cells.length, gutter ? 2 : 1);
        for (const cell of cells) {
          const pre = cell.children.find(node => node.name === 'pre');
          const content = pre.children.find(node => node.name === 'code') || pre;
          assert.equal(content.children.at(-1).name, 'br');
          const visible = DomUtils.getText(content.children.slice(0, -1));
          const expected = cell.attribs.class === 'code' ? code : code.split('\n').map((_, index) => index + 1).join('\n');
          assert.equal(visible, expected);
          assert.equal(DomUtils.getText(content), `${expected}\n`);
        }
      }
    }
  }
});
