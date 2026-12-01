export function RatingStars({ value }) {
  if (!value) return null;
  return (
    <span className="overlay-stars" title={`${value} stars`}>
      {[1, 2, 3, 4, 5].map((i) => {
        if (i <= value) return <span key={i}>★</span>;
        if (i - 1 < value) {
          // Partial star, filled to the rating's fraction (e.g. 4.25 fills a quarter).
          const pct = Math.round((value - (i - 1)) * 100);
          return (
            <span
              key={i}
              className="overlay-half-star"
              style={{
                backgroundImage: `linear-gradient(to right, var(--star-color) ${pct}%, transparent ${pct}%)`,
              }}
            >
              ★
            </span>
          );
        }
        return <span key={i}>☆</span>;
      })}
    </span>
  );
}
