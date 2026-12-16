'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { parse } = require('hexo-front-matter');
const { JSDOM } = require('jsdom');

const theme = path.resolve(__dirname, '../themes/shiro');
const templates = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(theme, 'layout')), { autoescape: false });
const about = parse(fs.readFileSync(path.resolve(__dirname, '../source/about/index.md'), 'utf8'));
const script = fs.readFileSync(path.join(theme, 'source/js/about.js'), 'utf8');

function render(t) {
  const html = templates.render('page.njk', {
    config: { author: 'Yi Yang', title: '楊易' },
    page: { ...about, path: 'about/index.html', content: '<p>More notes.</p>' },
    is_page: () => true, is_post: () => false, is_archive: () => false, is_home: () => false,
    is_category: () => false, is_tag: () => false, date: () => '2026',
    url_for: value => value, full_url_for: () => '/', journal_asset: value => '/' + value,
    journal_search_url: () => '/search.json'
  });
  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  t.after(() => window.close());
  return window;
}

test('About 分列显示每个项目与职务，支持附加 Markdown 正文', t => {
  const { document } = render(t);
  const article = document.querySelector('.about-page');
  assert.equal(article.querySelector('.prose-shiro p').textContent, 'More notes.');
  const projects = [...article.querySelectorAll('.about-projects a')];
  assert.deepEqual(projects.map(link => link.href), about.profile.projects.map(project => project.url));
  projects.forEach((link, index) => {
    const { name, role } = about.profile.projects[index];
    assert.equal(link.textContent.trim().replace(/\s+/g, ' '), name + ' ' + role);
    assert.equal(link.querySelector('.about-role').textContent, role);
    assert.equal(link.querySelector('svg'), null);
  });
  assert.equal(article.querySelector('#aboutEmail').href, 'mailto:' + about.profile.email);
  assert.equal(article.querySelector('#copyEmail').hidden, true);
});

test('复制邮箱时提供状态反馈，剪贴板权限被拒绝时选中地址方便手动复制', async t => {
  const window = render(t);
  const button = window.document.querySelector('#copyEmail');
  const status = window.document.querySelector('#emailStatus[role="status"]');
  let copied;
  window.navigator.clipboard = { writeText: async text => { copied = text; } };
  window.eval(script);
  assert.equal(button.hidden, false);
  button.click();
  await new Promise(setImmediate);
  assert.equal(copied, about.profile.email);
  assert.equal(status.textContent, 'Copied');
  window.navigator.clipboard.writeText = async () => { throw new Error('Permission denied'); };
  button.click();
  await new Promise(setImmediate);
  assert.equal(status.textContent, 'Copy failed');
  assert.equal(window.getSelection().toString(), about.profile.email);
});
