const { createHash } = require('node:crypto');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

// A Journal entry revision also covers its modules, whose imports inherit it.
const revisions = new Map();
const journalModules = () => [
  ...readdirSync(join(hexo.theme_dir, 'source/js/travel'))
    .filter(name => name.endsWith('.mjs')).sort().map(name => `js/travel/${name}`),
  'js/image-loading.mjs'
];
hexo.extend.filter.register('before_generate', () => revisions.clear());
function journalAsset(asset) {
  if (!revisions.has(asset)) {
    const files = [asset];
    if (asset === 'js/travel-journal.js') files.push(...journalModules());
    const digest = createHash('sha256');
    for (const file of files) {
      digest.update(file).update('\0').update(readFileSync(join(hexo.theme_dir, 'source', file))).update('\0');
    }
    revisions.set(asset, digest.digest('hex').slice(0, 12));
  }
  return `${this.url_for(asset)}?v=${revisions.get(asset)}`;
}
hexo.extend.helper.register('journal_asset', journalAsset);
// 入口在长篇 HTML 之后才被发现，动态导入又要再等一轮；提前并行预取整条模块链。
hexo.extend.helper.register('journal_module_preloads', function () {
  const entry = journalAsset.call(this, 'js/travel-journal.js');
  const revision = entry.slice(entry.indexOf('?'));
  return [entry, ...journalModules().map(file => `${this.url_for(file)}${revision}`)];
});

hexo.extend.tag.register('mat_performance', (_, body) => {
  const { init } = require('echarts');
  const { escapeHTML } = require('hexo-util');
  const { pullRequests, open = [], series } = JSON.parse(body);
  const ink = 'var(--ink)';
  const accent = 'var(--accent)';
  const muted = 'var(--muted)';
  const line = 'var(--line)';
  const width = 520;
  const height = series.length * 103 + 25;
  const description = series.map(({ size, times }) => `${size}: ${times.flatMap((time, i) => {
    const pr = pullRequests[i];
    const label = `PR ${pr}${open.includes(pr) ? ' (open)' : ''}`;
    return time == null ? [] : [`${label}, ${time.toFixed(2)} seconds`];
  }).join('; ')}.`).join(' ');
  const chart = init(null, null, { renderer: 'svg', ssr: true, width, height });
  try {
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: 'system-ui, sans-serif', fontSize: 13 },
      title: series.map(({ size }, i) => ({
        text: size, left: 18, top: i * 103 + 4, padding: 0,
        textStyle: { color: ink, fontSize: 15, fontWeight: 600 }
      })),
      grid: series.map((_, i) => ({ left: 51, right: 18, top: i * 103 + 31, height: 63, outerBoundsMode: 'none' })),
      xAxis: series.map((_, i) => ({
        gridIndex: i, type: 'category', data: pullRequests.map(pr => `#${pr}`),
        show: i === series.length - 1, axisLine: { lineStyle: { color: line } },
        axisTick: { show: false }, axisLabel: { color: ink, fontWeight: 500, interval: 0, margin: 12 }
      })),
      yAxis: series.map(({ axis: [min, max, interval] }, i) => ({
        gridIndex: i, type: 'value', min, max, interval,
        axisLabel: { color: muted, margin: 8 }, splitLine: { lineStyle: { color: line } }
      })),
      series: series.flatMap(({ times }, i) => {
        const base = { type: 'line', xAxisIndex: i, yAxisIndex: i, silent: true };
        let previous;
        const bridges = [];
        times.forEach((value, j) => {
          if (value == null) return;
          if (previous != null && j - previous > 1) {
            bridges.push({ ...base, connectNulls: true, showSymbol: false,
              data: times.map((time, k) => k === previous || k === j ? time : null),
              lineStyle: { color: accent, width: 1.5, type: 'dashed', opacity: 0.52 } });
          }
          previous = j;
        });
        return [...bridges, {
          ...base, symbol: 'circle', symbolSize: 7,
          data: times.map((value, j) => value != null && open.includes(pullRequests[j])
            ? { value, itemStyle: { color: 'var(--surface)', borderColor: accent, borderWidth: 1.8 } } : value),
          itemStyle: { color: accent }, lineStyle: { color: accent, width: 2.2 },
          label: { show: true, color: ink, fontWeight: 600, distance: 8,
            formatter: ({ value }) => Number(value).toFixed(2) }
        }];
      })
    });
    const svg = chart.renderToSVGString({ useViewBox: true }).replace('<svg ', '<svg aria-hidden="true" focusable="false" ');
    return `<div class="mat-plot" role="img" aria-label="Mean first-open time by pull request. ${escapeHTML(description)}" data-chart-engine="echarts">${svg}</div>`;
  } finally {
    chart.dispose();
  }
}, { ends: true });
