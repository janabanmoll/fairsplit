/** Cursor pagination over already-ordered arrays. Cursors are record IDs. */
export function parsePagination(query = {}, { defaultLimit = 50, maxLimit = 200 } = {}) {
  const rawLimit = Number(query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(maxLimit, Math.floor(rawLimit)) : defaultLimit;
  const cursor = typeof query.cursor === 'string' && query.cursor.trim() ? query.cursor.trim() : null;
  return { limit, cursor };
}

export function paginate(items, query = {}, options = {}) {
  const { limit, cursor } = parsePagination(query, options);
  const list = Array.isArray(items) ? items : [];

  let start = 0;
  if (cursor !== null) {
    const found = list.findIndex((item) => String(item.id) === String(cursor));
    if (found >= 0) start = found + 1;
  }

  const page = list.slice(start, start + limit);
  const last = page[page.length - 1];
  const hasMore = start + page.length < list.length;

  return {
    items: page,
    pagination: {
      limit,
      has_more: hasMore,
      next_cursor: hasMore && last ? String(last.id) : null,
    },
  };
}
