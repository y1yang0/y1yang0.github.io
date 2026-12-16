'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const variants = [
  { field: 'preview', resize: { width: 960, height: 960, fit: 'inside', withoutEnlargement: true } },
  { field: 'thumbnail', resize: { width: 144, height: 144, fit: 'cover' } }
];
const webp = { quality: 78 };

async function renderPreview(source, target, resize) {
  const cached = await fs.promises.stat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (cached?.size) return cached.size;
  // Parallel test runs and interrupted builds must never expose a partial WebP.
  const temporary = target + '.' + randomUUID();
  try {
    const result = await sharp(source).rotate().resize(resize).webp(webp).toFile(temporary);
    await fs.promises.rename(temporary, target);
    return result.size;
  } finally {
    await fs.promises.rm(temporary, { force: true });
  }
}

// Only use the deduplicated paths already validated by addTravelImageMetadata.
async function buildTravelPreviews(metadata, { sourceDir, cacheDir, sourceHash, urlFor }) {
  if (!metadata.size) return [];
  await fs.promises.mkdir(cacheDir, { recursive: true });
  const pending = metadata.entries();
  const routes = [];
  async function worker() {
    for (const [pathname, dimensions] of pending) {
      const source = path.join(sourceDir, pathname);
      // Hexo has already hashed its assets. Standalone use can hash the file directly.
      const content = sourceHash?.(source) || await fs.promises.readFile(source);
      for (const { field, resize } of variants) {
        const recipe = JSON.stringify([sharp.versions.sharp, resize, webp]);
        const key = createHash('sha256').update(recipe).update(pathname).update('\0').update(content)
          .digest('hex').slice(0, 24);
        const target = path.join(cacheDir, key + '.webp');
        const route = `journal/${field}s/${key}.webp`;
        const bytes = await renderPreview(source, target, resize);
        if (field === 'preview') dimensions.previewBytes = bytes;
        dimensions[field] = urlFor(route);
        routes.push({ path: route, data: () => fs.createReadStream(target) });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, metadata.size) }, worker));
  return routes;
}

module.exports = { buildTravelPreviews };
