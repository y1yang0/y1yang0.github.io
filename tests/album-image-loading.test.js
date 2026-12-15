'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function fixture({ firstCount = 5, secondCount = 2, native = false, splitEntries = false, photoOverrides = [], observeLayout = false } = {}) {
  const previousWindow = global.window;
  const previousDocument = global.document;
  const dom = new JSDOM(`<section id="travelRoot" data-country-name="中国">
    <nav id="travelAlbumCities"></nav><section id="travelDetails" hidden>
      <h2 id="travelCityName"></h2><span id="travelActiveProvince"></span><p id="travelCityMeta"></p>
      <div id="travelEntries"></div><div id="travelEmpty"><p>尚未记录</p></div>
    </section></section>`, { url: 'https://journal.test/journal/' });
  global.window = dom.window;
  global.document = dom.window.document;
  const frames = new Map();
  let frameId = 0;
  dom.window.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  dom.window.cancelAnimationFrame = id => frames.delete(id);
  const resizeObservers = [];
  if (observeLayout) {
    dom.window.ResizeObserver = class {
      constructor(callback) { this.callback = callback; this.nodes = new Set(); this.disconnected = false; resizeObservers.push(this); }
      observe(node) { this.nodes.add(node); }
      disconnect() { this.nodes.clear(); this.disconnected = true; }
      trigger() { this.callback([]); }
    };
  }
  const places = [{ id: 'a', name: '甲市', province: '甲省' }, { id: 'b', name: '乙市', province: '乙省' }];
  const albumFor = (prefix, count) => ({ entries: [{ title: '旅行', notes: '',
    photos: Array.from({ length: count }, (_, index) => ({
      src: `/images/${prefix}${index + 1}.jpg`, alt: `${prefix}${index + 1}`,
      caption: index === 1 ? '' : `注解 ${index + 1}`, sizeBytes: (index + 1) * 1024,
      width: 640, height: 480
    })) }] });
  const albums = { a: albumFor('a', firstCount), b: albumFor('b', secondCount) };
  photoOverrides.forEach((overrides, index) => Object.assign(albums.a.entries[0].photos[index], overrides));
  if (splitEntries) {
    const entry = albums.a.entries[0];
    const remaining = entry.photos.splice(1);
    albums.a.entries.push({ title: '第二处景点', notes: '', photos: remaining });
  }
  const requests = [];
  const imageLoader = native ? undefined : {
    load(src, options) {
      const pending = deferred();
      const alt = new URL(src).pathname.split('/').pop().replace(/\.(?:jpg|webp)$/, '');
      const request = { src, options, ...pending, releases: 0, image: document.querySelector(`img[alt="${alt}"]`) };
      requests.push(request);
      options.onProgress({ loaded: 0, total: 0, percent: null });
      return { promise: pending.promise, release() {
        request.releases += 1;
        request.sourceAtRelease = request.image.getAttribute('src');
      } };
    }
  };
  const { createAlbum } = await import('../themes/shiro/source/js/travel/album.mjs');
  const root = document.getElementById('travelRoot');
  const opened = [];
  const album = createAlbum({ root, albums, imageLoader, places,
    stats: { a: { recorded: true, photos: firstCount }, b: { recorded: true, photos: secondCount } },
    formatFileSize: bytes => bytes > 0 ? `${bytes} B` : '', onSelect() {},
    onOpenPhoto(index, button, options) { opened.push({ index, button, options }); } });
  return { album, places, requests, dom, root, opened, frames, resizeObservers,
    flushLayout() {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach(callback => callback());
    },
    renderFirst: () => album.render(places[0]),
    dispose() {
      album.hide();
      dom.window.close();
      global.window = previousWindow;
      global.document = previousDocument;
    } };
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

function imageEvent(photo, type = 'load') {
  Object.defineProperty(photo.image, 'complete', { configurable: true, value: true });
  Object.defineProperty(photo.image, 'naturalWidth', { configurable: true, value: type === 'load' ? photo.width || 640 : 0 });
  Object.defineProperty(photo.image, 'naturalHeight', { configurable: true, value: type === 'load' ? photo.height || 480 : 0 });
  photo.image.dispatchEvent(new photo.image.ownerDocument.defaultView.Event(type));
}

test('相册只读预览，查看器仍保留原图、地点和文件大小', async () => {
  const f = await fixture({ firstCount: 1, photoOverrides: [{ preview: '/previews/a1.webp', previewBytes: 100 }] });
  try {
    const [photo] = f.renderFirst();
    assert.equal(f.requests[0].src, 'https://journal.test/previews/a1.webp');
    assert.equal(f.requests[0].options.sizeBytes, 100);
    f.requests[0].resolve({ src: 'blob:preview', sizeBytes: 100 });
    await flush();
    imageEvent(photo);
    assert.equal(photo.metadata.hidden, true);
    assert.equal(photo.sizeBytes, 1024);
    assert.equal(photo.src, 'https://journal.test/images/a1.jpg');
    assert.equal(photo.placeTitle, '甲 · 旅行');
    assert.equal(f.requests.length, 1);
  } finally { f.dispose(); }
});

test('预览加载失败时只回退原图一次', async () => {
  const f = await fixture({ firstCount: 1, photoOverrides: [{ preview: '/previews/a1.webp' }] });
  try {
    const [photo] = f.renderFirst();
    f.requests[0].reject(new Error('preview unavailable'));
    await flush();
    assert.equal(f.requests[1].src, photo.src);
    f.requests[1].reject(new Error('original unavailable'));
    await flush();
    assert.equal(f.requests.length, 2);
    assert.equal(photo.image.dataset.imageState, 'error');
  } finally { f.dispose(); }
});

test('四张照片以横图开篇，余下三张混排且顺序不变', async () => {
  const f = await fixture({ firstCount: 4, photoOverrides: [{}, {}, { width: 480, height: 640 }] });
  try {
    const photos = f.renderFirst();
    assert.ok(f.root.querySelector('.travel-photo-grid > .is-single:first-child'));
    assert.equal(f.root.querySelectorAll('.travel-photo-mixed img').length, 3);
    assert.deepEqual([...f.root.querySelectorAll('.travel-photo img')], photos.map(photo => photo.image));
  } finally { f.dispose(); }
});

test('every album image has caption size metadata, including an empty annotation, and byte progress clears after image load', async () => {
  const f = await fixture({ firstCount: 3 });
  try {
    const photos = f.renderFirst();
    assert.equal(f.root.querySelectorAll('figcaption').length, 3);
    photos.forEach((photo, index) => {
      assert.equal(photo.fileSize.textContent, `${(index + 1) * 1024} B`);
      assert.equal(photo.fileSize.hidden, false);
    });
    assert.equal(photos[1].metadata.parentElement.tagName, 'FIGCAPTION');
    assert.equal(photos[1].metadata.parentElement.firstChild, photos[1].metadata);
    assert.equal(photos[2].progress.hidden, true);
    f.requests[0].options.onProgress({ loaded: 256, total: 512, percent: 50 });
    assert.equal(photos[0].progress.textContent, '加载 50%');
    assert.equal(photos[0].fileSize.textContent, '1024 B');
    f.requests[0].options.onProgress({ loaded: 512, total: 512, percent: 100 });
    f.requests[0].resolve({ src: 'blob:downloaded-a1', sizeBytes: 1024 });
    await flush();
    assert.equal(photos[0].progress.textContent, '加载 100%');
    imageEvent(photos[0]);
    assert.equal(photos[0].progress.hidden, true);
    assert.equal(photos[0].fileSize.textContent, '1024 B');
    assert.equal(photos[0].image.dataset.imageState, 'loaded');
    assert.equal(photos[0].src, 'https://journal.test/images/a1.jpg');
  } finally { f.dispose(); }
});

test('相册照片跨记录固定交替倾斜，重新打开方向不变且说明和加载状态保持完整', async () => {
  const f = await fixture({ firstCount: 3, splitEntries: true });
  try {
    const photos = f.renderFirst();
    const readTilts = () => [...f.root.querySelectorAll('.travel-photo')].map(figure => figure.dataset.photoTilt);
    assert.deepEqual(readTilts(), ['left', 'right', 'left']);
    assert.ok(photos.every(photo => photo.button.parentElement.querySelector('figcaption') && photo.button.getAttribute('aria-label')));
    assert.equal(f.root.querySelectorAll('.travel-entry').length, 2);
    assert.equal(f.root.querySelectorAll('.travel-entry')[1].querySelector('.travel-photo').dataset.photoTilt, 'right');
    f.album.hide();
    f.renderFirst();
    assert.deepEqual(readTilts(), ['left', 'right', 'left']);
    assert.equal(f.album.photos[0].progress.textContent, '加载中…');
  } finally { f.dispose(); }
});

test('相邻一竖两横自动成组，覆盖竖图的三种位置且保留点击、字幕与倾斜顺序', async () => {
  for (let portraitIndex = 0; portraitIndex < 3; portraitIndex += 1) {
    const photoOverrides = Array.from({ length: 3 }, (_, index) => index === portraitIndex
      ? { width: 480, height: 640 } : { width: 640, height: 480 });
    const f = await fixture({ firstCount: 3, photoOverrides });
    try {
      const photos = f.renderFirst();
      const group = f.root.querySelector('.travel-photo-mixed');
      assert.ok(group);
      assert.equal(f.root.querySelectorAll('.travel-photo-mixed').length, 1);
      assert.equal(group.children.length, 3);
      assert.equal(group.dataset.portraitSide, portraitIndex === 0 ? 'left' : 'right');
      assert.equal(group.style.getPropertyValue('--travel-portrait-column'), '1.125fr');
      const figures = [...group.children];
      assert.equal(figures[portraitIndex].dataset.photoLayout, 'portrait');
      assert.deepEqual(figures.filter((_, index) => index !== portraitIndex).map(figure => figure.dataset.photoLayout),
        ['landscape-top', 'landscape-bottom']);
      assert.deepEqual(figures.map(figure => figure.dataset.photoTilt), ['left', 'right', 'left']);
      assert.deepEqual([...f.root.querySelectorAll('.travel-photo img')].map(image => image.alt), ['a1', 'a2', 'a3']);
      photos.forEach((photo, index) => {
        assert.equal(figures[index].querySelector('button'), photo.button);
        assert.equal(photo.image.style.aspectRatio, `${photo.width} / ${photo.height}`);
        assert.equal(figures[index].querySelector('.image-file-size').textContent, `${(index + 1) * 1024} B`);
        photo.button.click();
      });
      assert.deepEqual(f.opened.map(call => call.index), [0, 1, 2]);
      assert.ok(f.opened.every((call, index) => call.button === photos[index].button && !call.options.retry));
      f.album.hide();
      f.renderFirst();
      assert.deepEqual([...f.root.querySelectorAll('.travel-photo')].map(figure => figure.dataset.photoLayout),
        figures.map(figure => figure.dataset.photoLayout));
    } finally { f.dispose(); }
  }
});

test('混排可连续成组并保留前后普通照片，不重复、不遗漏、不打乱相册顺序', async () => {
  const photoOverrides = Array.from({ length: 9 }, (_, index) => [3, 6].includes(index)
    ? { width: 480, height: 640 } : { width: 640, height: 480 });
  const f = await fixture({ firstCount: 9, photoOverrides });
  try {
    const photos = f.renderFirst();
    const groups = [...f.root.querySelectorAll('.travel-photo-mixed')];
    assert.equal(groups.length, 2);
    assert.deepEqual(groups.map(group => [...group.querySelectorAll('img')].map(image => image.alt)),
      [['a3', 'a4', 'a5'], ['a6', 'a7', 'a8']]);
    assert.equal(f.root.querySelectorAll('.travel-photo-grid>.travel-photo').length, 3);
    assert.deepEqual([...f.root.querySelector('.travel-photo-grid').children].map(node =>
      node.classList.contains('travel-photo-mixed') ? 'mixed' : node.querySelector('img').alt),
    ['a1', 'a2', 'mixed', 'mixed', 'a9']);
    assert.deepEqual([...f.root.querySelectorAll('.travel-photo img')].map(image => image.alt), photos.map(photo => photo.alt));
    photos.forEach(photo => photo.button.click());
    assert.deepEqual(f.opened.map(call => call.index), photos.map((_, index) => index));
  } finally { f.dispose(); }
});

test('不足三张、无匹配方向或尺寸未知时保留普通两列，不跨景点记录凑组', async () => {
  const portrait = { width: 480, height: 640 };
  const landscape = { width: 640, height: 480 };
  const scenarios = [
    [portrait], [portrait, landscape], [landscape, landscape, landscape],
    [portrait, portrait, landscape], [portrait, landscape, { width: 480, height: 480 }],
    ...[undefined, 0, -1, NaN, Infinity, '640'].map(width => [portrait, landscape, { width, height: 480 }])
  ];
  for (const photoOverrides of scenarios) {
    const f = await fixture({ firstCount: photoOverrides.length, photoOverrides });
    try {
      const photos = f.renderFirst();
      assert.equal(f.root.querySelectorAll('.travel-photo-mixed').length, 0);
      assert.equal(f.root.querySelectorAll('.travel-photo-grid>.travel-photo').length, photos.length);
    } finally { f.dispose(); }
  }
  const f = await fixture({ firstCount: 3, splitEntries: true, photoOverrides: [portrait, landscape, landscape] });
  try {
    f.renderFirst();
    assert.equal(f.root.querySelectorAll('.travel-entry').length, 2);
    assert.equal(f.root.querySelectorAll('.travel-photo-mixed').length, 0);
  } finally { f.dispose(); }
});

test('混排忽略非法图片链接，加载并发、重试和切换城市释放行为保持不变', async () => {
  const f = await fixture({ firstCount: 4, photoOverrides: [
    { src: 'javascript:alert(1)' }, { width: 480, height: 640 }
  ] });
  try {
    const photos = f.renderFirst();
    assert.deepEqual(photos.map(photo => photo.alt), ['a2', 'a3', 'a4']);
    const group = f.root.querySelector('.travel-photo-mixed');
    assert.equal(group.children.length, 3);
    assert.equal(f.requests.length, 2);
    f.requests[0].options.onProgress({ percent: 50 });
    assert.equal(photos[0].progress.textContent, '加载 50%');
    f.requests[0].resolve({ src: 'blob:portrait', sizeBytes: 2048 });
    await flush();
    imageEvent(photos[0]);
    assert.equal(photos[0].image.style.aspectRatio, '480 / 640');
    assert.equal(f.requests.length, 3);
    f.requests[1].reject(new Error('offline'));
    await flush();
    photos[1].button.click();
    assert.equal(f.opened[0].index, 1);
    assert.equal(f.opened[0].options.retry, true);
    photos[1].retryLoad();
    assert.equal(f.requests.length, 4);
    assert.equal(photos[1].button.parentElement.parentElement, group);
    assert.equal(photos[1].button.parentElement.dataset.photoLayout, 'landscape-top');
    f.album.render(f.places[1]);
    assert.equal(f.root.querySelectorAll('.travel-photo-mixed').length, 0);
    assert.ok(f.requests.slice(0, 4).every(request => request.releases === 1));
    assert.ok(photos.every(photo => !photo.image.isConnected && !photo.image.hasAttribute('src')));
  } finally { f.dispose(); }
});

// jsdom 不执行 CSS 排版，使用可随列宽变化的几何模型校验真实总高度计算。
function mixedGeometry(f, photos, options = {}) {
  const group = f.root.querySelector('.travel-photo-mixed');
  const state = { width: 762, columnGap: 26, rowGap: 26, rounded: false,
    captionHeight: () => 31.1, ...options };
  const applyGaps = () => {
    group.style.columnGap = `${state.columnGap}px`;
    group.style.rowGap = `${state.rowGap}px`;
  };
  applyGaps();
  const boxes = () => {
    const weight = parseFloat(group.style.getPropertyValue('--travel-portrait-column'));
    const available = Math.max(0, state.width - state.columnGap);
    const portraitWidth = state.rounded ? Math.round(available * weight / (1 + weight)) : available * weight / (1 + weight);
    return photos.map((photo, index) => {
      const portrait = photo.button.parentElement.dataset.photoLayout === 'portrait';
      const width = portrait ? portraitWidth : available - portraitWidth;
      const [sourceWidth, sourceHeight] = photo.image.style.aspectRatio.split('/').map(Number);
      const ratio = sourceHeight / sourceWidth;
      // 模拟 border-box 图片与保留原比例的按钮，两者的布局高度取较大值。
      const borderHeight = Math.max(0, 3 * (1 - ratio));
      return { width, height: ratio * width + borderHeight + state.captionHeight(photo, width, index) };
    });
  };
  group.getBoundingClientRect = () => ({ width: state.width, height: 0 });
  photos.forEach((photo, index) => {
    photo.button.parentElement.getBoundingClientRect = () => boxes()[index];
  });
  const difference = () => boxes().reduce((height, box, index) =>
    height + (photos[index].button.parentElement.dataset.photoLayout === 'portrait' ? box.height : -box.height), -state.rowGap);
  return { group, state, boxes, difference, applyGaps };
}

test('混排按包含说明、边框及行间距的整体高度校正，桌面手机和竖图三种位置均等高', async () => {
  for (const width of [762, 330]) {
    for (let portraitIndex = 0; portraitIndex < 3; portraitIndex += 1) {
      const photoOverrides = Array.from({ length: 3 }, (_, index) => index === portraitIndex
        ? { width: 480, height: 640 } : { width: 640, height: 480 });
      const f = await fixture({ firstCount: 3, photoOverrides, observeLayout: true });
      try {
        const photos = f.renderFirst();
        const geometry = mixedGeometry(f, photos, { width, columnGap: width < 760 ? 20 : 26,
          rowGap: width < 760 ? 20 : 26, captionHeight: (_, __, index) => [31.1, 18, 53.2][index] });
        const observer = f.resizeObservers[0];
        assert.equal(observer.nodes.size, 4);
        assert.ok(observer.nodes.has(geometry.group));
        assert.ok(photos.every(photo => observer.nodes.has(photo.button.parentElement)));
        assert.ok(Math.abs(geometry.difference()) > 10);
        assert.equal(f.frames.size, 1);
        f.flushLayout();
        assert.ok(Math.abs(geometry.difference()) <= .5, `width=${width}, portrait=${portraitIndex}`);
        assert.ok(photos.every(photo => photo.image.style.aspectRatio === `${photo.width} / ${photo.height}`));
        assert.deepEqual([...f.root.querySelectorAll('.travel-photo img')].map(image => image.alt), ['a1', 'a2', 'a3']);
        const weight = geometry.group.style.getPropertyValue('--travel-portrait-column');
        observer.trigger();
        observer.trigger();
        assert.equal(f.frames.size, 1);
        f.flushLayout();
        assert.equal(geometry.group.style.getPropertyValue('--travel-portrait-column'), weight);
        assert.equal(f.frames.size, 0);
      } finally { f.dispose(); }
    }
  }
});

test('混排随字幕换行、加载进度、原图比例及容器宽度变化重新校正', async () => {
  const f = await fixture({ firstCount: 3, photoOverrides: [{ width: 480, height: 640 }], observeLayout: true });
  try {
    const photos = f.renderFirst();
    let extraCaption = 0;
    const geometry = mixedGeometry(f, photos, { captionHeight: (photo, width, index) =>
      31.1 + (index === 2 ? extraCaption + (width < 170 ? 22.1 : 0) : 0)
        + (photo.progress.textContent === '加载 100%' ? 22.1 : 0) });
    f.flushLayout();
    assert.ok(Math.abs(geometry.difference()) <= .5);
    const initial = geometry.group.style.getPropertyValue('--travel-portrait-column');
    extraCaption = 44.2;
    f.resizeObservers[0].trigger();
    f.flushLayout();
    assert.ok(Math.abs(geometry.difference()) <= .5);
    assert.notEqual(geometry.group.style.getPropertyValue('--travel-portrait-column'), initial);
    f.requests[0].options.onProgress({ percent: 100 });
    assert.equal(f.frames.size, 1);
    f.flushLayout();
    assert.ok(Math.abs(geometry.difference()) <= .5);
    f.requests[0].resolve({ src: 'blob:portrait', sizeBytes: 1024 });
    await flush();
    Object.defineProperty(photos[0].image, 'naturalWidth', { configurable: true, value: 600 });
    Object.defineProperty(photos[0].image, 'naturalHeight', { configurable: true, value: 900 });
    photos[0].image.dispatchEvent(new f.dom.window.Event('load'));
    f.flushLayout();
    assert.equal(photos[0].image.style.aspectRatio, '600 / 900');
    assert.equal(photos[0].progress.hidden, true);
    assert.ok(Math.abs(geometry.difference()) <= .5);
    geometry.state.width = 330;
    geometry.state.columnGap = geometry.state.rowGap = 20;
    geometry.applyGaps();
    f.resizeObservers[0].trigger();
    f.flushLayout();
    assert.ok(Math.abs(geometry.difference()) <= .5);
    photos.forEach(photo => photo.button.click());
    assert.deepEqual(f.opened.map(call => call.index), [0, 1, 2]);
  } finally { f.dispose(); }
});

test('隐藏与切换城市清理等高观察器和排版帧，陈旧回调不影响新相册', async () => {
  const f = await fixture({ firstCount: 3, photoOverrides: [{ width: 480, height: 640 }], observeLayout: true });
  try {
    const photos = f.renderFirst();
    const geometry = mixedGeometry(f, photos);
    const oldObserver = f.resizeObservers[0];
    const oldFrame = [...f.frames.values()][0];
    const oldWeight = geometry.group.style.getPropertyValue('--travel-portrait-column');
    f.album.render(f.places[1]);
    assert.equal(oldObserver.disconnected, true);
    assert.equal(f.frames.size, 0);
    f.dom.window.dispatchEvent(new f.dom.window.Event('resize'));
    assert.equal(f.frames.size, 0);
    const nextPhotos = f.renderFirst();
    const nextGeometry = mixedGeometry(f, nextPhotos);
    assert.equal(f.frames.size, 1);
    oldObserver.trigger();
    oldFrame();
    assert.equal(f.frames.size, 1);
    assert.equal(geometry.group.style.getPropertyValue('--travel-portrait-column'), oldWeight);
    f.flushLayout();
    assert.ok(Math.abs(nextGeometry.difference()) <= .5);
    f.resizeObservers[1].trigger();
    assert.equal(f.frames.size, 1);
    f.album.hide();
    assert.equal(f.resizeObservers[1].disconnected, true);
    assert.equal(f.frames.size, 0);
    f.resizeObservers[1].trigger();
    f.dom.window.dispatchEvent(new f.dom.window.Event('resize'));
    assert.equal(f.frames.size, 0);
  } finally { f.dispose(); }
});

test('不可测量时保留比例初值，无 ResizeObserver 时 resize 可校正且像素取整不会持续抖动', async () => {
  const f = await fixture({ firstCount: 3, photoOverrides: [{ width: 480, height: 640 }] });
  try {
    const photos = f.renderFirst();
    const geometry = mixedGeometry(f, photos, { width: 0 });
    f.flushLayout();
    assert.equal(geometry.group.style.getPropertyValue('--travel-portrait-column'), '1.125fr');
    geometry.state.width = 330;
    f.dom.window.dispatchEvent(new f.dom.window.Event('resize'));
    f.flushLayout();
    assert.ok(Math.abs(geometry.difference()) <= .5);
    geometry.state.rounded = true;
    geometry.state.captionHeight = (_, __, index) => index === 0 ? 31.3 : 53.6;
    let writes = 0;
    const setProperty = geometry.group.style.setProperty.bind(geometry.group.style);
    geometry.group.style.setProperty = (...args) => { writes += 1; return setProperty(...args); };
    f.dom.window.dispatchEvent(new f.dom.window.Event('resize'));
    f.flushLayout();
    assert.ok(writes > 0 && writes <= 9);
    assert.ok(Math.abs(geometry.difference()) <= 1.5);
    const previousWrites = writes;
    f.dom.window.dispatchEvent(new f.dom.window.Event('resize'));
    f.flushLayout();
    assert.equal(writes, previousWrites);
    assert.equal(f.frames.size, 0);
    geometry.group.remove();
    f.dom.window.dispatchEvent(new f.dom.window.Event('resize'));
    assert.doesNotThrow(() => f.flushLayout());
  } finally { f.dispose(); }
});

test('album starts at most two inline loads and holds a slot until the native image finishes', async () => {
  const f = await fixture();
  try {
    const photos = f.renderFirst();
    assert.equal(f.requests.length, 2);
    assert.equal(photos.filter(photo => photo.loading).length, 2);
    f.requests[0].resolve({ src: 'blob:a1', sizeBytes: 1024 });
    await flush();
    assert.equal(f.requests.length, 2);
    imageEvent(photos[0]);
    assert.equal(f.requests.length, 3);
    assert.equal(photos.filter(photo => photo.loading).length, 2);
    f.requests[1].reject(new Error('offline'));
    await flush();
    assert.equal(f.requests.length, 4);
    assert.equal(photos.filter(photo => photo.loading).length, 2);
    assert.equal(photos[1].image.dataset.imageState, 'error');
    f.requests[2].resolve({ src: 'blob:a3', sizeBytes: 3072 });
    await flush();
    imageEvent(photos[2]);
    assert.equal(f.requests.length, 5);
    assert.equal(photos.filter(photo => photo.loading).length, 2);
  } finally { f.dispose(); }
});

test('switching cities and hiding releases leases after removing sources and ignores stale results and progress', async () => {
  const f = await fixture({ firstCount: 2 });
  try {
    const oldPhotos = f.renderFirst();
    f.requests[0].resolve({ src: 'blob:old-a1', sizeBytes: 8192 });
    const newPhotos = f.album.render(f.places[1]);
    assert.equal(f.requests[0].releases, 1);
    assert.equal(f.requests[1].releases, 1);
    assert.equal(f.requests[0].sourceAtRelease, null);
    const previousProgress = oldPhotos[0].progress.textContent;
    f.requests[0].options.onProgress({ total: 8192, percent: 90 });
    f.requests[1].reject(new Error('stale failure'));
    await flush();
    assert.equal(oldPhotos[0].image.getAttribute('src'), null);
    assert.equal(oldPhotos[0].sizeBytes, 1024);
    assert.equal(oldPhotos[0].progress.textContent, previousProgress);
    assert.equal(oldPhotos[1].button.classList.contains('is-unavailable'), false);
    f.requests[2].resolve({ src: 'blob:new-b1', sizeBytes: 1024 });
    await flush();
    assert.equal(newPhotos[0].image.src, 'blob:new-b1');
    f.album.hide();
    assert.equal(f.requests[2].releases, 1);
    assert.equal(f.requests[3].releases, 1);
    assert.equal(f.requests[2].sourceAtRelease, null);
    assert.equal(newPhotos[0].image.getAttribute('src'), null);
    const hiddenProgress = newPhotos[1].progress.textContent;
    f.requests[3].options.onProgress({ total: 2048, percent: 75 });
    f.requests[3].resolve({ src: 'blob:hidden-b2', sizeBytes: 2048 });
    await flush();
    assert.equal(newPhotos[1].image.getAttribute('src'), null);
    assert.equal(newPhotos[1].progress.textContent, hiddenProgress);
    assert.equal(f.root.querySelector('#travelDetails').hidden, true);
  } finally { f.dispose(); }
});

test('retryLoad acquires the album lease and waits for its resource instead of copying a viewer source', async () => {
  const f = await fixture({ firstCount: 1 });
  try {
    const [photo] = f.renderFirst();
    f.requests[0].reject(new Error('offline'));
    await flush();
    assert.equal(photo.button.classList.contains('is-unavailable'), true);
    assert.equal(f.requests[0].releases, 1);
    photo.retryLoad();
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].src, 'https://journal.test/images/a1.jpg');
    assert.equal(photo.image.getAttribute('src'), null);
    assert.equal(photo.button.classList.contains('is-unavailable'), false);
    f.requests[1].resolve({ src: 'blob:album-owned-source', sizeBytes: 1024 });
    await flush();
    assert.equal(photo.image.src, 'blob:album-owned-source');
    assert.equal(photo.src, 'https://journal.test/images/a1.jpg');
    imageEvent(photo);
    f.album.hide();
    assert.equal(f.requests[1].releases, 1);
    assert.equal(f.requests[1].sourceAtRelease, null);
  } finally { f.dispose(); }
});

test('a loader native fallback preserves indeterminate progress until the image actually loads', async () => {
  const f = await fixture({ firstCount: 1 });
  try {
    const [photo] = f.renderFirst();
    assert.equal(photo.progress.textContent, '加载中…');
    f.requests[0].resolve({ src: photo.src, sizeBytes: 1024 });
    await flush();
    assert.equal(photo.progress.textContent, '加载中…');
    assert.equal(photo.loading, true);
    assert.equal(photo.image.getAttribute('aria-busy'), 'true');
    imageEvent(photo);
    assert.equal(photo.progress.hidden, true);
    assert.equal(photo.loading, false);
  } finally { f.dispose(); }
});

test('without an injected loader native loading retains file size and does not invent a percentage', async () => {
  const f = await fixture({ firstCount: 1, native: true });
  try {
    const [photo] = f.renderFirst();
    assert.equal(photo.fileSize.textContent, '1024 B');
    assert.equal(photo.progress.textContent, '加载中…');
    assert.equal(photo.image.src, 'https://journal.test/images/a1.jpg');
    imageEvent(photo);
    assert.equal(photo.progress.hidden, true);
    assert.equal(photo.fileSize.textContent, '1024 B');
  } finally { f.dispose(); }
});
