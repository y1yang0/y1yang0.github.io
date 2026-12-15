'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const nunjucks = require('nunjucks');
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.resolve(__dirname, '../themes/shiro', file), 'utf8');

test('搜索索引只保留文章文字，处理子目录并随内容变化刷新', () => {
    const helpers = {}, generators = {};
    const hexo = {
        config: { url: 'https://example.test/notes', root: '/notes/' },
        extend: {
            generator: { register(name, fn) { generators[name] = fn; } },
            helper: { register(name, fn) { helpers[name] = fn; } }
        }
    };
    vm.runInNewContext(read('scripts/search.js'), { require, hexo });
    const post = {
        title: 'A book', path: '2020/dive/', date: { format: () => 'Dec 01, 2020' },
        categories: { toArray: () => [{ name: 'JVM' }] },
        content: '<h2>About</h2><p>中文 &amp; <b>English</b></p><script>ignore me</script>' +
            '<table><tr><td class="gutter">100</td><td><pre>const x = 3;</pre></td></tr></table>'
    };
    const generate = () => generators.journal_search({ posts: { sort(order) {
        assert.equal(order, '-date');
        return { toArray: () => [post] };
    } } });
    const url = () => helpers.journal_search_url.call({ url_for: file => '/notes/' + file });
    const first = generate();
    assert.equal(first.path, 'search.json');
    assert.deepEqual(JSON.parse(first.data), [{
        title: 'A book', url: '/notes/2020/dive/', date: 'Dec 01, 2020',
        topics: 'JVM', text: 'About 中文 & English const x = 3;'
    }]);
    const original = url();
    assert.match(original, /^\/notes\/search\.json\?v=[0-9a-f]{12}$/);
    generate();
    assert.equal(url(), original);
    post.content = '<p>Updated</p>';
    generate();
    assert.notEqual(url(), original);
});

test('搜索按需加载，支持重试、中英查询、结果优先级和键盘选择', async t => {
    const html = nunjucks.renderString(read('layout/_partial/components/search.njk'), {
        journal_search_url: () => '/notes/search.json?v=1'
    });
    const dom = new JSDOM('<button id="openSearch" hidden></button>' + html, {
        url: 'https://example.test/notes/archives/', runScripts: 'outside-only'
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    const doc = window.document;
    const dialog = doc.querySelector('dialog');
    const trigger = doc.getElementById('openSearch');
    const input = doc.getElementById('searchQuery');
    const results = () => [...doc.querySelectorAll('.search-result')];
    const key = (key, options) => doc.activeElement.dispatchEvent(
        new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
    const search = text => {
        input.value = text;
        input.dispatchEvent(new window.Event('input'));
    };
    const tick = () => new Promise(resolve => setImmediate(resolve));
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    let requests = 0;
    window.fetch = async url => {
        assert.equal(url, '/notes/search.json?v=1');
        if (++requests === 1) return { ok: false };
        return { ok: true, json: async () => [
            { title: 'Notes', url: '/notes/a/', date: '2026', topics: 'AI', text: 'Compilers 与中文 <i>HTML</i>' },
            { title: 'Compilers', url: '/notes/b/', date: '2025', topics: 'Golang', text: 'Go' },
            { title: 'External', url: 'https://elsewhere.test/', date: '2025', topics: 'Go', text: 'Go' }
        ] };
    };
    window.eval(read('source/js/search.js'));
    assert.equal(trigger.hidden, false);
    assert.equal(requests, 0);
    key('k', { ctrlKey: true });
    await tick();
    assert.equal(dialog.open, true);
    assert.equal(doc.activeElement, input);
    assert.equal(doc.querySelector('.search-retry').hidden, false);
    doc.querySelector('.search-retry').click();
    await tick();
    assert.equal(results().length, 2);
    search('cOmPiLERS');
    assert.equal(results()[0].pathname, '/notes/b/');
    search('中文');
    assert.equal(doc.querySelector('.search-excerpt mark').textContent, '中文');
    assert.equal(doc.querySelector('.search-excerpt i'), null);
    search('GOLANG');
    assert.equal(results().length, 1);
    key('ArrowDown');
    assert.equal(doc.activeElement, results()[0]);
    key('ArrowUp');
    assert.equal(doc.activeElement, input);
    let selected;
    results()[0].addEventListener('click', event => { event.preventDefault(); selected = event.target.pathname; });
    key('Enter');
    assert.equal(selected, '/notes/b/');
    search('missing');
    assert.equal(results().length, 0);
    assert.match(doc.querySelector('.search-status').textContent, /No posts/);
    key('Escape');
    assert.equal(dialog.open, false);
    trigger.click();
    await tick();
    assert.equal(dialog.open, true);
    assert.equal(requests, 2);
});
