function captionFor(img) {
    const next = img.closest('p')?.nextElementSibling;
    const explicit = next?.matches('p[align="center"]') && /^Fig(?:ure)?\s*\d/i.test(next.textContent.trim()) ? next : null;
    explicit?.classList.add('media-caption');
    const caption = (explicit?.textContent || img.closest('figure')?.querySelector('figcaption')?.textContent
        || img.title || img.alt).trim();
    return /^(image|img|图片)$/i.test(caption) ? '' : caption;
}

function prepareGallery(container) {
    const photos = [];
    const placeTitle = container.closest('article')?.querySelector('h1')?.textContent.trim() || '';
    for (const img of container.querySelectorAll('img')) {
        const src = img.currentSrc || (img.getAttribute('src') && img.src);
        if (!/^(?:https?:|file:|blob:|data:image\/)/i.test(src) || img.closest('button, [role="button"], [usemap]')) continue;
        let link = img.closest('a');
        // Preserve linked illustrations and explicit download or new-tab actions.
        if (link && (link.href !== src || link.hasAttribute('download') || (link.target && link.target !== '_self'))) continue;
        if (!link) {
            const media = img.closest('picture') || img;
            link = img.ownerDocument.createElement('a');
            link.href = src;
            media.before(link);
            link.append(media);
        }
        link.dataset.lgItem = 'true';
        const caption = captionFor(img);
        photos.push({link, placeTitle, caption, alt: caption, get src() { return img.currentSrc || img.src; }});
    }
    photos.forEach(({link, caption}, index) => {
        if (!link.hasAttribute('aria-label')) {
            link.setAttribute('aria-label', `${caption ? `${caption}. ` : ''}Enlarge image ${index + 1} of ${photos.length}`);
        }
    });
    for (const paragraph of container.querySelectorAll('p')) {
        if (!paragraph.textContent.trim() && paragraph.querySelector('a[data-lg-item]') &&
            [...paragraph.children].every(child => child.matches('a[data-lg-item],br'))) paragraph.classList.add('media-block');
    }
    return photos;
}

export async function initArticleGallery(document, viewerURL) {
    const galleries = [...document.querySelectorAll('.prose-shiro')].map(prepareGallery).filter(photos => photos.length);
    const dialog = document.getElementById('travelPhotoViewer');
    if (!galleries.length || !dialog?.showModal) return;
    // Leave the source links usable if the viewer module is unavailable.
    const module = await import(viewerURL).catch(() => null);
    if (!module) return;
    dialog.lang = 'zh-CN';
    dialog.setAttribute('aria-label', '文章图片预览');
    dialog.classList.add('article-photo-viewer');
    const viewer = module.createPhotoViewer({dialog, clickToZoom: true});
    for (const photos of galleries) {
        photos.forEach(({link}, index) => {
            link.setAttribute('aria-haspopup', 'dialog');
            link.addEventListener('click', event => {
                if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                viewer.setPhotos(photos);
                viewer.open(index, link);
            });
        });
    }
}
