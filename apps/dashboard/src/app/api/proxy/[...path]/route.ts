import type { NextRequest } from 'next/server';
import { authenticatedHeaders, upstreamResponseHeaders } from '../forwarded-headers';

const API_ORIGIN = process.env.API_URL || 'http://127.0.0.1:4000';
const API_UNAVAILABLE_MESSAGE =
  'Impossible de joindre le serveur API. Veuillez réessayer dans quelques instants.';

async function parseResponse(res: Response) {
  const text = await res.text();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function proxyResponse(data: unknown, res: Response) {
  const { status } = res;
  const headers = upstreamResponseHeaders(res);
  if (status === 204 || status === 304) {
    return new Response(null, { status, headers });
  }

  return Response.json(data, { status, headers });
}

async function withProxyErrorHandling(handler: () => Promise<Response>): Promise<Response> {
  try {
    return await handler();
  } catch {
    return Response.json({ error: API_UNAVAILABLE_MESSAGE }, { status: 502 });
  }
}

/**
 * Proxy universel : /api/proxy/customers?phone=xxx → http://localhost:4000/customers?phone=xxx
 * Forward le cookie Clerk pour l'authentification.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return withProxyErrorHandling(async () => {
    const { path } = await params;
    const search = req.nextUrl.search;
    const url = `${API_ORIGIN}/${path.join('/')}${search}`;

    const res = await fetch(url, {
      headers: await authenticatedHeaders(req),
    });

    if (res.headers.get('content-type')?.startsWith('audio/')) {
      const headers = new Headers();
      for (const name of [
        'content-type',
        'content-length',
        'content-range',
        'accept-ranges',
        'cache-control',
      ]) {
        const value = res.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(res.body, { status: res.status, headers });
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.startsWith('text/csv') || contentType.startsWith('application/octet-stream')) {
      const headers = new Headers();
      for (const name of [
        'content-type',
        'content-disposition',
        'content-length',
        'cache-control',
      ]) {
        const value = res.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(res.body, { status: res.status, headers });
    }

    const data = await parseResponse(res);
    return proxyResponse(data, res);
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return withProxyErrorHandling(async () => {
    const { path } = await params;
    const search = req.nextUrl.search;
    const url = `${API_ORIGIN}/${path.join('/')}${search}`;

    const body = req.headers.get('content-type')?.includes('application/json')
      ? await req.json()
      : undefined;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(await authenticatedHeaders(req)),
        'X-Suppernote-Dashboard': '1',
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.headers.get('content-type')?.startsWith('audio/')) {
      const headers = new Headers();
      for (const name of [
        'content-type',
        'content-length',
        'content-range',
        'accept-ranges',
        'cache-control',
      ]) {
        const value = res.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(res.body, { status: res.status, headers });
    }

    const data = await parseResponse(res);
    return proxyResponse(data, res);
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return withProxyErrorHandling(async () => {
    const { path } = await params;
    const search = req.nextUrl.search;
    const url = `${API_ORIGIN}/${path.join('/')}${search}`;

    const body = await req.json();

    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(await authenticatedHeaders(req)),
      },
      body: JSON.stringify(body),
    });

    const data = await parseResponse(res);
    return proxyResponse(data, res);
  });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return withProxyErrorHandling(async () => {
    const { path } = await params;
    const search = req.nextUrl.search;
    const url = `${API_ORIGIN}/${path.join('/')}${search}`;

    const body = await req.json();

    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(await authenticatedHeaders(req)),
      },
      body: JSON.stringify(body),
    });

    const data = await parseResponse(res);
    return proxyResponse(data, res);
  });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  return withProxyErrorHandling(async () => {
    const { path } = await params;
    const search = req.nextUrl.search;
    const url = `${API_ORIGIN}/${path.join('/')}${search}`;

    const res = await fetch(url, {
      method: 'DELETE',
      headers: await authenticatedHeaders(req),
    });

    const data = await parseResponse(res);
    return proxyResponse(data, res);
  });
}
