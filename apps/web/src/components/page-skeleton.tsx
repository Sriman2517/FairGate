// Grey placeholder blocks with a moving shine, shown while a page's data loads.
export function PageSkeleton({ label, note }: { label: string; note?: string }) {
  return (
    <section className="page-skeleton" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="skeleton-block skeleton-hero" aria-hidden="true" />
      {note && <p className="skeleton-note">{note}</p>}
      <div className="skeleton-grid" aria-hidden="true">
        {[0, 1, 2].map((card) => <div key={card} className="skeleton-block skeleton-card" />)}
      </div>
    </section>
  );
}
