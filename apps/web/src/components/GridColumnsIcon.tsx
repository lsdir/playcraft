export function GridColumnsIcon({ cols }: { readonly cols: number }) {
  const width = 22;
  const height = 14;
  const gap = 2;
  const rectW = (width - gap * (cols - 1)) / cols;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      aria-hidden="true"
      style={{ display: "block" }}
    >
      {[1, 2, 3, 4].slice(0, cols).map((col) => (
        <rect
          key={col}
          x={(col - 1) * (rectW + gap)}
          y={1}
          width={rectW}
          height={height - 2}
          rx={1.5}
          fill="currentColor"
        />
      ))}
    </svg>
  );
}
