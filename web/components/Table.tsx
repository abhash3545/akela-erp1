export function Table({ columns, rows }: { columns: string[]; rows: Record<string, string>[] }) {
  return (
    <div className="card overflow-x-auto p-0">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-stone-200 bg-stone-100 text-stone-600">
          <tr>{columns.map((c) => <th key={c} className="whitespace-nowrap px-4 py-3 font-medium">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-stone-100">
              {columns.map((c) => <td key={c} className="px-4 py-3">{row[c]}</td>)}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={columns.length} className="px-4 py-10 text-center text-stone-500">No records yet</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
