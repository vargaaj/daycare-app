export async function loadAllRows<Row>(query: {
  range: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>;
}) {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await query.range(rows.length, rows.length + 999);
    if (error) return { data: [], error };
    // A short page can mean the API applied a lower limit, not that we're done.
    if (!data?.length) return { data: rows, error: null };
    rows.push(...data);
  }
}
