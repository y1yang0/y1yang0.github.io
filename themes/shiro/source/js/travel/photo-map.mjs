// Work in screen pixels. A zoomed map separates nearby places without enlarging the prints.
export function layoutStacks(places, {view, scale, width, height, size, controls}) {
    const groups = [];
    const dx = (width - view[2] * scale) / 2;
    const dy = (height - view[3] * scale) / 2;
    for (const place of places) {
        const x = (place.center[0] - view[0]) * scale + dx;
        const y = (place.center[1] - view[1]) * scale + dy;
        if (x < 0 || x > width || y < 0 || y > height) continue;
        // Keep province boundaries meaningful, including on the prefecture map of Japan.
        const nearby = groups.find(group => group.places[0].province === place.province
            && Math.hypot(group.x - x, group.y - y) < size * 1.35);
        if (!nearby) groups.push({x, y, places: [place]});
        else {
            nearby.places.push(place);
            nearby.x += (x - nearby.x) / nearby.places.length;
            nearby.y += (y - nearby.y) / nearby.places.length;
        }
    }
    function mergeNearby(overlap) {
        for (let i = 0; i < groups.length; i++) {
            const a = groups[i];
            for (let j = groups.length - 1; j > i; j--) {
                const b = groups[j];
                if (!overlap(Math.abs(a.x - b.x), Math.abs(a.y - b.y))) continue;
                a.places.push(...b.places);
                groups.splice(j, 1);
            }
        }
    }
    // A compact display may not fit separate stacks on both sides of a provincial border.
    if (width < 500 && groups.length > 6) mergeNearby((x, y) => Math.hypot(x, y) < size * .68);
    const spacing = places.length <= 4 ? size * 1.4 : 30;
    const gapX = size + spacing;
    const gapY = gapX + 6;
    const minX = controls && controls.right + gapX / 2;
    const maxY = controls && controls.top - size / 2 - 28;
    for (const group of groups) {
        group.anchorX = group.x;
        group.anchorY = group.y;
        group.y -= 5;
    }
    // Separate stacks along their geographic bearings, retaining true anchors for the leader lines.
    for (let pass = 0; pass < 32; pass++) {
        let moved = false;
        const pull = pass < 20 ? .08 : 0;
        for (const a of groups) {
            a.moveX = (a.anchorX - a.x) * pull;
            a.moveY = (a.anchorY - 5 - a.y) * pull;
        }
        for (const [i, a] of groups.entries()) {
            for (let j = i + 1; j < groups.length; j++) {
                const b = groups[j];
                const x = a.x - b.x || .01;
                const y = a.y - b.y || .01;
                const distance = Math.max(Math.abs(x) / gapX, Math.abs(y) / gapY);
                if (distance >= .995) continue;
                const push = (1 / distance - 1) * .24;
                a.moveX += x * push;
                b.moveX -= x * push;
                a.moveY += y * push;
                b.moveY -= y * push;
                moved = true;
            }
        }
        for (const a of groups) {
            a.x = Math.max(gapX / 2, Math.min(a.x + a.moveX, width - gapX / 2));
            a.y = Math.max(size / 2 + 14, Math.min(a.y + a.moveY, height - size / 2 - 24));
            // Clear the lower-left controls by the shorter route, including the place name.
            if (controls && a.x < minX && a.y > maxY) {
                if (minX - a.x < a.y - maxY && minX <= width - gapX / 2) a.x = minX;
                else a.y = maxY;
                moved = true;
            }
        }
        if (!moved) break;
    }
    // A stack pinned to the edge has less room to move. Keep its neighbours reachable.
    mergeNearby((x, y) => x < size + 20 && y < size + 27);
    return groups;
}

const regionName = name => name.replace(/(?:维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区|省|市|都|府|县)$/u, '');
function stackName(places, all) {
    const first = places[0];
    if (places.length === 1) return first.label;
    if (places.every(place => place.province === first.province)
        && all.every(place => place.province !== first.province || places.includes(place))) return regionName(first.province);
    return first.label + '等';
}

export function createPhotoMap({root, albums, onSelect}) {
    const layer = root.querySelector('#travelMapStacks');
    const tools = root.querySelector('.travel-map-tools');
    const panel = root.querySelector('.travel-map-index');
    const cities = root.querySelector('#travelAlbumCities');
    const stops = root.querySelector('#travelMapStops');
    const title = root.querySelector('#travelListTitle');
    const count = root.querySelector('#travelListCount');
    const reset = root.querySelector('#travelListReset');
    const live = root.querySelector('#travelStatus');
    const prefectures = root.dataset.mapLevel === 'province';
    const covers = new Map([...root.querySelectorAll('.travel-cover')].map(link => [link.dataset.album, link.dataset.thumbnail]));
    const nodes = new Map();
    let places = [];
    let selection = [];

    function make(tag, className, text) {
        const el = root.ownerDocument.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }
    function print(src, className) {
        const frame = make('span', className);
        if (src) {
            const img = make('img', '');
            img.alt = '';
            img.decoding = 'async';
            img.loading = 'lazy';
            img.addEventListener('error', () => img.remove(), {once: true});
            img.src = src;
            frame.append(img);
        }
        return frame;
    }
    function row(button, src, name, description, total) {
        const text = make('span', 'travel-row-text');
        text.append(make('strong', '', name));
        if (description) text.append(make('span', '', description));
        button.replaceChildren(print(src, 'travel-row-thumb'), text,
            make('span', 'travel-album-count', total ? `${total} 张` : '手记'));
    }
    function prepare(mappedPlaces, shortName) {
        const byId = new Map(mappedPlaces.map(place => [place.id, place]));
        places = [];
        for (const button of cities.children) {
            const id = button.dataset.cityId;
            const city = byId.get(id);
            if (!city || !albums[id]) continue;
            const entries = albums[id].entries.filter(entry => entry && typeof entry === 'object');
            const photos = entries.flatMap(entry => entry.photos || []).filter(photo => photo?.src);
            const cover = covers.get(id);
            const name = button.firstElementChild.textContent;
            const label = prefectures ? regionName(name) : shortName(city);
            const description = entries.map(entry => entry.title).filter(Boolean).slice(0, 3).join(' · ');
            row(button, cover, name, description, photos.length);
            places.push({...city, name, label, button, cover, entries, photos});
        }
        cities.hidden = true;
    }
    function highlight(id) {
        for (const {button, group} of nodes.values()) {
            button.classList.toggle('is-linked', group.places.some(place => place.id === id));
        }
    }
    function markSelection() {
        for (const {button, group} of nodes.values()) {
            if (button.hidden) continue;
            button.setAttribute('aria-pressed', String(group.places.some(place => selection.includes(place))));
            if (group.places.includes(selection[0])) {
                panel.classList.toggle('is-right', parseFloat(button.style.left) < layer.clientWidth * .4);
            }
        }
    }
    function show(list, keyboard = false) {
        selection = list;
        highlight();
        const single = list.length === 1;
        const place = list[0];
        const total = list.reduce((sum, item) => sum + item.photos.length, 0);
        title.textContent = stackNameForList(list);
        count.textContent = total ? `${total} 张` : '手记';
        panel.hidden = false;
        stops.hidden = !single;
        cities.hidden = single;
        for (const item of places) item.button.hidden = !list.includes(item);
        stops.replaceChildren();
        if (single) {
            place.entries.forEach((entry, index) => {
                const button = make('button', '');
                button.type = 'button';
                button.dataset.cityId = place.id;
                button.dataset.stop = index;
                const photos = entry.photos || [];
                const photo = photos[0];
                row(button, photo?.thumbnail || photo?.preview || photo?.src, entry.title || `记录 ${index + 1}`,
                    photo?.caption === entry.title ? '' : photo?.caption, photos.length);
                button.addEventListener('click', () => onSelect(place.id, {scroll: true, focus: true, stop: index}));
                stops.append(button);
            });
        }
        cities.scrollTop = 0;
        stops.scrollTop = 0;
        markSelection();
        live.textContent = `${title.textContent}，${single ? place.entries.length + ' 个景点' : list.length + ' 个地点'}`;
        if (keyboard) title.focus({preventScroll: true});
        if (title.getBoundingClientRect().top > window.innerHeight - 250) {
            const toolbar = root.querySelector('.travel-toolbar');
            if (toolbar?.getBoundingClientRect().top > 0) toolbar.scrollIntoView({block: 'start', behavior: 'instant'});
        }
    }
    function stackNameForList(list) {
        if (list.length === 1) return list[0].name;
        const name = stackName(list, places);
        return `${name}${name.endsWith('等') ? '' : ' ·'} ${list.length} ${prefectures ? '个地区' : '城'}`;
    }
    function clear(restoreFocus = true) {
        if (!selection.length) return;
        const first = selection[0];
        selection = [];
        panel.hidden = true;
        cities.hidden = stops.hidden = true;
        highlight();
        markSelection();
        live.textContent = '已关闭地点列表。';
        const stack = [...nodes.values()].find(node => node.group.places.includes(first));
        if (restoreFocus) (stack?.button || root.querySelector('#travelMap')).focus({preventScroll: true});
    }
    reset.addEventListener('click', () => clear());
    root.querySelector('#travelAtlas').addEventListener('keydown', event => {
        if (event.key === 'Escape') clear();
    });
    cities.addEventListener('pointerover', event => highlight(event.target.closest('button')?.dataset.cityId));
    cities.addEventListener('pointerleave', () => highlight());
    cities.addEventListener('focusin', event => highlight(event.target.dataset.cityId));
    cities.addEventListener('focusout', () => highlight());

    function createStack(group) {
        const items = group.places;
        const total = items.reduce((sum, place) => sum + place.photos.length, 0);
        const button = make('button', 'travel-stack');
        button.type = 'button';
        const listType = items.length === 1 ? '景点' : prefectures ? '地区' : '城市';
        button.setAttribute('aria-label', `${items.map(place => place.name).join('、')}，${total} 张照片，查看${listType}列表`);
        button.setAttribute('aria-controls', items.length === 1 ? stops.id : cities.id);
        const prints = make('span', 'travel-stack-prints');
        const sources = new Set(items.map(place => place.cover).filter(Boolean));
        for (const photo of items[0].photos) {
            if (sources.size >= 3) break;
            if (photo.thumbnail) sources.add(photo.thumbnail);
        }
        for (const src of [...sources].slice(0, 3).reverse()) prints.append(print(src, 'travel-stack-print'));
        if (!sources.size) prints.append(print('', 'travel-stack-print'));
        const thread = make('span', 'travel-stack-thread');
        const label = make('span', 'travel-stack-label', stackName(items, places));
        button.append(thread, prints, make('span', 'travel-stack-count', total || '记'), label);
        button.addEventListener('click', event => {
            if (items.length === selection.length && items.every(place => selection.includes(place))) clear();
            else show(items, !event.detail);
        });
        layer.append(button);
        return {button, thread, group};
    }
    function render(view, scale, touching = false) {
        const width = layer.clientWidth;
        const height = layer.clientHeight;
        const size = parseFloat(getComputedStyle(layer).getPropertyValue('--travel-stack-size'));
        const frame = layer.getBoundingClientRect();
        const buttons = tools?.getBoundingClientRect();
        const controls = buttons && buttons.top < frame.bottom
            ? {right: buttons.right - frame.left, top: buttons.top - frame.top} : null;
        const groups = layoutStacks(places.filter(place => place.center), {width, height, view, scale, size, controls});
        const active = new Set();
        const occupied = controls ? [[0, controls.top, controls.right, height]] : [];
        for (const group of groups) {
            const key = group.places.map(place => place.id).join(',');
            active.add(key);
            if (!nodes.has(key)) nodes.set(key, createStack(group));
            const {button, thread} = nodes.get(key);
            button.hidden = false;
            button.style.left = `${group.x}px`;
            button.style.top = `${group.y}px`;
            const dx = group.anchorX - group.x;
            const dy = group.anchorY - group.y;
            thread.hidden = Math.abs(dx) < size / 2 + 3 && dy > -size / 2 - 5 && dy < size / 2 + 25;
            thread.style.width = `${Math.hypot(dx, dy)}px`;
            thread.style.rotate = `${Math.atan2(dy, dx)}rad`;
            occupied.push([group.x - size / 2 - 12, group.y - size / 2 - 12, group.x + size / 2 + 12, group.y + size / 2 + 22]);
        }
        for (const [key, node] of nodes) {
            if (active.has(key)) continue;
            // 触摸事件始终发给按下时的节点。照片叠拆分时先隐藏，松手后再移除。
            if (touching) {
                node.button.hidden = true;
                continue;
            }
            node.button.remove();
            nodes.delete(key);
        }
        markSelection();
        return occupied;
    }
    return {
        prepare, render,
        select(id, keyboard) {
            const place = places.find(item => item.id === id);
            if (place) show([place], keyboard);
            else clear(false);
        },
        get center() { return selection[0]?.center; },
        highlight
    };
}
