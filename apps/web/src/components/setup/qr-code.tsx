import { encode } from "uqr";
import { useMemo } from "react";

/** QR code as an SVG in the current text color (works in light and dark themes). */
export function QrCode({
  value,
  size = 176,
  label,
}: {
  value: string;
  size?: number;
  label: string;
}) {
  const path = useMemo(() => {
    const { data } = encode(value, { border: 2 });
    let d = "";
    data.forEach((row, y) =>
      row.forEach((on, x) => {
        if (on) d += `M${x} ${y}h1v1h-1z`;
      }),
    );
    return { d, n: data.length };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${path.n} ${path.n}`}
      shapeRendering="crispEdges"
      className="rounded-lg bg-white text-zinc-950"
    >
      <path d={path.d} fill="currentColor" />
    </svg>
  );
}
