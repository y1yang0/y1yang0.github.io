'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

function loadAssetExtensions(themeDir) {
  const helpers = {}, filters = {}, tags = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../themes/shiro/scripts/assets.js'), 'utf8'), {
    require, hexo: {
      theme_dir: themeDir,
      extend: {
        helper: { register: (name, fn) => { helpers[name] = fn; } },
        filter: { register: (name, fn) => { filters[name] = fn; } },
        tag: { register: (name, fn) => { tags[name] = fn; } }
      }
    }
  });
  return { helpers, filters, tags };
}

test('Journal module edits invalidate the entry URL and remain stable between builds', t => {
  const themeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-assets-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(themeDir)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(themeDir).startsWith('journal-assets-'));
    fs.rmSync(themeDir, { recursive: true, force: true });
  });
  const sourceDir = path.join(themeDir, 'source');
  const modulesDir = path.join(sourceDir, 'js/travel');
  fs.mkdirSync(modulesDir, { recursive: true });
  fs.writeFileSync(path.join(sourceDir, 'js/travel-journal.js'), '/* entry */');
  fs.writeFileSync(path.join(sourceDir, 'js/image-loading.mjs'), 'export const loadingVersion = 1;');
  fs.writeFileSync(path.join(modulesDir, 'map.mjs'), 'export const version = 1;');
  fs.writeFileSync(path.join(modulesDir, 'viewer.mjs'), 'export const viewer = true;');
  const { helpers, filters } = loadAssetExtensions(themeDir);
  const url = () => helpers.journal_asset.call({ url_for: asset => `/${asset}` }, 'js/travel-journal.js');
  const original = url();
  filters.before_generate();
  assert.equal(url(), original);
  fs.writeFileSync(path.join(modulesDir, 'map.mjs'), 'export const version = 2;');
  filters.before_generate();
  const changed = url();
  assert.notEqual(changed, original);
  fs.renameSync(path.join(modulesDir, 'viewer.mjs'), path.join(modulesDir, 'photo-viewer.mjs'));
  filters.before_generate();
  assert.notEqual(url(), changed);
  const beforeLoader = url();
  fs.writeFileSync(path.join(sourceDir, 'js/image-loading.mjs'), 'export const loadingVersion = 2;');
  filters.before_generate();
  assert.notEqual(url(), beforeLoader);
});

test('MAT 性能图由 ECharts 静态渲染，并区分缺测和开放的 PR', () => {
  const { tags } = loadAssetExtensions();
  const html = tags.mat_performance([], JSON.stringify({
    pullRequests: [224, 233, 235], open: [233],
    series: [
      { size: '6 GB', axis: [60, 70, 5], times: [66.49, null, 62.68] },
      { size: '31 GB', axis: [700, 850, 50], times: [796.81, 725.91, 712.09] }
    ]
  }));
  const doc = JSDOM.fragment(html);
  const plot = doc.querySelector('[data-chart-engine="echarts"][role="img"]');
  const svg = plot.querySelector('svg[viewBox][aria-hidden="true"]');
  const labels = [...svg.querySelectorAll('text')].map(label => label.textContent);
  assert.deepEqual(labels.filter(label => /^\d+\.\d{2}$/.test(label)), ['66.49', '62.68', '796.81', '725.91', '712.09']);
  assert.equal(svg.querySelectorAll('[stroke-dasharray]').length, 1);
  assert.equal(svg.querySelectorAll('[fill="var(--surface)"][stroke="var(--accent)"]').length, 1);
  assert.match(plot.getAttribute('aria-label'), /PR 233 \(open\), 725\.91 seconds/);
  assert.equal(doc.querySelector('script'), null);
});
