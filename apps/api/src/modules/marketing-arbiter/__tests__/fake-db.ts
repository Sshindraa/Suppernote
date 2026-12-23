/** Double local de Prisma : lectures seulement. Toute écriture lève. */
export type Tables = Record<string, Array<Record<string, any>>>;

function matches(row: any, where: any): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, cond]: [string, any]) => {
    if (cond === undefined) return true;
    if (key === 'OR') return cond.some((c: any) => matches(row, c));
    if (key === 'AND') return [cond].flat().every((c: any) => matches(row, c));
    if (key === 'NOT') return !matches(row, cond);
    const value = row?.[key];
    if (cond === null) return value === null || value === undefined;
    if (cond instanceof Date) return value?.getTime() === cond.getTime();
    if (typeof cond !== 'object') return value === cond;
    const ops = ['in', 'notIn', 'gte', 'gt', 'lte', 'lt', 'not'];
    if (!Object.keys(cond).some((k) => ops.includes(k))) return matches(value, cond);
    if ('in' in cond && !cond.in.includes(value)) return false;
    if ('notIn' in cond && cond.notIn.includes(value)) return false;
    if ('not' in cond && (cond.not === null ? value == null : value === cond.not)) return false;
    if ('gte' in cond && !(value >= cond.gte)) return false;
    if ('gt' in cond && !(value > cond.gt)) return false;
    if ('lte' in cond && !(value <= cond.lte)) return false;
    if ('lt' in cond && !(value < cond.lt)) return false;
    return true;
  });
}

export function fakeDb(tables: Tables): any {
  return new Proxy(
    {},
    {
      get(_target, model: string) {
        if (model === 'then') return undefined;
        const rows = (args?: any) => (tables[model] ?? []).filter((r) => matches(r, args?.where));
        const sum = (list: any[]) => list.reduce((n, r) => n + r.partySize, 0);
        const reads: Record<string, unknown> = {
          findMany: async (args?: any) => rows(args),
          findFirst: async (args?: any) => rows(args)[0] ?? null,
          findUnique: async (args?: any) => rows(args)[0] ?? null,
          count: async (args?: any) => rows(args).length,
          aggregate: async (args?: any) => {
            const list = rows(args);
            return {
              _sum: { partySize: list.length ? sum(list) : null, audienceCount: null },
              _avg: { partySize: list.length ? sum(list) / list.length : null },
              _count: { _all: list.length },
            };
          },
          groupBy: async () => [],
        };
        return new Proxy(reads, {
          get(target, method: string) {
            if (method in target) return target[method];
            throw new Error(`ÉCRITURE INTERDITE ou lecture non doublée : ${model}.${method}`);
          },
        });
      },
    },
  );
}

/** Redis en mémoire : sert à observer les effets de la liste actuelle. */
export function fakeRedis() {
  const store = new Map<string, string>();
  const writes: string[] = [];
  return {
    store,
    writes,
    get: async (key: string) => store.get(key) ?? null,
    mget: async (...keys: string[]) => keys.map((k) => store.get(k) ?? null),
    set: async (key: string, value: string) => {
      writes.push(`set ${key}`);
      store.set(key, value);
    },
    del: async (key: string) => {
      writes.push(`del ${key}`);
      store.delete(key);
    },
    incr: async (key: string) => {
      writes.push(`incr ${key}`);
      return 1;
    },
    expire: async (key: string) => {
      writes.push(`expire ${key}`);
    },
  };
}
