const plain = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** The picture that is there at once while the program starts. */
export const startPage = (title: string, text: string, logo: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${plain(title)}</title>
<meta http-equiv="content-security-policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#181818;background:#fff;border:1px solid #c9c9c9;box-sizing:border-box;-webkit-app-region:drag;user-select:none}
img{width:72px;height:72px}
h1{font-size:20px;font-weight:600;margin:0}
p{margin:0;color:#5c5c5c}
.bar{width:180px;height:4px;border-radius:2px;background:#e5e5e5;overflow:hidden}
.bar i{display:block;width:40%;height:100%;border-radius:2px;background:#0176d3;animation:go 1.4s ease-in-out infinite}
@keyframes go{from{transform:translateX(-100%)}to{transform:translateX(250%)}}
@media (prefers-reduced-motion:reduce){.bar i{animation:none;width:100%}}
</style></head><body><img src="${logo}" alt=""><h1>${plain(title)}</h1><p role="status">${plain(text)}</p><div class="bar"><i></i></div></body></html>`
