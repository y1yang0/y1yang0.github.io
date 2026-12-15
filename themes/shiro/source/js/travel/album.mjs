export function createAlbum({root, albums, stats, available = true, places = [], onSelect, onOpenPhoto, imageLoader, formatFileSize = () => ''}) {
    const albumCities = root.querySelector('#travelAlbumCities');
    const details = root.querySelector('#travelDetails');
    const heading = root.querySelector('#travelCityName');
    const entriesNode = root.querySelector('#travelEntries');
    const empty = root.querySelector('#travelEmpty');
    const countryName = root.dataset.countryName || '中国';
    const provinceLevel = root.dataset.mapLevel === 'province';
    const text = value => typeof value === 'string' ? value : '';
    const entries = id => Array.isArray(albums[id]?.entries) ? albums[id].entries.filter(entry => entry && typeof entry === 'object') : [];
    const photos = entry => Array.isArray(entry.photos) ? entry.photos.filter(photo => photo && typeof photo.src === 'string') : [];
    const hasRecord = id => !!stats[id]?.recorded;
    const photoCount = id => stats[id]?.photos || 0;
    const shortName = name => provinceLevel ? text(name) : text(name).replace(/(?:特别行政区|自治州|地区|市)$/u, '');
    const cityDescription = place => `${place.name}${hasRecord(place.id) ? ` · ${photoCount(place.id)} 张照片` : ''}`;
    const make = (tag, className, content) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined) node.textContent = content;
        return node;
    };
    const validImage = src => {
        if (!text(src).trim()) return '';
        try {
            const url = new URL(src, document.baseURI);
            return ['http:', 'https:', 'file:'].includes(url.protocol) ? url.href : '';
        } catch (_) { return ''; }
    };
    let selectedId = '';
    let gallery = [];
    let albumObserver;
    let albumLoadEpoch = 0;
    let albumLoading = 0;
    const albumLoadQueue = [];
    const mixedGroups = [];
    const host = root.ownerDocument.defaultView;
    const requestLayoutFrame = host.requestAnimationFrame
        ? callback => host.requestAnimationFrame(callback) : callback => host.setTimeout(callback, 0);
    const cancelLayoutFrame = host.cancelAnimationFrame
        ? frame => host.cancelAnimationFrame(frame) : frame => host.clearTimeout(frame);
    let layoutObserver;
    let layoutFrame = null;
    function renderCityControls() {
        const recordedCities = places.filter(city => hasRecord(city.id)).sort((a, b) => photoCount(b.id) - photoCount(a.id));
        albumCities.hidden = !recordedCities.length;
        albumCities.replaceChildren();
        recordedCities.forEach(city => {
            const count = photoCount(city.id);
            const button = make('button');
            button.append(make('span', '', shortName(city.name)), make('span', 'travel-album-count', count));
            button.type = 'button';
            button.dataset.cityId = city.id;
            button.setAttribute('aria-label', `${shortName(city.name)}，${count} 张照片`);
            button.title = cityDescription(city);
            button.setAttribute('aria-pressed', String(city.id === selectedId));
            button.addEventListener('click', () => onSelect(city.id, {scroll: true, focus: true}));
            albumCities.append(button);
        });
    }
    function markSelectedCity() {
        for (const button of albumCities.querySelectorAll('[data-city-id]')) {
            button.setAttribute('aria-pressed', String(button.dataset.cityId === selectedId));
        }
    }
    function clearAlbumLoads() {
        albumLoadEpoch += 1;
        albumObserver?.disconnect();
        layoutObserver?.disconnect();
        layoutObserver = null;
        host.removeEventListener('resize', scheduleMixedLayout);
        if (layoutFrame !== null) cancelLayoutFrame(layoutFrame);
        layoutFrame = null;
        mixedGroups.length = 0;
        albumLoadQueue.length = 0;
        albumLoading = 0;
        gallery.forEach(photo => {
            photo.loading = false;
            photo.queued = false;
            photo.image.removeAttribute('src');
            photo.image.setAttribute('aria-busy', 'false');
            photo.request?.release();
            photo.request = null;
            updatePhotoMeta(photo);
        });
    }
    function updatePhotoMeta(photo, progress = '') {
        photo.fileSize.textContent = photo.preview ? '' : formatFileSize(photo.sizeBytes);
        photo.fileSize.hidden = !photo.fileSize.textContent;
        photo.progress.textContent = progress;
        photo.progress.hidden = !progress;
        photo.metadata.hidden = photo.fileSize.hidden && photo.progress.hidden;
        scheduleMixedLayout();
    }
    function photoIsCurrent(photo, token = photo.loadToken) {
        return photo.loadEpoch === albumLoadEpoch && token === photo.loadToken && photo.image.isConnected;
    }
    function failPhotoLoad(photo, token = photo.loadToken) {
        if (!photoIsCurrent(photo, token)) return;
        photo.image.removeAttribute('src');
        photo.request?.release();
        photo.request = null;
        if (photo.preview) {
            photo.preview = '';
            finishAlbumLoad(photo);
            queueAlbumPhoto(photo);
            return;
        }
        photo.image.hidden = true;
        photo.image.setAttribute('aria-busy', 'false');
        photo.image.dataset.imageState = 'error';
        photo.button.classList.add('is-unavailable');
        if (!photo.button.querySelector('.travel-photo-error')) {
            photo.button.append(make('span', 'travel-photo-error', '照片暂时无法载入，点击重试'));
        }
        updatePhotoMeta(photo);
        finishAlbumLoad(photo);
    }
    function finishPhotoLoad(photo) {
        if (!photoIsCurrent(photo) || !photo.image.naturalWidth) return;
        photo.image.style.aspectRatio = photo.button.style.aspectRatio = `${photo.image.naturalWidth} / ${photo.image.naturalHeight}`;
        photo.image.hidden = false;
        photo.image.setAttribute('aria-busy', 'false');
        photo.image.dataset.imageState = 'loaded';
        photo.button.classList.remove('is-unavailable');
        photo.button.querySelector('.travel-photo-error')?.remove();
        updatePhotoMeta(photo);
        finishAlbumLoad(photo);
    }
    function pumpAlbumLoads() {
        while (albumLoading < 2 && albumLoadQueue.length) {
            const photo = albumLoadQueue.shift();
            photo.queued = false;
            if (!photo.image.isConnected || photo.image.hasAttribute('src')) continue;
            photo.loading = true;
            photo.loadEpoch = albumLoadEpoch;
            const token = photo.loadToken = (photo.loadToken || 0) + 1;
            albumLoading += 1;
            photo.image.loading = 'eager';
            photo.image.setAttribute('aria-busy', 'true');
            photo.image.dataset.imageState = 'loading';
            updatePhotoMeta(photo, '加载中…');
            const src = photo.preview || photo.src;
            if (!imageLoader) { photo.image.src = src; continue; }
            const request = imageLoader.load(src, {
                sizeBytes: photo.preview ? photo.previewBytes : photo.sizeBytes,
                onProgress: ({percent}) => {
                    if (!photoIsCurrent(photo, token) || !photo.loading) return;
                    updatePhotoMeta(photo, Number.isFinite(percent) ? `加载 ${percent}%` : '加载中…');
                }
            });
            photo.request = request;
            request.promise.then(resource => {
                if (!photoIsCurrent(photo, token)) return;
                if (!photo.preview && resource.sizeBytes > 0) photo.sizeBytes = resource.sizeBytes;
                updatePhotoMeta(photo, photo.progress.textContent || '加载中…');
                photo.image.src = resource.src;
                if (photo.image.complete && photo.image.naturalWidth) finishPhotoLoad(photo);
            }).catch(error => {
                if (error?.name !== 'AbortError') failPhotoLoad(photo, token);
            });
        }
    }
    function finishAlbumLoad(photo) {
        const pending = albumLoadQueue.indexOf(photo);
        if (pending >= 0) albumLoadQueue.splice(pending, 1);
        photo.queued = false;
        if (photo.loading && photo.loadEpoch === albumLoadEpoch) albumLoading = Math.max(0, albumLoading - 1);
        photo.loading = false;
        pumpAlbumLoads();
    }
    function queueAlbumPhoto(photo) {
        if (photo.queued || photo.loading || photo.image.hasAttribute('src')) return;
        photo.queued = true;
        albumLoadQueue.push(photo);
        pumpAlbumLoads();
    }
    function retryPhoto(photo) {
        if (!photoIsCurrent(photo) || photo.loading || photo.queued) return;
        photo.image.removeAttribute('src');
        photo.request?.release();
        photo.request = null;
        photo.image.hidden = false;
        photo.button.classList.remove('is-unavailable');
        photo.button.querySelector('.travel-photo-error')?.remove();
        queueAlbumPhoto(photo);
    }
    function scheduleMixedLayout() {
        if (!mixedGroups.length || layoutFrame !== null) return;
        const epoch = albumLoadEpoch;
        layoutFrame = requestLayoutFrame(() => {
            if (epoch !== albumLoadEpoch) return;
            layoutFrame = null;
            mixedGroups.forEach(fitMixedGroup);
        });
    }
    function fitMixedGroup(record) {
        const {group, photos} = record;
        if (!group.isConnected) return;
        const style = host.getComputedStyle(group);
        const columnGap = parseFloat(style.columnGap) || 0;
        const rowGap = parseFloat(style.rowGap) || 0;
        const ratios = photos.map(photo => {
            const [width, height] = photo.image.style.aspectRatio.split('/').map(Number);
            return height / width;
        });
        if (!ratios.every(ratio => Number.isFinite(ratio) && ratio > 0)) return;
        // 测量未旋转的 figure，包含图片边框、说明文字、文件大小和加载状态。
        const measure = () => {
            const width = group.getBoundingClientRect().width;
            const boxes = photos.map(photo => photo.button.parentElement.getBoundingClientRect());
            return {width, boxes, signature: [width, columnGap, rowGap, ...ratios,
                ...boxes.flatMap(box => [box.width, box.height])]};
        };
        let measurement = measure();
        const available = measurement.width - columnGap;
        if (available <= 0 || measurement.boxes.some(box => box.width <= 0)) return;
        // 忽略自身改列宽产生的观察器通知，避免持续重复排版。
        if (record.signature?.every((value, index) => Math.abs(value - measurement.signature[index]) < .1)) return;
        const errorFor = ({boxes}) => boxes[0].height - boxes[1].height - boxes[2].height - rowGap;
        let bestError = Infinity;
        let bestWeight = group.style.getPropertyValue('--travel-portrait-column');
        for (let attempt = 0; attempt < 8; attempt += 1) {
            const error = errorFor(measurement);
            if (Math.abs(error) < bestError) {
                bestError = Math.abs(error);
                bestWeight = group.style.getPropertyValue('--travel-portrait-column');
            }
            if (Math.abs(error) <= .5) break;
            // 移动列分界线：竖侧增高的同时，两横侧等比例缩短。
            const portraitWidth = measurement.boxes[0].width - error / ratios.reduce((sum, ratio) => sum + ratio, 0);
            if (portraitWidth <= 1 || portraitWidth >= available - 1) break;
            group.style.setProperty('--travel-portrait-column', `${portraitWidth / (available - portraitWidth)}fr`);
            measurement = measure();
        }
        // 换行临界点可能无法精确等高；保留误差最小的结果，限制校正次数以防抖动。
        if (Math.abs(errorFor(measurement)) > bestError + .1) {
            group.style.setProperty('--travel-portrait-column', bestWeight);
            measurement = measure();
        }
        record.signature = measurement.signature;
    }
    function observeMixedLayout() {
        if (!mixedGroups.length) return;
        const epoch = albumLoadEpoch;
        if (typeof host.ResizeObserver === 'function') {
            layoutObserver = new host.ResizeObserver(() => {
                if (epoch === albumLoadEpoch) scheduleMixedLayout();
            });
            mixedGroups.forEach(({group, photos}) => {
                layoutObserver.observe(group);
                photos.forEach(photo => layoutObserver.observe(photo.button.parentElement));
            });
        }
        host.addEventListener('resize', scheduleMixedLayout);
        scheduleMixedLayout();
    }
    function groupMixedPhotos(grid, items) {
        const orientation = ({width, height}) => {
            if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '';
            return height > width ? 'portrait' : width > height ? 'landscape' : '';
        };
        const directions = items.map(orientation);
        // 四张中有一张竖图时，优先用第一张横图开篇，其余三张仍按原序混排。
        const lead = directions.length === 4 && directions[0] === 'landscape'
            && directions.filter(value => value === 'landscape').length === 3 && directions.includes('portrait');
        if (lead) grid.firstElementChild.classList.add('is-single');
        if (items.length === 2 && directions.includes('portrait') && directions.includes('landscape')) {
            grid.classList.add('is-pair');
            grid.style.setProperty('--travel-pair-columns', items.map(photo => `${photo.width / photo.height}fr`).join(' '));
        }
        let index = lead ? 1 : 0;
        while (index + 2 < items.length) {
            const trio = items.slice(index, index + 3);
            const trioDirections = directions.slice(index, index + 3);
            if (trioDirections.filter(value => value === 'portrait').length !== 1
                || trioDirections.filter(value => value === 'landscape').length !== 2) {
                // 未能凑组时按原来的两张一行前进，避免在照片组前留下半空行。
                index += 2;
                continue;
            }
            const portraitIndex = trioDirections.indexOf('portrait');
            const portrait = trio[portraitIndex];
            const landscapes = trio.filter((_, position) => position !== portraitIndex);
            const group = make('div', 'travel-photo-mixed');
            group.dataset.portraitSide = portraitIndex === 0 ? 'left' : 'right';
            // 原图比例提供首屏初值，接入 DOM 后再按两侧实际总高度校正。
            const weight = portrait.width / portrait.height
                * landscapes.reduce((sum, photo) => sum + photo.height / photo.width, 0);
            group.style.setProperty('--travel-portrait-column', `${weight}fr`);
            grid.insertBefore(group, trio[0].button.parentElement);
            let landscapeIndex = 0;
            // 只增加排版容器，不打乱 DOM、相册索引、加载队列或翻页顺序。
            trio.forEach((photo, position) => {
                const figure = photo.button.parentElement;
                figure.dataset.photoLayout = position === portraitIndex ? 'portrait'
                    : landscapeIndex++ === 0 ? 'landscape-top' : 'landscape-bottom';
                group.append(figure);
            });
            mixedGroups.push({group, photos: [portrait, ...landscapes]});
            index += 3;
        }
        if (items.length - index === 1) grid.lastElementChild.classList.add('is-single');
    }
    function renderEntries(city) {
        clearAlbumLoads();
        gallery = [];
        const notes = entries(city.id);
        entriesNode.replaceChildren();
        entriesNode.hidden = !notes.length;
        empty.hidden = !!notes.length;
        if (!available) empty.querySelector('p').textContent = '旅行记录暂时无法读取，请刷新页面后再试。';
        document.getElementById('travelActiveProvince').textContent = provinceLevel ? countryName : city.province || countryName;
        heading.textContent = shortName(city.name);
        const count = photoCount(city.id);
        document.getElementById('travelCityMeta').textContent = !available ? '旅行记录暂时无法读取' : notes.length
            ? (count ? `${count} 张照片` : `${notes.length} 次记录`)
            : '尚未记录';
        notes.forEach(entry => {
            const article = make('article', 'travel-entry');
            if (text(entry.title).trim()) article.append(make('h3', 'travel-place-title', entry.title));
            const paragraphs = Array.isArray(entry.notes) ? entry.notes : text(entry.notes).split(/\n\s*\n/);
            paragraphs.filter(paragraph => text(paragraph).trim()).forEach(paragraph => article.append(make('p', '', paragraph)));
            article.classList.toggle('has-writing', !!article.childElementCount);
            const grid = make('div', 'travel-photo-grid');
            const entryStart = gallery.length;
            photos(entry).forEach(photo => {
                const src = validImage(photo.src);
                if (!src) return;
                const figure = make('figure', 'travel-photo');
                const button = make('button', 'travel-photo-open');
                const image = make('img');
                button.type = 'button';
                const alt = text(photo.alt) || `${shortName(city.name)}旅行照片`;
                button.setAttribute('aria-label', `放大照片：${alt}`);
                image.alt = alt;
                image.loading = 'lazy';
                image.decoding = 'async';
                if (photo.width > 0 && photo.height > 0) {
                    image.width = photo.width;
                    image.height = photo.height;
                }
                const ratio = photo.width > 0 && photo.height > 0 ? `${photo.width} / ${photo.height}` : '4 / 3';
                image.style.aspectRatio = ratio;
                button.style.aspectRatio = ratio;
                const index = gallery.length;
                // 跨记录沿用相册序号，重新打开相册时倾斜方向仍然一致。
                figure.dataset.photoTilt = index % 2 ? 'right' : 'left';
                const caption = make('figcaption');
                if (text(photo.caption)) caption.append(document.createTextNode(photo.caption));
                const metadata = make('span', 'image-file-meta');
                if (!text(photo.caption)) metadata.classList.add('image-file-meta-standalone');
                const fileSize = make('span', 'image-file-size');
                const progress = make('span', 'image-load-progress');
                metadata.append(fileSize, progress);
                caption.append(metadata);
                figure.classList.toggle('is-portrait', photo.height > photo.width);
                const placeTitle = [shortName(city.name), text(entry.title)].filter(Boolean).join(' · ');
                const item = {...photo, src, preview: validImage(photo.preview), placeTitle, alt, image, button, metadata, fileSize, progress};
                item.retryLoad = () => retryPhoto(item);
                updatePhotoMeta(item);
                gallery.push(item);
                button.addEventListener('click', () => onOpenPhoto(index, button, {retry: button.classList.contains('is-unavailable')}));
                image.addEventListener('load', () => {
                    finishPhotoLoad(item);
                });
                image.addEventListener('error', () => {
                    if (!image.complete || image.naturalWidth > 0) return;
                    failPhotoLoad(item);
                });
                button.append(image);
                figure.append(button, caption);
                grid.append(figure);
            });
            groupMixedPhotos(grid, gallery.slice(entryStart));
            if (grid.childElementCount) article.append(grid);
            entriesNode.append(article);
        });
        observeMixedLayout();
        if ('IntersectionObserver' in window) {
            const byButton = new Map(gallery.map(photo => [photo.button, photo]));
            const epoch = albumLoadEpoch;
            const observer = new IntersectionObserver(changes => {
                if (epoch !== albumLoadEpoch) return;
                changes.filter(change => change.isIntersecting).forEach(change => {
                    observer.unobserve(change.target);
                    queueAlbumPhoto(byButton.get(change.target));
                });
            }, {rootMargin: '360px 0px'});
            albumObserver = observer;
            gallery.forEach(photo => observer.observe(photo.button));
        } else gallery.forEach(queueAlbumPhoto);
        return gallery;
    }

    renderCityControls();
    return {
        render(place) {
            details.hidden = false;
            selectedId = place.id;
            const items = renderEntries(place);
            markSelectedCity();
            return items;
        },
        hide() {
            clearAlbumLoads();
            gallery = [];
            selectedId = '';
            details.hidden = true;
            markSelectedCity();
        },
        setPlaces(nextPlaces) {
            places = nextPlaces;
            renderCityControls();
        },
        get photos() { return gallery; },
        get heading() { return heading; }
    };
}

