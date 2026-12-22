import type { Field } from '@/lib/modules';

export function AddForm({ fields }: { fields: Field[] }) {
  return (
    <form className="card mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => e.preventDefault()}>
      {fields.map((f) => (
        <label key={f.label}>
          <span className="label">{f.label}</span>
          {f.options ? (
            <select className="input">{f.options.map((o) => <option key={o}>{o}</option>)}</select>
          ) : (
            <input className="input" type={f.type} min={f.type === 'number' ? 0 : undefined} />
          )}
        </label>
      ))}
      <div className="col-span-full"><button className="btn" disabled>Save (needs backend)</button></div>
    </form>
  );
}
