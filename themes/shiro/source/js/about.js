(() => {
    const email = document.getElementById('aboutEmail');
    const button = document.getElementById('copyEmail');
    const status = document.getElementById('emailStatus');
    let reset;
    button.hidden = false;
    button.addEventListener('click', async () => {
        if (button.hasAttribute('aria-busy')) return;
        button.setAttribute('aria-busy', 'true');
        clearTimeout(reset);
        status.textContent = '';
        button.classList.remove('copied');
        try {
            await navigator.clipboard.writeText(email.textContent);
            status.textContent = 'Copied';
            button.classList.add('copied');
        } catch {
            status.textContent = 'Copy failed';
            // Leave the address selected for manual copying if clipboard access is denied.
            window.getSelection()?.selectAllChildren(email);
        } finally {
            button.removeAttribute('aria-busy');
            reset = setTimeout(() => {
                status.textContent = '';
                button.classList.remove('copied');
            }, 3000);
        }
    });
})();
