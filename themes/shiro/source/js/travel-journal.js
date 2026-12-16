async function initializeJournal() {
    const root = document.getElementById('travelJournal');
    if (!root) return;
    const revision = new URL(import.meta.url).search;
    const [albumModule, mapModule, viewerModule, navigationModule, directoryModule, loadingModule, photoMapModule] = await Promise.all([
        import(new URL(`./travel/album.mjs${revision}`, import.meta.url)),
        import(new URL(`./travel/map.mjs${revision}`, import.meta.url)),
        import(new URL(`./travel/photo-viewer.mjs${revision}`, import.meta.url)),
        import(new URL(`./travel/navigation.mjs${revision}`, import.meta.url)),
        import(new URL(`./travel/directory.mjs${revision}`, import.meta.url)),
        import(new URL(`./image-loading.mjs${revision}`, import.meta.url)),
        import(new URL(`./travel/photo-map.mjs${revision}`, import.meta.url))
    ]);
    const imageLoader = loadingModule.createImageLoader();
    window.addEventListener('pagehide', event => { if (!event.persisted) imageLoader.dispose(); });
    const live = root.querySelector('#travelStatus');
    const provinceLevel = root.dataset.mapLevel === 'province';
    const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
    let journal = {};
    try {
        const payload = JSON.parse(root.querySelector('#travelJournalData').textContent);
        if (isObject(payload)) journal = payload;
    } catch (_) {}
    const recordsAvailable = isObject(journal.albums) && isObject(journal.stats?.byPlace)
        && Object.values(journal.albums).every(album => isObject(album) && typeof album.name === 'string' && Array.isArray(album.entries));
    const recordsUnavailable = '旅行记录暂时无法读取，仍可浏览地图。';
    if (!recordsAvailable) live.classList.remove('visually-hidden');
    const albums = recordsAvailable ? journal.albums : {};
    const stats = recordsAvailable ? journal.stats.byPlace : null;
    const fallbackPlaces = new Map(Object.entries(albums).map(([id, album]) => [id, {id, name: album.name, province: ''}]));
    const keysByPlace = new Map(Object.entries(albums).map(([id, album]) => [id, new Set(
        album.entries.filter(isObject).flatMap(entry => (Array.isArray(entry.photos) ? entry.photos : []).flatMap(photo => {
            try { return [navigationModule.photoKey(photo.src, location.href)]; }
            catch (_) { return []; }
        }))
    )]));
    let navigation;
    let navigationStarted = false;
    let renderedPlace = '';
    let pendingStop = -1;
    function openAlbum(id, {stop = -1, ...options} = {}) {
        if (root.dataset.view === 'atlas') {
            const travelIndex = {...directory.snapshot(), id, stop, top: window.scrollY};
            history.replaceState({...history.state, travelIndex}, '', location.href);
        }
        pendingStop = stop;
        navigation.select(id, options);
        pendingStop = -1;
    }
    const directory = directoryModule.createDirectory({
        root, albums, onSelect: openAlbum,
        onModeChange(mode) {
            // Keep the current view in shared links and when switching countries.
            const viewURL = href => {
                const url = new URL(href);
                if (mode === 'map') url.searchParams.set('view', 'map');
                else if (url.searchParams.get('view') === 'map') url.searchParams.delete('view');
                return url;
            };
            for (const link of document.querySelectorAll('.travel-country-tabs a')) link.href = viewURL(link.href);
            const travelIndex = {...history.state?.travelIndex, mode};
            history.replaceState({...history.state, travelIndex}, '', viewURL(location.href));
        },
        onMap: () => map.showAtlas(navigation.atlasView)
    });
    const stops = directoryModule.createStops({root, onSelect: openAlbum});
    const map = mapModule.createMap({
        root, stats, defaultPlace: journal.defaultPlace,
        photoMap: Object.keys(albums).length ? photoMapModule.createPhotoMap({root, albums, onSelect: openAlbum}) : null,
        onSelect: openAlbum,
        onViewChange: view => navigation?.setAtlasView(view),
        onReady: places => {
            album.setPlaces(places);
            restoreAfterMap();
        },
        onError: () => {
            album.setPlaces([...fallbackPlaces.values()]);
            restoreAfterMap();
        }
    });
    const album = albumModule.createAlbum({
        root, albums, stats: stats || {}, available: recordsAvailable, places: [...fallbackPlaces.values()],
        imageLoader, formatFileSize: loadingModule.formatFileSize,
        onSelect: openAlbum,
        onOpenPhoto: (index, trigger, options) => viewer.open(index, trigger, options)
    });
    const viewer = viewerModule.createPhotoViewer({
        dialog: root.querySelector('#travelPhotoViewer'),
        imageLoader, formatFileSize: loadingModule.formatFileSize,
        focusFallback: album.heading,
        onChange: (_, photo) => navigation.photoChanged(navigationModule.photoKey(photo.src, location.href)),
        onClose: () => navigation.photoClosed()
    });
    navigation = navigationModule.createNavigation({
        provinceLevel, legacyPlaces: journal.legacyPlaces || {}, initialView: map.initialView,
        isPlace: id => !!(map.getPlace(id) || fallbackPlaces.get(id)),
        isPhoto: (id, key) => !!keysByPlace.get(id)?.has(key),
        canValidate: () => map.ready,
        onRoute: renderRoute
    });
    function restoreAfterMap() {
        if (navigationStarted) navigation.restore({force: true, refreshMap: true, preserveScroll: true});
        else { navigationStarted = true; navigation.start(); }
    }
    function renderRoute(route, {atlasView, scroll = false, focus = false} = {}) {
        const origin = history.state?.travelIndex;
        directory.restore(origin || {mode: root.dataset.mode});
        if (!route.place) {
            root.dataset.view = 'atlas';
            viewer.close();
            viewer.setPhotos([]);
            album.hide();
            renderedPlace = '';
            map.showAtlas(atlasView);
            live.textContent = recordsAvailable ? `已返回${root.dataset.mode === 'map' ? '旅行地图' : '全部相册'}。` : recordsUnavailable;
            if (scroll) window.scrollTo({top: origin?.top || 0, behavior: 'instant'});
            if (focus) directory.focus(origin?.id, origin?.stop);
            return;
        }
        const place = map.getPlace(route.place) || fallbackPlaces.get(route.place);
        if (!place) return;
        root.dataset.view = 'album';
        if (renderedPlace !== route.place) {
            viewer.close();
            viewer.setPhotos(album.render(place));
            stops.update(route.place);
            renderedPlace = route.place;
        }
        const index = route.photo ? album.photos.findIndex(photo => navigationModule.photoKey(photo.src, location.href) === route.photo) : -1;
        if (index >= 0) {
            if (!viewer.isOpen || viewer.index !== index) viewer.open(index, album.photos[index].button);
        } else viewer.close();
        const summary = stats?.[route.place];
        live.textContent = recordsAvailable
            ? `已选择${place.name}，${summary?.recorded ? `${summary.photos} 张照片` : '还没有旅行记录'}。`
            : `已选择${place.name}。${recordsUnavailable}`;
        if (scroll) {
            if (pendingStop >= 0) stops.jump(pendingStop);
            else root.querySelector('#travelDetails').scrollIntoView({behavior: 'instant', block: 'start'});
        }
        if (focus) album.heading.focus({preventScroll: true});
    }
    root.querySelector('#travelAllCities').addEventListener('click', () => navigation.showAtlas({scroll: true, focus: true}));
    map.initialize();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeJournal, {once: true});
else initializeJournal();
