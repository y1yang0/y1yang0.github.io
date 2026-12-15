'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');

const theme = path.join(__dirname, '../themes/shiro');
const gallery = import('../themes/shiro/source/js/article-gallery.mjs');
const viewerURL = pathToFileURL(path.join(theme, 'source/js/travel/photo-viewer.mjs')).href;
const template = fs.readFileSync(path.join(theme, 'layout/_partial/components/photo-viewer.njk'), 'utf8');

function fixture(t) {
    const dom = new JSDOM(`<article><h1>Notes</h1><div class="prose-shiro">
        <p><img src="one.png" alt="image"></p>
        <p align="center">Figure 1. A &amp; B</p>
        <p><a href="/other/"><img src="linked.png"></a></p>
        <p><a href="two.png"><img src="two.png" title="Second"></a></p>
        <a download href="three.png"><img src="three.png"></a>
    </div></article><img src="outside.png">${template}`, {url: 'https://example.test/notes/'});
    t.after(() => dom.window.close());
    const document = dom.window.document;
    const dialog = document.getElementById('travelPhotoViewer');
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new dom.window.Event('close')); };
    return {document, dialog, window: dom.window};
}

test('article images keep source links and explicit destinations when the viewer cannot load', async t => {
    const {document} = fixture(t);
    const {initArticleGallery} = await gallery;
    await initArticleGallery(document, './missing-viewer.mjs');
    assert.deepEqual([...document.querySelectorAll('a[data-lg-item]')].map(link => link.pathname),
        ['/notes/one.png', '/notes/two.png']);
    assert.equal(document.querySelector('img[src="linked.png"]').parentNode.pathname, '/other/');
    assert.equal(document.querySelector('img[src="outside.png"]').closest('a'), null);
    assert.equal(document.querySelector('a[aria-haspopup]'), null);
    assert.equal(document.querySelector('.media-caption').textContent, 'Figure 1. A & B');
    assert.equal(document.querySelectorAll('.media-block').length, 2);
});

test('article viewer preserves modified clicks, captions, keyboard paging and focus', async t => {
    const {document, dialog, window} = fixture(t);
    const previous = global.window;
    global.window = window;
    t.after(() => { global.window = previous; });
    window.matchMedia = () => new window.EventTarget();
    dialog.querySelector('canvas').getContext = () => null;
    const {initArticleGallery} = await gallery;
    await initArticleGallery(document, viewerURL);
    const trigger = document.querySelector('a[aria-haspopup="dialog"]');
    trigger.addEventListener('click', event => event.preventDefault(), {once: true});
    trigger.dispatchEvent(new window.MouseEvent('click', {ctrlKey: true, cancelable: true}));
    assert.equal(dialog.open, false);
    trigger.click();
    assert.equal(dialog.open, true);
    assert.equal(dialog.querySelector('#travelViewerPlace').textContent, 'Notes');
    assert.equal(dialog.querySelector('#travelViewerCounter').textContent, '1 / 2');
    assert.equal(dialog.querySelector('figcaption').textContent, 'Figure 1. A & B');
    dialog.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'ArrowRight'}));
    assert.equal(dialog.querySelector('figcaption').textContent, 'Second');
    assert.equal(dialog.querySelector('#travelViewerImage').src, 'https://example.test/notes/two.png');
    dialog.querySelector('[data-close-photo]').click();
    assert.equal(dialog.open, false);
    assert.equal(document.activeElement, trigger);
});
