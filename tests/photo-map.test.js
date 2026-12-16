'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const photoMap = import('../themes/shiro/source/js/travel/photo-map.mjs');

const cities = [
  { id: 'hz', name: '杭州', province: '浙江省', center: [200, 170] },
  { id: 'sx', name: '绍兴', province: '浙江省', center: [227, 172] },
  { id: 'sh', name: '上海', province: '上海市', center: [460, 150] }
];
const overview = { view: [0, 0, 640, 420], scale: 1, width: 640, height: 420, size: 40 };
const zoom = { ...overview, view: [135, 118, 160, 105], scale: 4 };

test('相邻城市聚成一叠，放大后拆开并排除视野外的城市', async () => {
  const { layoutStacks } = await photoMap;
  const groups = options => layoutStacks(cities, options).map(group => group.places.map(place => place.id));
  assert.deepEqual(groups(overview), [['hz', 'sx'], ['sh']]);
  assert.deepEqual(groups(zoom), [['hz'], ['sx']]);
});

test('拖至左下角的照片叠连同地名避开缩放按钮，保留原始坐标', async () => {
  const { layoutStacks } = await photoMap;
  const controls = { top: 372, right: 136 };
  const places = cities.slice(0, 2).map((city, i) => ({ ...city, center: [38 + i * 96, 407] }));
  const stacks = layoutStacks(places, { ...overview, controls });
  assert.deepEqual(stacks.map(group => [group.anchorX, group.anchorY]), places.map(place => place.center));
  for (const {x, y} of stacks) {
    assert.ok(y + overview.size / 2 + 24 < controls.top || x - overview.size / 2 - 12 > controls.right);
  }
});

test('手机上关西四个府县各自成叠，缩略图互不遮挡', async () => {
  const { layoutStacks } = await photoMap;
  const { mapPlaces } = require('../tools/travel-journal');
  const japan = require('../tools/data/japan-map.json');
  const places = mapPlaces(japan, { mapLevel: 'province' })
    .filter(place => ['JP-26', 'JP-27', 'JP-28', 'JP-29'].includes(place.id));
  const size = 32;
  const groups = layoutStacks(places, { view: japan.viewBox, scale: .32, width: 320, height: 288, size });
  assert.equal(groups.length, 4);
  for (const [i, a] of groups.entries()) {
    for (const b of groups.slice(i + 1)) assert.ok(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) >= size);
  }
});

test('窄屏平移至地图边缘时，照片叠和地名留在视野内，城市不会遗漏或重复', async () => {
  const { layoutStacks } = await photoMap;
  const places = ['上海', '绍兴', '台州', '温州'].map((name, i) => ({
    name, province: i === 0 ? '上海市' : '浙江省', center: [276, 78 + 46 * i]
  }));
  const groups = layoutStacks(places, { view: [0, 0, 280, 238], scale: 1, width: 280, height: 238, size: 33 });
  assert.deepEqual(groups.flatMap(group => group.places.map(place => place.name)).sort(), places.map(place => place.name).sort());
  for (const [i, a] of groups.entries()) {
    assert.ok(a.x > 27 && a.x < 253 && a.y > 26 && a.y < 201);
    for (const b of groups.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= 53 || Math.abs(a.y - b.y) >= 60);
  }
});

test('点击照片叠筛选城市或查看景点，支持手记、返回和按原序跳转', async t => {
  const { createPhotoMap } = await photoMap;
  const { window } = new JSDOM(`<main><section id="travelAtlas">
    <a class="travel-cover" data-album="hz" data-thumbnail="/cover.webp"><img src="/search-result.webp"></a>
    <div id="travelMapStacks" style="--travel-stack-size:40px"></div>
    <aside class="travel-map-index" hidden>
      <h2 id="travelListTitle" tabindex="-1"></h2><span id="travelListCount"></span>
      <button id="travelListReset"></button><nav id="travelMapStops" hidden></nav>
      <nav id="travelAlbumCities">${cities.map(city =>
        `<button data-city-id="${city.id}"><span>${city.name}</span></button>`).join('')}</nav>
    </aside>
    <p id="travelStatus"></p></section></main>`);
  const { document } = window;
  const previous = { window: global.window, getComputedStyle: global.getComputedStyle };
  Object.assign(global, { window, getComputedStyle: window.getComputedStyle });
  t.after(() => {
    window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete global[key];
      else global[key] = value;
    }
  });
  const layer = document.getElementById('travelMapStacks');
  Object.defineProperties(layer, { clientWidth: { value: overview.width }, clientHeight: { value: overview.height } });
  const panel = document.querySelector('.travel-map-index');
  const cityList = document.getElementById('travelAlbumCities');
  const stops = document.getElementById('travelMapStops');
  const reset = document.getElementById('travelListReset');
  const visibleCities = () => [...cityList.querySelectorAll('button:not([hidden])')].map(button => button.dataset.cityId);
  const stack = name => layer.querySelector(`button[aria-label*="${name}"]`);
  const entry = title => ({ title, photos: [{ thumbnail: `/${title}.webp`, src: `/${title}.jpg` }] });
  const albums = {
    hz: { entries: [entry('西湖'), entry('灵隐寺')] },
    sx: { entries: [entry('东湖')] },
    sh: { entries: [{ title: '雨天', notes: ['散步。'] }] }
  };
  const opened = [];
  const map = createPhotoMap({ root: document.querySelector('main'), albums, onSelect: (...args) => opened.push(args) });
  map.prepare(cities, city => city.name);
  map.render(overview.view, overview.scale);
  assert.equal(panel.hidden, true);
  const group = stack('杭州');
  assert.equal(group.querySelector('.travel-stack-count').textContent, '3');
  assert.equal(group.querySelector('.travel-stack-print:last-child img').getAttribute('src'), '/cover.webp');
  group.click();
  assert.equal(panel.hidden, false);
  assert.equal(cityList.hidden, false);
  assert.deepEqual(visibleCities(), ['hz', 'sx']);
  assert.equal(stops.hidden, true);
  assert.equal(reset.hidden, false);
  reset.click();
  assert.equal(panel.hidden, true);
  assert.equal(document.activeElement, group);
  group.click();
  assert.equal(panel.hidden, false);
  group.click();
  assert.equal(panel.hidden, true);
  assert.equal(document.activeElement, group);

  const notes = stack('上海');
  notes.click();
  assert.equal(panel.hidden, false);
  assert.equal(cityList.hidden, true);
  assert.equal(stops.hidden, false);
  assert.match(stops.textContent, /雨天.*手记/);
  assert.equal(stops.querySelector('img'), null);
  stops.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(panel.hidden, true);
  assert.equal(document.activeElement, notes);

  map.render(zoom.view, zoom.scale);
  stack('杭州').click();
  assert.equal(panel.hidden, false);
  assert.equal(stops.hidden, false);
  assert.equal(stops.children.length, 2);
  assert.match(stops.children[1].textContent, /灵隐寺/);
  assert.deepEqual(opened, []);
  stops.children[1].click();
  assert.deepEqual(opened, [['hz', { scroll: true, focus: true, stop: 1 }]]);
});
