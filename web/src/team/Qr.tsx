import { useMemo } from 'react';
import { pathOf, qrOf } from '../lib/qr';

/** The four light squares around it belong to the code: without them a phone doesn't find it. */
const EDGE = 4;

/** A text as a QR code, drawn here: nothing about it leaves the page. */
export function Qr({ text, label }: { readonly text: string; readonly label: string }) {
  const { path, width } = useMemo(() => { const squares = qrOf(text); return { path: pathOf(squares), width: squares.length + 2 * EDGE }; }, [text]);
  return (
    <svg className="tm-qr" role="img" aria-label={label} viewBox={`${-EDGE} ${-EDGE} ${width} ${width}`} shapeRendering="crispEdges">
      <rect x={-EDGE} y={-EDGE} width={width} height={width} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
