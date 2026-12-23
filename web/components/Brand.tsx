/** The bag mark: a stitched feed sack with a gold band. Drawn here so it needs no image file. */
export function BagMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Akela Poultry">
      <rect x="4" y="3" width="24" height="26" rx="5" fill="#123f3b" />
      <path d="M4 12h24v7H4z" fill="#e9a820" />
      <path d="M9 7.5h14" stroke="#7fb9ae" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 2.4" />
      <path d="M9 24.5h14" stroke="#7fb9ae" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 2.4" />
    </svg>
  );
}
