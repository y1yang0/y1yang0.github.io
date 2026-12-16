// Keep the photo index and the map as two views of the same set of albums.
export function createDirectory({root, albums, onSelect, onMap, onModeChange = () => {}}) {
    const search = root.querySelector('#travelSearch');
    const modes = root.querySelectorAll('.travel-modes button');
    const covers = root.querySelector('.travel-covers');
    const noMatch = root.querySelector('#travelNoMatch');
    const back = root.querySelector('#travelAllCities span');
    const status = root.querySelector('#travelStatus');
    const normalize = text => String(text || '').normalize('NFKC').trim().toLowerCase();
    const cards = [...covers.children].map(link => {
        const album = albums[link.dataset.album];
        const image = link.querySelector('.travel-cover-frame img');
        const province = link.querySelector('.travel-cover-label span:not(.travel-count)')?.textContent;
        const name = normalize([album?.name, province].join(' '));
        const entries = (album?.entries || []).map(entry => ({
            title: entry.title,
            photos: (entry.photos || []).filter(Boolean),
            keywords: normalize([entry.title, ...(entry.photos || []).map(photo => photo?.caption)].join(' '))
        }));
        return {link, name, entries, image, cover: image?.getAttribute('src'), match: link.querySelector('.travel-match')};
    });

    function filter() {
        const query = normalize(search.value);
        let count = 0;
        covers.classList.toggle('is-filtered', !!query);
        for (const {link, name, entries, match, image, cover} of cards) {
            const cityMatch = name.includes(query);
            const position = cityMatch ? -1 : entries.findIndex(entry => entry.keywords.includes(query));
            link.hidden = !cityMatch && position < 0;
            if (!link.hidden) count++;
            link.dataset.stop = String(position);
            const entry = entries[position];
            const photo = entry?.photos.find(item => normalize(item.caption).includes(query)) || entry?.photos[0];
            const source = photo?.preview || cover;
            if (image && source !== image.getAttribute('src')) image.src = source;
            match.textContent = entry?.title || '';
            match.hidden = !match.textContent;
        }
        covers.classList.toggle('is-single', count === 1);
        noMatch.hidden = count > 0;
        status.textContent = query ? `找到 ${count} 本相册` : '';
    }

    function setMode(mode) {
        root.dataset.mode = mode;
        for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
        back.textContent = mode === 'map' ? '返回地图' : '全部相册';
        onModeChange(mode);
        if (mode === 'map') onMap();
    }

    for (const button of modes) button.addEventListener('click', () => setMode(button.dataset.mode));
    search.addEventListener('input', filter);
    search.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) covers.querySelector('a:not([hidden])')?.click();
    });
    noMatch.querySelector('button').addEventListener('click', () => {
        search.value = '';
        filter();
        search.focus();
    });
    covers.addEventListener('click', event => {
        const link = event.target.closest('[data-album]');
        if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        onSelect(link.dataset.album, {focus: true, scroll: true, stop: Number(link.dataset.stop)});
    });

    return {
        restore({mode, query} = {}) {
            if (query !== undefined && query !== search.value) {
                search.value = query;
                filter();
            }
            if (mode && (root.dataset.mode !== mode || ![...modes].some(button =>
                button.dataset.mode === mode && button.getAttribute('aria-pressed') === 'true'))) setMode(mode);
        },
        snapshot() { return {mode: root.dataset.mode, query: search.value}; },
        focus(id, stop) {
            const target = root.dataset.mode === 'map'
                ? [...root.querySelectorAll('.travel-album-cities:not([hidden]) button:not([hidden])')]
                    .find(button => button.dataset.cityId === id && (button.dataset.stop === undefined || Number(button.dataset.stop) === stop))
                    || root.querySelector('#travelMap')
                : cards.find(card => card.link.dataset.album === id)?.link;
            (target && !target.hidden ? target : search).focus({preventScroll: true});
        }
    };
}

export function createStops({root, onSelect}) {
    const host = root.ownerDocument.defaultView;
    const city = root.querySelector('#travelCitySelect');
    const rail = root.querySelector('.travel-rail');
    const list = root.querySelector('#travelStops');
    const select = root.querySelector('#travelStopSelect');
    const pages = root.querySelector('#travelEntries');
    let sections = [];
    let current = -1;
    function highlight(index) {
        if (current === index) return;
        list.children[current]?.removeAttribute('aria-current');
        current = index;
        const active = list.children[index];
        if (!active) return;
        active.setAttribute('aria-current', 'location');
        select.selectedIndex = index;
        if (list.offsetHeight && (active.offsetTop < rail.scrollTop ||
            active.offsetTop + active.offsetHeight > rail.scrollTop + rail.clientHeight)) {
            rail.scrollTop = active.offsetTop - rail.clientHeight / 2;
        }
    }
    function track() {
        if (!sections.length || root.dataset.view !== 'album') return;
        const atEnd = host.scrollY > 0 && host.innerHeight + host.scrollY >= root.ownerDocument.documentElement.scrollHeight - 2;
        const next = sections.findIndex(section => section.getBoundingClientRect().top > host.innerHeight * .25);
        highlight(atEnd || next === -1 ? sections.length - 1 : Math.max(0, next - 1));
    }
    function jump(index) {
        const section = sections[index];
        if (!section) return;
        section.scrollIntoView({behavior: 'instant', block: 'start'});
        highlight(index);
    }
    host.addEventListener('scroll', track, {passive: true});
    select.addEventListener('change', () => jump(select.selectedIndex));
    city.addEventListener('change', () => onSelect(city.value, {scroll: true, focus: true}));
    return {
        jump,
        update(id) {
            city.value = id;
            rail.scrollTop = 0;
            current = -1;
            sections = [...pages.children];
            list.replaceChildren();
            select.replaceChildren();
            list.hidden = select.hidden = sections.length < 2;
            sections.forEach((section, index) => {
                const title = section.querySelector('h3')?.textContent || `记录 ${index + 1}`;
                const button = root.ownerDocument.createElement('button');
                button.type = 'button';
                button.textContent = title;
                button.addEventListener('click', () => jump(index));
                list.append(button);
                select.add(new host.Option(title, String(index)));
            });
            highlight(0);
        }
    };
}
