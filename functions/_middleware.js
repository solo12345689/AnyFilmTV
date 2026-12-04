// Cloudflare Pages Middleware: Security & Source Protection
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const path = url.pathname.toLowerCase();

  // 1. Block access to backend code, configs and markdown files
  const blockedExts = ['.py', '.md', '.properties', '.gradle', '.bat', '.cmd', '.sh', '.log', '.git', '.env', '.apk'];
  if (blockedExts.some(ext => path.endsWith(ext)) || path.includes('/temp/') || path.includes('/.')) {
    return Response.redirect(url.origin + '/', 302);
  }

  // 2. Prevent users from opening JavaScript/CSS/JSON directly in browser address bar
  if ((path.endsWith('.js') || path.endsWith('.css') || path.endsWith('.json')) && !path.startsWith('/api/')) {
    const secDest = context.request.headers.get('sec-fetch-dest');
    const secMode = context.request.headers.get('sec-fetch-mode');
    const accept = context.request.headers.get('accept') || '';
    const referer = context.request.headers.get('referer');

    const isDirectBrowserOpen = (secDest === 'document') || (secMode === 'navigate') || (accept.includes('text/html') && !referer);
    if (isDirectBrowserOpen) {
      return Response.redirect(url.origin + '/', 302);
    }
  }

  return context.next();
}
