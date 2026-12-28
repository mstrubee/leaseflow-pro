/** Páginas de 1000: PostgREST devuelve como máximo 1000 filas por consulta. */
const PAGE_SIZE = 1000;

/**
 * Lee todas las páginas de una consulta. La consulta debe tener un orden estable
 * (terminar en .order("id")) para que las páginas no se solapen.
 */
export async function fetchAllPages(
  build: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>
): Promise<{ data: any[]; error: any }> {
  const all: any[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) return { data: all, error };
    all.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return { data: all, error: null };
}

export const chunkArray = <T,>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
