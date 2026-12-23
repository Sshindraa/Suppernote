/**
 * `fetch` doublé pour observer les confirmations au niveau HTTP, avec le vrai `useApi`.
 * Seul un POST est une écriture permise : un PATCH échoue ici et reste inscrit dans `writes`.
 */
export type FakeReply = { status: number; body?: unknown } | 'réponse perdue';
export type FakeWrite = { method: string; path: string; body: unknown };

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createFakeApi(
  read: (path: string) => FakeReply,
  write: (write: FakeWrite) => FakeReply | Promise<FakeReply>,
) {
  const writes: FakeWrite[] = [];
  const reads: string[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/proxy/', '');
    const method = init?.method ?? 'GET';
    let reply: FakeReply;
    if (method === 'GET') {
      reads.push(path);
      reply = read(path);
    } else {
      const sent = { method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
      writes.push(sent);
      if (method !== 'POST') throw new Error(`Écriture interdite : ${method} ${path}`);
      reply = await write(sent);
    }
    if (reply === 'réponse perdue') throw new TypeError('Failed to fetch');
    return json(reply.status, reply.body ?? {});
  };
  return { fetch, writes, reads };
}
