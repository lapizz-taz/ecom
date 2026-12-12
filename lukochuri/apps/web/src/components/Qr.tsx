import QRCode from 'qrcode';
import { useMemo } from 'react';

/**
 * A QR code drawn as one SVG path. Always dark on a light tile, whatever the theme: phone
 * cameras read that best.
 */
export function Qr({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const { path, n } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const data = qr.modules.data;
    let d = '';
    for (let y = 0; y < count; y++) {
      for (let x = 0; x < count; x++) {
        if (data[y * count + x]) d += `M${x} ${y}h1v1h-1z`;
      }
    }
    return { path: d, n: count };
  }, [value]);
  const pad = 2;
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`${-pad} ${-pad} ${n + pad * 2} ${n + pad * 2}`}
      shapeRendering="crispEdges"
      className="rounded-2xl"
    >
      <rect x={-pad} y={-pad} width={n + pad * 2} height={n + pad * 2} fill="#f6f1e7" />
      <path d={path} fill="#100f18" />
    </svg>
  );
}
