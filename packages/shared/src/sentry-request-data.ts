type Bag = Record<string, unknown>;

const KEPT_HEADERS = new Set(['user-agent', 'content-type', 'content-length', 'host']);
const URL_KEYS = new Set(['url', 'http.url', 'url.full', 'http.target']);
const DROPPED_KEYS = /^(http\.query|url\.query|http\.request\.header\..*|http\.request\.body.*)$/;

const withoutQuery = (url: unknown): unknown =>
  typeof url === 'string' ? url.split(/[?#]/)[0] : url;

/** Attributs d'une trace, d'un span ou d'un fil d'Ariane. */
function stripAttributes(data: Bag): Bag {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([key]) => !DROPPED_KEYS.test(key))
      .map(([key, value]) => [key, URL_KEYS.has(key) ? withoutQuery(value) : value]),
  );
}

/**
 * Retire avant envoi à Sentry ce qu'une requête porte de personnel ou de secret : corps, cookies,
 * en-têtes (sauf une courte liste technique) et paramètres d'URL. Le filtre de Sentry masque les
 * mots de passe et les jetons chez lui, pas les noms ni les téléphones.
 * S'applique à un événement, une trace ou un fil d'Ariane, et modifie l'objet reçu.
 */
export function stripSentryRequestData<T>(value: T): T {
  const event = value as {
    request?: Bag & { url?: unknown; headers?: Bag };
    contexts?: { trace?: { data?: Bag } };
    spans?: { data?: Bag }[];
    breadcrumbs?: { data?: Bag }[];
    data?: Bag;
  };
  const { request } = event;
  if (request) {
    delete request.data;
    delete request.cookies;
    delete request.query_string;
    delete request.env;
    if (request.url) request.url = withoutQuery(request.url);
    if (request.headers) {
      request.headers = Object.fromEntries(
        Object.entries(request.headers).filter(([name]) => KEPT_HEADERS.has(name.toLowerCase())),
      );
    }
  }
  const carriers = [event, event.contexts?.trace, ...(event.spans ?? [])];
  for (const carrier of [...carriers, ...(event.breadcrumbs ?? [])]) {
    if (carrier?.data) carrier.data = stripAttributes(carrier.data);
  }
  return value;
}
