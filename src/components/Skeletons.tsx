export function PosterSkeleton() {
  return (
    <div className="poster-skeleton">
      <div className="skeleton skeleton-poster" />
      <div className="skeleton skeleton-line" style={{ width: '78%' }} />
      <div className="skeleton skeleton-line skeleton-line-sm" style={{ width: '48%' }} />
    </div>
  );
}

export function GridSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="poster-grid">
      {Array.from({ length: count }).map((_, index) => (
        <PosterSkeleton key={index} />
      ))}
    </div>
  );
}

export function RowSkeleton() {
  return (
    <div className="section-row">
      <div className="skeleton skeleton-heading" />
      <div className="poster-grid poster-grid-row">
        {Array.from({ length: 6 }).map((_, index) => (
          <PosterSkeleton key={index} />
        ))}
      </div>
    </div>
  );
}

export function HeroSkeleton() {
  return (
    <div className="hero-skeleton">
      <div className="skeleton skeleton-hero" />
    </div>
  );
}
