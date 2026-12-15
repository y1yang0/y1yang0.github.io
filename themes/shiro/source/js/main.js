document.addEventListener('DOMContentLoaded', () => {
    initializeTheme();
    initializePostFilters();
    initializeArchives();
    initializeRiver();
    initializeArticleTools();
    // A short page that already fits does not need a return link.
    const backLink = document.querySelector('.to-start');
    if (backLink && typeof ResizeObserver !== 'undefined') {
        const syncBack = () => { backLink.hidden = document.documentElement.scrollHeight <= window.innerHeight + 2; };
        new ResizeObserver(syncBack).observe(document.body);
        window.addEventListener('resize', syncBack, {passive:true});
        syncBack();
    }
    // Journal uses the fragment to identify the open album.
    backLink?.addEventListener('click', event => {
        event.preventDefault();
        document.querySelector('.site-nav a')?.focus({ preventScroll: true });
        window.scrollTo({ top: 0 });
    });
});

function initializeTheme() {
    const root = document.documentElement;
    const themeToggle = document.getElementById('themeToggle');
    const shortcut = document.getElementById('themeShortcut');
    const themeOrder = ['dark', 'white', 'warm'];
    const themeNames = { white: '白', warm: '暖', dark: '黑' };
    const validTheme = value => Object.hasOwn(themeNames, value);
    const currentTheme = () => validTheme(root.dataset.theme) ? root.dataset.theme : 'warm';
    const nextTheme = () => themeOrder[(themeOrder.indexOf(currentTheme()) + 1) % themeOrder.length];
    function applyTheme(value) {
        const theme = validTheme(value) ? value : 'warm';
        root.dataset.theme = theme;
        root.classList.toggle('dark', theme === 'dark');
        if (themeToggle) {
            const label = `当前主题：${themeNames[theme]}；点击切换为${themeNames[nextTheme()]}`;
            themeToggle.setAttribute('aria-label', label);
            themeToggle.setAttribute('title', label);
        }
        if (shortcut) {
            const label = `Switch to ${nextTheme()} theme`;
            shortcut.setAttribute('aria-label', label);
            shortcut.setAttribute('title', label);
        }
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--paper').trim());
    }
    applyTheme(root.dataset.theme);
    function cycleTheme() {
        const theme = nextTheme();
        applyTheme(theme);
        try {
            localStorage.setItem('shiro-theme', theme);
            localStorage.removeItem('shiro-dark-mode');
        } catch (_) {}
    }
    themeToggle?.addEventListener('click', cycleTheme);
    shortcut?.addEventListener('click', cycleTheme);
    window.addEventListener('storage', event => {
        if (event.key === 'shiro-theme' || event.key === null) applyTheme(event.newValue);
    });
}

function initializePostFilters() {
    const group = document.querySelector('.post-topics');
    if (!group) return;
    const buttons = [...group.querySelectorAll('button')];
    const entries = [...document.querySelectorAll('.post-entry')].map(entry => ({
        entry, topics: [...entry.querySelectorAll('.entry-topic')].map(link => link.textContent)
    }));
    const summary = document.getElementById('filterSummary');
    const compact = document.getElementById('compactPosts');
    const section = group.closest('.writing-section');
    if (compact && section) {
        function setDensity(enabled) {
            section.classList.toggle('is-compact', enabled);
            compact.setAttribute('aria-pressed', String(enabled));
            compact.title = enabled ? 'Show excerpts' : 'Show compact list';
        }
        let condensed = false;
        try { condensed = localStorage.getItem('shiro-compact') === 'true'; } catch (_) {}
        setDensity(condensed);
        compact.addEventListener('click', () => {
            const enabled = !section.classList.contains('is-compact');
            setDensity(enabled);
            try { localStorage.setItem('shiro-compact', String(enabled)); } catch (_) {}
        });
        compact.hidden = false;
    }
    if (buttons.length < 2) return;
    function filter(topic) {
        const selected = buttons.find(button => button.dataset.filter === topic) || buttons[0];
        const active = selected.dataset.filter;
        let count = 0;
        for (const {entry, topics} of entries) {
            entry.hidden = !!active && !topics.includes(active);
            if (!entry.hidden) count++;
        }
        for (const button of buttons) button.setAttribute('aria-pressed', String(selected === button));
        summary.textContent = `${count} ${count === 1 ? 'post' : 'posts'}${active ? ' in ' + active : ''}`;
    }
    for (const button of buttons) {
        const topic = button.dataset.filter;
        const count = entries.filter(({topics}) => !topic || topics.includes(topic)).length;
        button.dataset.count = String(count);
        button.setAttribute('aria-label', `${button.textContent}, ${count} ${count === 1 ? 'post' : 'posts'}`);
        button.addEventListener('click', () => {
            filter(topic);
            history.replaceState({...history.state, homeTopic: topic}, '');
        });
    }
    filter(history.state?.homeTopic);
    group.hidden = false;
}

function initializeArchives() {
    // Keep archive rows equal without reserving two title lines on every screen.
    document.querySelectorAll('.archive-list').forEach(list => {
        const entries = [...list.querySelectorAll('.archive-entry')];
        if (!entries.length) return;
        const titles = entries.map(entry => entry.querySelector('h3'));
        let previousHeight = 0;
        function sizeArchiveRows() {
            const style = getComputedStyle(entries[0]);
            const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth);
            const titleHeight = Math.max(...titles.map(title => title.getBoundingClientRect().height));
            const stacked = window.matchMedia('(max-width:720px)').matches;
            const contentHeight = stacked ? titleHeight + 18 + parseFloat(style.rowGap) : Math.max(40, titleHeight);
            const height = Math.ceil(Math.max(stacked ? 0 : 72, contentHeight + padding));
            if (height === previousHeight) return;
            list.style.setProperty('--archive-row-height', `${height}px`);
            previousHeight = height;
        }
        const observer = new ResizeObserver(sizeArchiveRows);
        titles.forEach(title => observer.observe(title));
        sizeArchiveRows();
    });
}

// Keep the archive usable as static pages and preserve the chosen topic on Back/Forward.
function initializeRiver() {
    const river = document.querySelector('[data-river]');
    if (!river) return;
    const links = [...river.querySelectorAll('.river-filter a[data-topic]')];
    const marks = [...river.querySelectorAll('.river-entry')];
    const title = river.querySelector('[data-river-title]');
    const count = river.querySelector('[data-river-count]');
    const suffix = document.title.match(/ · [^·]+$/)?.[0] || '';
    const jump = river.querySelector('.year-jump');
    const picker = jump?.querySelector('select');
    const years = [...river.querySelectorAll('.river-year')];
    function updateYears() {
        const visible = years.filter(year => {
            year.hidden = !year.querySelector('.river-entry:not(.is-muted)');
            return !year.hidden;
        });
        if (!picker) return;
        jump.hidden = visible.length < 2;
        picker.replaceChildren(picker.options[0]);
        for (const year of visible) {
            const option = document.createElement('option');
            option.textContent = year.id.slice(1);
            option.value = year.id;
            picker.append(option);
        }
    }
    picker?.addEventListener('change', () => {
        const target = document.getElementById(picker.value);
        if (!target) return;
        picker.selectedIndex = 0;
        target.focus({preventScroll: true});
        target.scrollIntoView({block: 'start'});
    });
    updateYears();
    function select(link) {
        const topic = link.dataset.topic;
        let matched = 0;
        marks.forEach(mark => {
            const match = !topic || mark.dataset.topics.includes(`|${topic}|`);
            mark.classList.toggle('is-muted', !match);
            if (match) matched++;
        });
        links.forEach(other => {
            other.classList.toggle('selected', other === link);
            if (other === link) other.setAttribute('aria-current', 'page');
            else other.removeAttribute('aria-current');
        });
        river.toggleAttribute('data-filtered', !!topic);
        updateYears();
        title.textContent = link.dataset.title;
        document.title = link.dataset.title + (topic ? ' · Archives' : '') + suffix;
        count.textContent = topic ? `${matched} of ${river.dataset.total} posts` : river.dataset.summary;
    }
    const selected = links.find(link => link.getAttribute('aria-current') === 'page');
    if (selected && selected.dataset.topic) select(selected);
    links.forEach(link => link.addEventListener('click', event => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        select(link);
        if (location.href !== link.href) history.pushState(null, '', link.href);
    }));
    window.addEventListener('popstate', () => {
        const path = location.pathname.replace(/\/(?:index\.html)?$/, '');
        const link = links.find(item => item.pathname.replace(/\/$/, '') === path)
            || links.find(item => item.dataset.topic === '');
        if (link) select(link);
    });
}

const codeLanguages = {
    asm: 'Assembly', bash: 'Bash', c: 'C', cpp: 'C++', css: 'CSS', diff: 'Diff', go: 'Go', golang: 'Go',
    html: 'HTML', java: 'Java', javascript: 'JavaScript', js: 'JavaScript', json: 'JSON', python: 'Python',
    py: 'Python', rust: 'Rust', sh: 'Shell', shell: 'Shell', sql: 'SQL', ts: 'TypeScript', typescript: 'TypeScript',
    xml: 'XML', yaml: 'YAML', yml: 'YAML'
};

function initializeArticleTools() {
    if (!document.querySelector('.prose-shiro')) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const getCode = pre => {
        if (!pre) return '';
        const lines = pre.querySelectorAll('.line');
        if (lines.length) return Array.from(lines, line => line.textContent).join('\n');
        const clone = pre.cloneNode(true);
        clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
        return clone.textContent;
    };
    const copyTimers = new WeakMap();
    const copyStatus = document.createElement('span');
    copyStatus.className = 'visually-hidden';
    copyStatus.setAttribute('role', 'status');
    document.body.append(copyStatus);
    async function copyText(text, button) {
        clearTimeout(copyTimers.get(button));
        button.classList.remove('copied','copy-error');
        const restore = () => {
            button.textContent = '';
            button.classList.remove('copy-error');
            button.classList.remove('copied');
            copyStatus.textContent = '';
        };
        try {
            await navigator.clipboard.writeText(text);
            button.textContent = '✓';
            button.classList.add('copied');
            copyStatus.textContent = 'Copied to clipboard';
            copyTimers.set(button, setTimeout(restore, 1800));
            return true;
        } catch (_) {
            button.textContent = '!';
            button.classList.add('copy-error');
            copyStatus.textContent = 'Copy failed. Select and copy the text manually.';
            copyTimers.set(button, setTimeout(restore, 2000));
            return false;
        }
    }
    const scrollRegions = new Map();
    const updateScrollRegion = scroll => {
        const {frame, label} = scrollRegions.get(scroll);
        const overflow = scroll.scrollWidth > scroll.clientWidth + 1;
        if (scroll.classList.contains('table-scroll')) {
            const table = scroll.firstElementChild;
            const key = table.rows[0]?.cells[0];
            table.classList.toggle('freeze-key', Boolean(overflow && key && key.colSpan === 1 && key.offsetWidth < scroll.clientWidth * .42));
        }
        const wrap = frame.querySelector('.code-wrap');
        if (wrap) wrap.hidden = !overflow && !frame.classList.contains('is-wrapped');
        if (overflow) {
            scroll.tabIndex = 0;
            scroll.setAttribute('role', 'region');
            scroll.setAttribute('aria-label', `${label}, scroll horizontally for more`);
        } else {
            scroll.removeAttribute('tabindex');
            scroll.removeAttribute('role');
            scroll.removeAttribute('aria-label');
        }
        frame.classList.toggle('can-scroll-left', overflow && scroll.scrollLeft > 1);
        frame.classList.toggle('can-scroll-right', overflow && scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 1);
    };
    const scrollObserver = new ResizeObserver(entries => {
        entries.forEach(({target}) => updateScrollRegion(scrollRegions.has(target) ? target : target.parentElement));
    });
    const watchScroll = (scroll, frame, label) => {
        scrollRegions.set(scroll, {frame, label});
        scroll.addEventListener('scroll', () => updateScrollRegion(scroll), {passive:true});
        scrollObserver.observe(scroll);
        scrollObserver.observe(scroll.firstElementChild);
        updateScrollRegion(scroll);
    };
    document.querySelectorAll('.prose-shiro .highlight').forEach(block => {
        const language = [...block.classList].find(name => name !== 'highlight')?.toLowerCase();
        const tools = document.createElement('div');
        tools.className = 'code-tools';
        const label = document.createElement('span');
        label.className = 'code-lang';
        label.textContent = !language || ['plaintext', 'plain', 'text', 'txt', 'none'].includes(language)
            ? 'Plain text' : codeLanguages[language] || language;
        tools.append(label);
        block.prepend(tools);
        const table = block.querySelector('table');
        if (table) {
            const scroll = document.createElement('div');
            scroll.className = 'highlight-scroll';
            table.before(scroll);
            scroll.append(table);
            table.setAttribute('role', 'presentation');
            block.querySelector('.gutter')?.setAttribute('aria-hidden', 'true');
            const wrap = document.createElement('button');
            wrap.type = 'button';
            wrap.className = 'code-wrap';
            wrap.setAttribute('aria-label', 'Wrap long lines');
            wrap.setAttribute('aria-pressed', 'false');
            wrap.title = 'Wrap long lines';
            wrap.textContent = 'Wrap';
            wrap.addEventListener('click', () => {
                const enabled = block.classList.toggle('is-wrapped');
                wrap.setAttribute('aria-pressed', String(enabled));
                wrap.title = enabled ? 'Restore original lines' : 'Wrap long lines';
                scroll.scrollLeft = 0;
                updateScrollRegion(scroll);
            });
            tools.append(wrap);
            watchScroll(scroll, block, 'Code example');
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'copy-btn';
        button.setAttribute('aria-label', 'Copy code');
        button.title = 'Copy code';
        button.addEventListener('click', () => copyText(getCode(block.querySelector('.code pre') || block.querySelector('pre')), button));
        tools.append(button);
    });

    // Margin notes sit beside the text on wide pages and unfold under their mark elsewhere.
    document.querySelectorAll('.sidenote-mark button').forEach(button => {
        const note = document.getElementById(button.getAttribute('aria-controls'));
        if (!note) return;
        const link = on => [button, note].forEach(node => node.classList.toggle('is-linked', on));
        button.addEventListener('mouseenter', () => link(true));
        button.addEventListener('mouseleave', () => link(false));
        button.addEventListener('focus', () => link(true));
        button.addEventListener('blur', () => link(false));
        button.addEventListener('click', () => {
            if (['left', 'right'].includes(getComputedStyle(note).float)) {
                note.classList.remove('is-flash');
                void note.offsetWidth;
                note.classList.add('is-flash');
                return;
            }
            const open = button.getAttribute('aria-expanded') !== 'true';
            button.setAttribute('aria-expanded', String(open));
            note.classList.toggle('is-open', open);
        });
    });
    document.querySelectorAll('.prose-shiro table').forEach(table => {
        if (table.closest('.highlight')) return;
        const scroll = document.createElement('div');
        scroll.className = 'table-scroll';
        const frame = document.createElement('div');
        frame.className = 'table-frame';
        table.before(frame);
        frame.append(scroll);
        scroll.append(table);
        const columns = [...(table.rows[0]?.cells || [])].reduce((n, cell) => n + cell.colSpan, 0);
        if (columns > 3) table.style.setProperty('--table-min-width', `${columns * 104}px`);
        const rows = [...table.tBodies].flatMap(body => [...body.rows]);
        const simple = [...table.rows].every(row => row.cells.length === columns && [...row.cells].every(cell => cell.colSpan === 1 && cell.rowSpan === 1));
        if (simple) {
            for (let column = 0; column < columns; column++) {
                const cells = rows.map(row => row.cells[column]);
                if (cells.length && cells.every(cell => /^[+−-]?(?:\d[\d,]*\.?\d*|\.\d+)%?$/.test(cell.textContent.trim()))) {
                    [...table.rows].forEach(row => row.cells[column].classList.add('numeric'));
                }
            }
        }
        table.querySelectorAll('thead th').forEach(th => { if (!th.hasAttribute('scope')) th.setAttribute('scope', 'col'); });
        const caption = frame.nextElementSibling;
        if (caption?.matches('p[align="center"]') && /^Table\s*\d/i.test(caption.textContent.trim())) caption.classList.add('media-caption');
        watchScroll(scroll, frame, 'Data table');
    });

    const tocButton = document.getElementById('tocFab');
    const tocDialog = document.getElementById('tocPanel');
    function revealTocLocation(container) {
        const link = container?.querySelector('a.toc-active');
        if (!link || !container.getClientRects().length) return;
        const bounds = container.getBoundingClientRect();
        const heading = container.querySelector('.index-heading,.toc-dialog-heading');
        const top = (heading?.getBoundingClientRect().bottom || bounds.top) + 10;
        const bottom = bounds.bottom - 12;
        const item = link.getBoundingClientRect();
        if (item.top < top) container.scrollTop += item.top - top;
        else if (item.bottom > bottom) container.scrollTop += item.bottom - bottom;
    }
    const closeToc = () => tocDialog?.close();
    tocButton?.addEventListener('click', () => {
        tocDialog.showModal();
        tocButton.setAttribute('aria-expanded', 'true');
        requestAnimationFrame(() => revealTocLocation(tocDialog));
    });
    document.getElementById('tocClose')?.addEventListener('click', closeToc);
    tocDialog?.addEventListener('close', () => tocButton?.setAttribute('aria-expanded', 'false'));
    tocDialog?.addEventListener('click', event => {
        if (event.target === tocDialog) {
            const rect = tocDialog.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeToc();
        }
    });
    document.querySelectorAll('.toc a').forEach(link => link.addEventListener('click', () => { if (tocDialog?.open) closeToc(); }));
    document.querySelectorAll('#toTopBtn,.index-top').forEach(button => {
        button.addEventListener('click', () => {
            document.getElementById('main')?.focus({preventScroll: true});
            window.scrollTo({top: 0, behavior: reducedMotion ? 'instant' : 'smooth'});
        });
    });

    const progress = document.getElementById('readingProgress');
    const article = document.querySelector('.post-page .prose-shiro');
    const headings = article ? [...article.querySelectorAll('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]')] : [];
    const headingIndex = new Map(headings.map((heading, index) => [heading.id, index]));
    const tocLinks = [...document.querySelectorAll('.toc a')];
    const tocTargets = new Map(tocLinks.map(link => {
        try { return [link, decodeURIComponent(link.hash.slice(1))]; } catch (_) { return [link, link.hash.slice(1)]; }
    }));
    const tocIndex = document.querySelector('.article-index');
    const readingTools = document.querySelector('.reading-tools');
    const sectionLabel = document.getElementById('readingSection');
    const percentLabels = [...document.querySelectorAll('.read-percent')];
    const indexTopButton = tocIndex?.querySelector('.index-top');
    if (readingTools) readingTools.hidden = false;
    let previousHeading = '';
    let previousPercent = -1;
    function updateReading() {
        const readingTop = (readingTools?.offsetHeight || 0) + 24;
        const articleBounds = article?.getBoundingClientRect();
        if (progress && article) {
            const start = articleBounds.top + window.scrollY - readingTop;
            const end = articleBounds.bottom + window.scrollY - window.innerHeight;
            const fraction = Math.max(0, Math.min(1, (window.scrollY - start) / Math.max(1, end - start)));
            progress.style.transform = `scaleX(${fraction})`;
            const percent = Math.round(fraction * 100);
            if (previousPercent !== percent) {
                percentLabels.forEach(label => { label.textContent = `${percent}%`; });
                previousPercent = percent;
            }
            const atStart = window.scrollY < 100;
            if (indexTopButton) indexTopButton.hidden = atStart;
        }
        let active = '';
        headings.forEach(heading => { if (heading.getBoundingClientRect().top <= readingTop + 12) active = heading.id; });
        if (headings.length && articleBounds.bottom <= window.innerHeight + 1) {
            active = headings[headings.length - 1].id;
        }
        if (active === previousHeading) return;
        previousHeading = active;
        if (sectionLabel) sectionLabel.textContent = headings[headingIndex.get(active)]?.textContent.trim() || 'Contents';
        // 标记已读章节，当前章节及其尚未读完的父级章节保持未完成状态。
        const activeIndex = headingIndex.get(active) ?? -1;
        const openSections = new Set();
        let level = activeIndex < 0 ? 0 : Number(headings[activeIndex].tagName[1]);
        for (let index = activeIndex - 1; index >= 0; index--) {
            const headingLevel = Number(headings[index].tagName[1]);
            if (headingLevel < level) {
                openSections.add(index);
                level = headingLevel;
            }
        }
        tocLinks.forEach(link => {
            const target = tocTargets.get(link);
            const index = headingIndex.get(target) ?? -1;
            const selected = !!active && target === active;
            link.classList.toggle('toc-read', index > -1 && index < activeIndex && !openSections.has(index));
            link.classList.toggle('toc-active', selected);
            if (selected) link.setAttribute('aria-current', 'location');
            else link.removeAttribute('aria-current');
        });
        // Follow reading progress without interrupting someone exploring the index.
        if (tocIndex && !tocIndex.matches(':hover') && !tocIndex.contains(document.activeElement)) revealTocLocation(tocIndex);
    }
    if (article) {
        let scheduled = false;
        window.addEventListener('scroll', () => {
            if (scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => { updateReading(); scheduled = false; });
        }, {passive: true});
        window.addEventListener('resize', () => {
            updateReading();
            revealTocLocation(tocIndex);
        }, {passive: true});
        window.addEventListener('load', () => {
            updateReading();
        });
        new ResizeObserver(updateReading).observe(article);
        updateReading();
    }

    // Copy the article without line numbers or UI labels.
    function extractArticle() {
        if (!article) return '';
        const clone = article.cloneNode(true);
        const notes = [];
        clone.querySelectorAll('.sidenote').forEach(note => {
            const number = note.querySelector('.sidenote-number');
            notes.push(`[^${number?.textContent || notes.length + 1}]: ${(number ? note.textContent.slice(number.textContent.length) : note.textContent).trim()}`);
            note.remove();
        });
        clone.querySelectorAll('.sidenote-mark,.sidenote-ref').forEach(mark => mark.replaceWith(`[^${mark.textContent.trim()}]`));
        clone.querySelectorAll('.code-lang').forEach(label => label.remove());
        clone.querySelectorAll('.highlight').forEach(block => {
            const pre = block.querySelector('.code pre') || block.querySelector('pre');
            block.replaceWith(document.createTextNode(`\n\n\`\`\`\n${getCode(pre)}\n\`\`\`\n\n`));
        });
        clone.querySelectorAll('pre').forEach(pre => pre.replaceWith(document.createTextNode(`\n\n\`\`\`\n${getCode(pre)}\n\`\`\`\n\n`)));
        clone.querySelectorAll('button,.gutter').forEach(node => node.remove());
        clone.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(h => h.replaceWith(document.createTextNode(`\n\n${'#'.repeat(Number(h.tagName[1]))} ${h.textContent}\n\n`)));
        clone.querySelectorAll('table').forEach(table => {
            const rows = [...table.rows].map(row => '| ' + [...row.cells].map(cell => cell.textContent.trim().replace(/\|/g, '\\|')).join(' | ') + ' |');
            if (rows.length) rows.splice(1, 0, '| ' + [...table.rows[0].cells].map(() => '---').join(' | ') + ' |');
            table.replaceWith(document.createTextNode('\n\n' + rows.join('\n') + '\n\n'));
        });
        clone.querySelectorAll('li').forEach(li => li.prepend(document.createTextNode('\n- ')));
        clone.querySelectorAll('p').forEach(p => {p.prepend('\n');p.append('\n');});
        if (notes.length) clone.append(`\n\n${notes.join('\n')}\n`);
        return clone.textContent.replace(/\n{3,}/g, '\n\n').trim();
    }
    const copyArticle = document.getElementById('copyArticleBtn');
    if (copyArticle) copyArticle.hidden = false;
    copyArticle?.addEventListener('click', () => copyText(extractArticle(), copyArticle));
}
