'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buffer } = require('node:stream/consumers');
const sharp = require('sharp');
const { addTravelImageMetadata, applyTravelImageMetadata } = require('../tools/travel-image-metadata');
const { buildTravelPreviews } = require('../tools/travel-previews');

test('相册预览和地图缩略图遵循 EXIF 方向、独立缓存且保留原图和远程链接', async t => {
  const sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'journal-previews-'));
  t.after(() => fs.rm(sourceDir, { recursive: true, force: true }));
  const directory = path.join(sourceDir, 'images/travel');
  await fs.mkdir(directory, { recursive: true });
  const large = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: 'red' } })
    .composite([{ input: { create: { width: 960, height: 1080, channels: 3, background: 'blue' } }, left: 0, top: 0 }])
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  await fs.writeFile(path.join(directory, 'large.jpg'), large);
  await sharp({ create: { width: 160, height: 120, channels: 3, background: 'blue' } })
    .png().toFile(path.join(directory, 'small.png'));
  const photos = [
    { src: '/images/travel/large.jpg' }, { src: '/images/travel/small.png' },
    { src: '/images/travel/large.jpg?duplicate=1' }, { src: 'https://example.test/external.jpg' }
  ];
  const journal = { albums: { city: { entries: [{ photos }] } } };
  const metadata = new Map();
  await addTravelImageMetadata(journal, { sourceDir, metadata });
  const cacheDir = path.join(sourceDir, '.cache');
  const options = { sourceDir, cacheDir, urlFor: route => '/notes/' + route };
  const routes = await buildTravelPreviews(metadata, options);
  applyTravelImageMetadata(journal, metadata);
  assert.equal(routes.length, 4);
  assert.equal(photos[0].preview, photos[2].preview);
  assert.equal(photos[0].thumbnail, photos[2].thumbnail);
  assert.equal(photos[0].sizeBytes, large.length);
  assert.equal(photos[0].src, '/images/travel/large.jpg');
  assert.deepEqual([photos[0].width, photos[0].height], [1080, 1920]);
  assert.deepEqual(photos[3], { src: 'https://example.test/external.jpg' });
  assert.deepEqual(await fs.readFile(path.join(directory, 'large.jpg')), large);
  for (const [index, width, height] of [[0, 540, 960], [1, 160, 120]]) {
    const photo = photos[index];
    assert.match(photo.preview, /^\/notes\/journal\/previews\/[a-f0-9]+\.webp$/);
    const route = routes.find(item => options.urlFor(item.path) === photo.preview);
    const output = await buffer(route.data());
    assert.equal(output.length, photo.previewBytes);
    const info = await sharp(output).metadata();
    assert.deepEqual([info.format, info.width, info.height, info.exif], ['webp', width, height, undefined]);
    assert.match(photo.thumbnail, /^\/notes\/journal\/thumbnails\/[a-f0-9]+\.webp$/);
    const thumbnail = routes.find(item => options.urlFor(item.path) === photo.thumbnail);
    const square = await buffer(thumbnail.data());
    const thumb = await sharp(square).metadata();
    assert.deepEqual([thumb.format, thumb.width, thumb.height, thumb.exif], ['webp', 144, 144, undefined]);
    if (index === 0) {
      // After EXIF rotation the blue left half must be above the red right half.
      const pixels = await sharp(square).raw().toBuffer();
      assert.ok(pixels[2] > 200);
      assert.ok(pixels.at(-3) > 200);
    }
  }

  // Reusing Hexo's file digest avoids touching the source on a cache hit.
  options.sourceHash = file => path.basename(file) + '-1';
  const previous = await buildTravelPreviews(metadata, options);
  const largeFile = path.join(directory, 'large.jpg');
  await fs.rename(largeFile, largeFile + '.bak');
  const cached = await buildTravelPreviews(metadata, options);
  assert.deepEqual(cached.map(item => item.path).sort(), previous.map(item => item.path).sort());
  await fs.rename(largeFile + '.bak', largeFile);
  const { preview, thumbnail } = metadata.get(photos[0].src);
  await buildTravelPreviews(metadata, { ...options, sourceHash: () => 'changed' });
  assert.notEqual(metadata.get(photos[0].src).preview, preview);
  assert.notEqual(metadata.get(photos[0].src).thumbnail, thumbnail);
});
