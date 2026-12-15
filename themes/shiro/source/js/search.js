(() => {
    'use strict';
    const trigger = document.getElementById('openSearch');
    const dialog = document.getElementById('postSearch');
    if (!trigger || !dialog?.showModal) return;

    const input = dialog.querySelector('#searchQuery');
    const status = dialog.querySelector('.search-status');
    const retry = dialog.querySelector('.search-retry');
    const list = dialog.querySelector('.search-results');
    let posts, loading = false;

    function render() {
        if (!posts) return;
        const query = input.value.trim().toLowerCase().replace(/\s+/g, ' ');
        const hits = [];
        for (const post of posts) {
            const title = post.title.toLowerCase().includes(query);
            const topic = post.topics.toLowerCase().includes(query);
            const offset = query ? post.text.toLowerCase().indexOf(query) : -1;
            if (title || topic || offset >= 0) hits.push({ post, offset, rank: title ? 0 : topic ? 1 : 2 });
        }
        hits.sort((a, b) => a.rank - b.rank);
        const count = hits.length;
        status.textContent = !count ? 'No posts found' : !query ? 'Recent posts'
            : `${count} ${count === 1 ? 'result' : 'results'}`;
        list.replaceChildren();
        list.scrollTop = 0;
        for (const { post, offset } of hits) {
            const item = document.createElement('li');
            const link = document.createElement('a');
            link.className = 'search-result';
            link.href = post.url;
            const heading = document.createElement('strong');
            heading.className = 'search-title';
            heading.textContent = post.title;
            const meta = document.createElement('span');
            meta.className = 'search-meta';
            meta.textContent = [post.date, post.topics].filter(Boolean).join(' · ');
            link.append(heading, meta);
            if (offset >= 0) {
                const excerpt = document.createElement('span');
                excerpt.className = 'search-excerpt';
                const mark = document.createElement('mark');
                const end = offset + query.length;
                mark.textContent = post.text.slice(offset, end);
                excerpt.append(offset > 34 ? '…' : '', post.text.slice(Math.max(0, offset - 34), offset),
                    mark, post.text.slice(end, end + 65), post.text.length > end + 65 ? '…' : '');
                link.append(excerpt);
            }
            item.append(link);
            list.append(item);
        }
    }

    async function openSearch() {
        if (!dialog.open) dialog.showModal();
        input.focus();
        input.select();
        if (posts || loading) return;
        retry.hidden = true;
        loading = true;
        status.textContent = 'Loading posts…';
        try {
            const response = await fetch(dialog.dataset.index);
            if (!response.ok) throw new Error(response.statusText);
            const data = await response.json();
            posts = data.filter(post => new URL(post.url, location.href).origin === location.origin);
            render();
        } catch {
            posts = null;
            status.textContent = 'Couldn’t load posts.';
            retry.hidden = false;
        } finally {
            loading = false;
        }
    }

    input.addEventListener('input', render);
    trigger.addEventListener('click', openSearch);
    retry.addEventListener('click', openSearch);
    dialog.querySelector('.search-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const { left, right, top, bottom } = dialog.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
    });
    document.addEventListener('keydown', event => {
        if (event.isComposing || event.defaultPrevented) return;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
            if (!dialog.open && document.querySelector('dialog[open]')) return;
            event.preventDefault();
            openSearch();
        }
    });
    dialog.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            dialog.close();
        } else if (event.key === 'Enter' && event.target === input) {
            event.preventDefault();
            list.querySelector('a')?.click();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            const controls = [input, ...list.querySelectorAll('a')];
            const index = controls.indexOf(event.target);
            if (index < 0) return;
            event.preventDefault();
            controls[index + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
        }
    });
    trigger.hidden = false;
})();
