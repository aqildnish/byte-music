export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const target = url.searchParams.get('u');

  if (!target || !/^https?:\/\//i.test(target)) {
    return new Response('Invalid URL', { status: 400 });
  }

  const fwdHeaders = new Headers();
  fwdHeaders.set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15');
  const range = request.headers.get('Range');
  if (range) fwdHeaders.set('Range', range);

  const upstream = await fetch(target, { headers: fwdHeaders, redirect: 'follow' });
  const respHeaders = new Headers();
  respHeaders.set('Access-Control-Allow-Origin', '*');
  respHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  respHeaders.set('Content-Type', upstream.headers.get('Content-Type') || 'audio/mp4');
  respHeaders.set('Accept-Ranges', 'bytes');

  const contentLength = upstream.headers.get('Content-Length');
  const contentRange = upstream.headers.get('Content-Range');
  if (contentLength) respHeaders.set('Content-Length', contentLength);
  if (contentRange) respHeaders.set('Content-Range', contentRange);

  return new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders
  });
}
