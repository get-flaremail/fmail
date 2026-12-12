;(() => {
    let choice = 'system'
    try {
        choice =
            JSON.parse(localStorage.getItem('fmail:v1:settings') ?? '{}').state?.theme ?? 'system'
    } catch {}
    const dark =
        choice === 'dark' ||
        (choice !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
})()
