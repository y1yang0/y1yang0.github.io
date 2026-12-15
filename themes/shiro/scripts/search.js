'use strict';

const { createHash } = require('node:crypto');
const { Parser } = require('htmlparser2');
const { url_for } = require('hexo-util');

// Index rendered text, including code, without indexing line numbers or markup.
function articleText(html) {
    const parts = [];
    let skipped = 0;
    const parser = new Parser({
        onopentag(name, attrs) {
            if (skipped || ['script', 'style', 'svg'].includes(name) || attrs.class === 'gutter') skipped++;
        },
        ontext(text) {
            if (!skipped) parts.push(text);
        },
        onclosetag(name) {
            if (skipped) skipped--;
            else if (/^(br|p|h[1-6]|li|pre|div|th|td|blockquote)$/.test(name)) parts.push(' ');
        }
    });
    parser.end(html);
    return parts.join('').replace(/\s+/g, ' ').trim();
}

let revision;
hexo.extend.generator.register('journal_search', ({ posts }) => {
    const data = JSON.stringify(posts.sort('-date').toArray().map(post => ({
        title: post.title,
        url: url_for.call(hexo, post.path, { relative: false }),
        date: post.date.format('MMM DD, YYYY'),
        topics: post.categories.toArray().map(category => category.name).join(' · '),
        text: articleText(post.content)
    })));
    revision = createHash('sha256').update(data).digest('hex').slice(0, 12);
    return { path: 'search.json', data };
});

hexo.extend.helper.register('journal_search_url', function () {
    return `${this.url_for('search.json')}?v=${revision}`;
});
