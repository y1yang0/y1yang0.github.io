function defaultFormatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB'];
    const unit = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log2(bytes) / 10)));
    return `${(bytes / 1024 ** unit).toLocaleString('en', {maximumFractionDigits: unit ? 1 : 0})}${units[unit]}`;
}

export function createPhotoViewer({dialog, imageLoader = null, formatFileSize = defaultFormatFileSize, clickToZoom = false,
    onChange = () => {}, onClose = () => {}, focusFallback = null}) {
    const viewer = dialog;
    const viewerImage = viewer.querySelector('#travelViewerImage');
    const viewerPreview = viewer.querySelector('#travelViewerPreview');
    const viewerPlace = viewer.querySelector('#travelViewerPlace');
    const viewerCaption = viewer.querySelector('#travelViewerCaption');
    const viewerCounter = viewer.querySelector('#travelViewerCounter');
    const viewerStatus = viewer.querySelector('#travelViewerStatus');
    const viewerRetry = viewer.querySelector('#travelViewerRetry');
    const viewerReset = viewer.querySelector('#travelViewerReset');
    const viewerClose = viewer.querySelector('[data-close-photo]');
    const viewerStage = viewer.querySelector('#travelViewerStage');
    const photoLens = viewer.querySelector('#travelPhotoLens');
    const photoMagnifier = viewer.querySelector('#travelPhotoMagnifier');
    const photoContext = photoMagnifier?.getContext('2d');
    const lensToggle = viewer.querySelector('#travelViewerLensToggle');
    const mouseMagnifier = window.matchMedia('(any-hover: hover) and (any-pointer: fine)');
    const text = value => typeof value === 'string' ? value : '';
    let gallery = [];
    let viewerIndex = 0;
    let viewerTrigger = null;
    let viewerRequest = 0;
    let viewerDecodeRequest = -1;
    let viewerOriginalSrc = '';
    let viewerLoadSrc = '';
    let viewerLease = null;
    let viewerFileMeta = null;
    let viewerFileSize = null;
    let viewerLoadProgress = null;
    let photoZoom = 1;
    let lensEnabled = false;
    let lensPoint = null;
    let photoPan = {x: 0, y: 0};
    const photoTouches = new Map();
    let photoGesture = null;
    let photoTap = null;
    function updateViewerMeta({sizeBytes, progress} = {}) {
        if (!viewerFileMeta) return;
        if (sizeBytes !== undefined) {
            viewerFileSize.textContent = formatFileSize(sizeBytes);
            viewerFileSize.hidden = !viewerFileSize.textContent;
        }
        if (progress !== undefined) {
            viewerLoadProgress.textContent = progress;
            viewerLoadProgress.hidden = !progress;
        }
        viewerFileMeta.hidden = viewerFileSize.hidden && viewerLoadProgress.hidden;
    }
    function setViewerCaption(photo) {
        viewerCaption.textContent = text(photo.caption) || photo.alt;
        const document = viewer.ownerDocument;
        viewerFileMeta = document.createElement('span');
        viewerFileMeta.className = 'image-file-meta';
        viewerFileSize = document.createElement('span');
        viewerFileSize.className = 'image-file-size';
        viewerLoadProgress = document.createElement('span');
        viewerLoadProgress.className = 'image-load-progress';
        viewerFileMeta.append(viewerFileSize, viewerLoadProgress);
        viewerCaption.append(viewerFileMeta);
        updateViewerMeta({sizeBytes: photo.sizeBytes || 0, progress: ''});
    }
    function cancelViewerLoad(keepPreview = false) {
        // Hiding the focused control would otherwise send keyboard input back to the page.
        const focused = viewer.ownerDocument.activeElement;
        if (viewer.open && focused && (focused === viewerRetry || focused === lensToggle)) {
            viewerClose.focus({preventScroll: true});
        }
        viewerRequest += 1;
        viewerOriginalSrc = '';
        viewerLoadSrc = '';
        viewerImage.removeAttribute('src');
        if (viewerPreview && !keepPreview) {
            viewerPreview.hidden = true;
            viewerPreview.removeAttribute('src');
        }
        viewerLease?.release();
        viewerLease = null;
        updateViewerMeta({progress: ''});
        if (viewerRetry) viewerRetry.hidden = true;
        setLensEnabled(false);
        if (lensToggle) lensToggle.disabled = true;
        resetPhotoTransform();
    }
    function showViewerError(request) {
        if (request !== viewerRequest || !viewer.open) return;
        viewerOriginalSrc = '';
        viewerLoadSrc = '';
        hidePhotoLens();
        viewerImage.hidden = true;
        viewerImage.removeAttribute('src');
        viewerLease?.release();
        viewerLease = null;
        viewerImage.setAttribute('aria-busy', 'false');
        viewerStatus.textContent = '原图暂时无法载入';
        updateViewerMeta({progress: ''});
        if (viewerRetry) viewerRetry.hidden = false;
    }
    async function finishViewerLoad(request, src) {
        if (request !== viewerRequest || !viewer.open || viewerImage.currentSrc !== src) return;
        if (viewerDecodeRequest === request) return;
        viewerDecodeRequest = request;
        try {
            await viewerImage.decode();
        } catch (_) {
            if (request === viewerRequest && viewerImage.currentSrc === src) showViewerError(request);
            return;
        }
        if (request !== viewerRequest || !viewer.open || !viewerImage.complete
            || !viewerImage.naturalWidth || viewerImage.currentSrc !== src) return;
        viewerImage.hidden = false;
        if (viewerPreview) viewerPreview.hidden = true;
        viewerImage.setAttribute('aria-busy', 'false');
        viewerStatus.textContent = '';
        viewerOriginalSrc = src;
        if (lensToggle) lensToggle.disabled = false;
        updateViewerMeta({progress: ''});
        if (viewerRetry) viewerRetry.hidden = true;
        const photo = gallery[viewerIndex];
        if (photo?.image?.isConnected && (!photo.image.naturalWidth || photo.button.classList.contains('is-unavailable'))) {
            photo.retryLoad?.();
        }
    }
    function viewerPhoto(index, {retry = false} = {}) {
        if (!gallery.length) return;
        const next = (index + gallery.length) % gallery.length;
        const photo = gallery[next];
        // A retry should keep the visible preview in place while reloading the original.
        const keepPreview = retry && viewerPreview && !viewerPreview.hidden && viewerIndex === next;
        cancelViewerLoad(keepPreview);
        const request = viewerRequest;
        viewerIndex = next;
        if (viewerPreview && photo.preview && !keepPreview) viewerPreview.src = photo.preview;
        if (viewerPlace) {
            viewerPlace.textContent = text(photo.placeTitle);
            viewerPlace.title = viewerPlace.textContent;
        }
        viewerImage.alt = photo.alt;
        viewerImage.setAttribute('aria-busy', 'true');
        viewerImage.hidden = true;
        viewerStatus.textContent = '高清原图加载中…';
        setViewerCaption(photo);
        viewerCaption.scrollTop = 0;
        viewerCounter.textContent = `${viewerIndex + 1} / ${gallery.length}`;
        viewer.querySelectorAll('[data-prev-photo],[data-next-photo]').forEach(button => { button.disabled = gallery.length < 2; });
        if (imageLoader) {
            updateViewerMeta({progress: photo.sizeBytes > 0 ? '加载 0%' : '加载中…'});
            try {
                viewerLease = imageLoader.load(photo.src, {
                    sizeBytes: photo.sizeBytes,
                    retry,
                    onProgress: ({percent}) => {
                        if (request !== viewerRequest || !viewer.open) return;
                        updateViewerMeta({
                            progress: Number.isFinite(percent) ? `加载 ${Math.max(0, Math.min(100, Math.round(percent)))}%` : '加载中…'
                        });
                    }
                });
                viewerLease.promise.then(resource => {
                    if (request !== viewerRequest || !viewer.open) return;
                    if (resource.sizeBytes > 0) {
                        photo.sizeBytes = resource.sizeBytes;
                        updateViewerMeta({sizeBytes: resource.sizeBytes});
                    }
                    viewerLoadSrc = resource.src;
                    viewerImage.src = viewerLoadSrc;
                    if (viewerImage.complete && viewerImage.naturalWidth) finishViewerLoad(request, viewerLoadSrc);
                }).catch(error => {
                    if (error?.name !== 'AbortError') showViewerError(request);
                });
            } catch (_) {
                showViewerError(request);
            }
        } else {
            viewerLoadSrc = new URL(photo.src, viewer.ownerDocument.baseURI).href;
            if (retry) {
                const retried = new URL(viewerLoadSrc);
                retried.searchParams.set('_journal_retry', `${Date.now()}-${request}`);
                viewerLoadSrc = retried.href;
            }
            viewerImage.src = viewerLoadSrc;
            if (viewerImage.complete && viewerImage.naturalWidth) finishViewerLoad(request, viewerLoadSrc);
        }
        onChange(viewerIndex, photo);
    }
    function openViewer(index, trigger, options = {}) {
        if (!viewer || !gallery[index]) return;
        viewerTrigger = trigger;
        if (!viewer.open) viewer.showModal();
        viewerPhoto(index, options);
    }
    viewerClose?.addEventListener('click', () => viewer.close());
    viewer?.querySelector('[data-prev-photo]')?.addEventListener('click', () => viewerPhoto(viewerIndex - 1));
    viewer?.querySelector('[data-next-photo]')?.addEventListener('click', () => viewerPhoto(viewerIndex + 1));
    viewerRetry?.addEventListener('click', () => viewerPhoto(viewerIndex, {retry: true}));
    viewerReset?.addEventListener('click', resetPhotoTransform);
    viewerPreview?.addEventListener('load', () => {
        if (viewer.open && viewerImage.hidden && viewerPreview.naturalWidth) viewerPreview.hidden = false;
    });
    lensToggle?.addEventListener('click', () => setLensEnabled(!lensEnabled));
    function updateLensAvailability() {
        if (!lensToggle) return;
        lensToggle.hidden = !photoContext || !mouseMagnifier.matches;
        if (lensToggle.hidden) setLensEnabled(false);
    }
    updateLensAvailability();
    mouseMagnifier.addEventListener('change', updateLensAvailability);
    viewer?.addEventListener('keydown', event => {
        if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
        if (lensEnabled && lensPoint && event.key.startsWith('Arrow')) {
            event.preventDefault();
            const step = event.shiftKey ? 60 : 20;
            const {x, y} = lensPoint;
            drawPhotoLens(x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0),
                y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0));
            return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            if (gallery.length > 1) viewerPhoto(viewerIndex + (event.key === 'ArrowLeft' ? -1 : 1));
        }
    });
    viewer?.addEventListener('click', event => {
        if (event.target !== viewer) return;
        const bounds = viewer.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) viewer.close();
    });
    viewer?.addEventListener('close', () => {
        if (viewer.open) return;
        cancelViewerLoad();
        (viewerTrigger?.isConnected ? viewerTrigger : focusFallback)?.focus({preventScroll: true});
        viewerImage.setAttribute('aria-busy', 'false');
        viewerStatus.textContent = '';
        onClose();
    });
    viewerImage?.addEventListener('load', () => finishViewerLoad(viewerRequest, viewerLoadSrc));
    viewerImage?.addEventListener('error', () => {
        if (!viewer.open || !viewerLoadSrc || viewerImage.getAttribute('src') !== viewerLoadSrc
            || !viewerImage.complete || viewerImage.naturalWidth > 0) return;
        showViewerError(viewerRequest);
    });
    function resetPhotoTransform() {
        photoTouches.forEach((_, id) => {
            if (viewerStage?.hasPointerCapture(id)) viewerStage.releasePointerCapture(id);
        });
        photoTouches.clear();
        photoGesture = null;
        photoTap = null;
        photoZoom = 1;
        photoPan = {x: 0, y: 0};
        if (viewerImage) viewerImage.style.transform = '';
        viewer?.classList.remove('is-photo-zoomed');
        if (viewerReset) {
            if (viewer.open && viewer.ownerDocument.activeElement === viewerReset) viewerClose.focus({preventScroll: true});
            viewerReset.hidden = true;
        }
    }
    function transformPhoto(scale, x, y) {
        photoZoom = Math.max(1, Math.min(5, scale));
        const limitX = Math.max(0, (viewerImage.offsetWidth * photoZoom - viewerStage.clientWidth) / 2);
        const limitY = Math.max(0, (viewerImage.offsetHeight * photoZoom - viewerStage.clientHeight) / 2);
        photoPan = {x: Math.max(-limitX, Math.min(limitX, x)), y: Math.max(-limitY, Math.min(limitY, y))};
        const zoomed = photoZoom > 1.01;
        if (!zoomed) photoPan = {x: 0, y: 0};
        viewerImage.style.transform = zoomed ? `translate(${photoPan.x}px,${photoPan.y}px) scale(${photoZoom})` : '';
        viewer.classList.toggle('is-photo-zoomed', zoomed);
        if (viewerReset) viewerReset.hidden = !zoomed;
        hidePhotoLens();
    }
    function photoTouchCenter() {
        const bounds = viewerStage.getBoundingClientRect();
        return {x: bounds.left + viewerImage.offsetLeft + viewerImage.offsetWidth / 2,
            y: bounds.top + viewerImage.offsetTop + viewerImage.offsetHeight / 2};
    }
    function startPhotoGesture(blockSwipe = false) {
        const points = [...photoTouches.values()];
        if (points.length >= 2) {
            const [a, b] = points;
            photoGesture = {kind: 'pinch', distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
                mid: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}, center: photoTouchCenter(),
                zoom: photoZoom, pan: {...photoPan}};
            photoTap = null;
        } else if (points.length) {
            const point = points[0];
            photoGesture = {kind: 'single', start: {...point}, time: performance.now(),
                zoom: photoZoom, pan: {...photoPan}, blockSwipe};
        } else photoGesture = null;
    }
    viewerStage?.addEventListener('pointerdown', event => {
        const mouse = clickToZoom && event.pointerType === 'mouse' && event.button === 0 && event.target === viewerImage;
        if (!viewer.open || !(mouse || event.pointerType === 'touch')) return;
        setLensEnabled(false);
        photoTouches.set(event.pointerId, {x: event.clientX, y: event.clientY});
        viewerStage.setPointerCapture(event.pointerId);
        startPhotoGesture(photoTouches.size > 1);
    });
    viewerStage?.addEventListener('pointermove', event => {
        if (!photoTouches.has(event.pointerId) || !photoGesture) return;
        event.preventDefault();
        const point = {x: event.clientX, y: event.clientY};
        photoTouches.set(event.pointerId, point);
        if (photoGesture.kind === 'pinch') {
            if (!viewerOriginalSrc) return;
            const [a, b] = [...photoTouches.values()];
            if (!a || !b) return;
            const midpoint = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
            const scale = Math.max(1, Math.min(5, photoGesture.zoom * Math.hypot(b.x - a.x, b.y - a.y) / photoGesture.distance));
            const ratio = scale / photoGesture.zoom;
            transformPhoto(scale,
                midpoint.x - photoGesture.center.x - (photoGesture.mid.x - photoGesture.center.x - photoGesture.pan.x) * ratio,
                midpoint.y - photoGesture.center.y - (photoGesture.mid.y - photoGesture.center.y - photoGesture.pan.y) * ratio);
        } else if (photoGesture.zoom > 1.01) {
            transformPhoto(photoGesture.zoom, photoGesture.pan.x + point.x - photoGesture.start.x,
                photoGesture.pan.y + point.y - photoGesture.start.y);
        }
    }, {passive: false});
    function endPhotoGesture(event) {
        if (!photoTouches.has(event.pointerId)) return;
        const gesture = photoGesture;
        const onlyTouch = photoTouches.size === 1;
        photoTouches.delete(event.pointerId);
        if (viewerStage.hasPointerCapture(event.pointerId)) viewerStage.releasePointerCapture(event.pointerId);
        if (event.type !== 'pointercancel' && onlyTouch && gesture?.kind === 'single' && !gesture.blockSwipe) {
            const dx = event.clientX - gesture.start.x;
            const dy = event.clientY - gesture.start.y;
            const elapsed = performance.now() - gesture.time;
            const threshold = Math.max(45, Math.min(85, viewerStage.clientWidth * .18));
            const mouse = event.pointerType === 'mouse';
            if (!mouse && gallery.length > 1 && gesture.zoom <= 1.01 && Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.25 && elapsed < 800) {
                photoTap = null;
                viewerPhoto(viewerIndex + (dx < 0 ? 1 : -1));
            } else if (viewerOriginalSrc && Math.hypot(dx, dy) < 10 && elapsed < 350) {
                const now = performance.now();
                // Zoom once per mouse click or double-click, and on a double tap for touch.
                const doubleTap = photoTap && now - photoTap.time < 320 && Math.hypot(event.clientX - photoTap.x, event.clientY - photoTap.y) < 30;
                if (mouse ? !doubleTap : doubleTap) {
                    if (photoZoom > 1.01) resetPhotoTransform();
                    else {
                        const center = photoTouchCenter();
                        transformPhoto(2.5, (center.x - event.clientX) * 1.5, (center.y - event.clientY) * 1.5);
                    }
                }
                photoTap = doubleTap ? null : {x: event.clientX, y: event.clientY, time: now};
            } else photoTap = null;
        } else if (event.type === 'pointercancel') photoTap = null;
        if (photoTouches.size) startPhotoGesture(true);
        else photoGesture = null;
    }
    viewerStage?.addEventListener('pointerup', endPhotoGesture);
    viewerStage?.addEventListener('pointercancel', endPhotoGesture);
    function hidePhotoLens() {
        if (photoLens) photoLens.hidden = true;
        viewer?.classList.remove('is-photo-magnifying');
    }
    function setLensEnabled(enabled) {
        lensEnabled = Boolean(enabled && viewerOriginalSrc && viewer.open && !lensToggle?.hidden);
        lensToggle?.setAttribute('aria-pressed', String(lensEnabled));
        if (!lensEnabled) { hidePhotoLens(); return; }
        resetPhotoTransform();
        const bounds = viewerImage.getBoundingClientRect();
        drawPhotoLens(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    }
    function drawPhotoLens(clientX, clientY) {
        if (!lensEnabled || !photoLens || !photoContext || !viewerImage.naturalWidth) return;
        const bounds = viewerImage.getBoundingClientRect();
        const scale = Math.min(bounds.width / viewerImage.naturalWidth, bounds.height / viewerImage.naturalHeight);
        if (!scale) { hidePhotoLens(); return; }
        const width = viewerImage.naturalWidth * scale;
        const height = viewerImage.naturalHeight * scale;
        const left = bounds.left + (bounds.width - width) / 2;
        const top = bounds.top + (bounds.height - height) / 2;
        const x = Math.max(0, Math.min(width, clientX - left));
        const y = Math.max(0, Math.min(height, clientY - top));
        lensPoint = {x: left + x, y: top + y};
        const stageBounds = viewerStage.getBoundingClientRect();
        photoLens.hidden = false;
        photoLens.style.left = `${lensPoint.x - stageBounds.left}px`;
        photoLens.style.top = `${lensPoint.y - stageBounds.top}px`;
        const size = photoLens.clientWidth;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const pixels = Math.round(size * ratio);
        if (photoMagnifier.width !== pixels || photoMagnifier.height !== pixels) {
            photoMagnifier.width = photoMagnifier.height = pixels;
        }
        photoContext.setTransform(pixels / size, 0, 0, pixels / size, 0, 0);
        photoContext.clearRect(0, 0, size, size);
        const sourceSize = size / (scale * 3);
        try {
            photoContext.drawImage(viewerImage,
                x / scale - sourceSize / 2, y / scale - sourceSize / 2, sourceSize, sourceSize,
                0, 0, size, size);
        } catch (_) {
            hidePhotoLens();
            return;
        }
        viewer.classList.add('is-photo-magnifying');
    }
    viewerImage?.addEventListener('pointermove', event => {
        if (lensEnabled && event.pointerType === 'mouse' && !event.buttons) drawPhotoLens(event.clientX, event.clientY);
    });
    viewerImage?.addEventListener('pointerleave', hidePhotoLens);
    viewerImage?.addEventListener('pointerdown', hidePhotoLens);
    viewer?.addEventListener('scroll', hidePhotoLens, {passive: true});
    window.addEventListener('scroll', hidePhotoLens, {passive: true});
    window.addEventListener('resize', hidePhotoLens, {passive: true});
    window.addEventListener('resize', resetPhotoTransform, {passive: true});
    window.addEventListener('blur', hidePhotoLens);


    return {
        setPhotos(photos) {
            if (gallery === photos) return;
            if (viewer.open) viewer.close();
            cancelViewerLoad();
            gallery = Array.isArray(photos) ? photos : [];
            viewerIndex = 0;
        },
        open: openViewer,
        close() { if (viewer.open) viewer.close(); },
        get isOpen() { return viewer.open; },
        get index() { return viewerIndex; },
        get photo() { return gallery[viewerIndex] || null; }
    };
}

