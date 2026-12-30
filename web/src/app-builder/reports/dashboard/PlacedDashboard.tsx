import { useEffect, useRef, useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { Answer, CardStencil } from '../../../sales/ui/Stencil';
import { ButtonIcon, Card, useArea } from '../../../ui';
import { useSalesPlaces } from '../sales-places';
import { PlacesProvider } from '../places';
import '../styles/reports.css';
import { asOfWords } from './ago';
import { DashboardGrid } from './DashboardGrid';
import { useDashboard } from './use-dashboard';

/** Below this width the widgets stand one under the other. */
const NARROW = 600;

export interface PlacedDashboardProps {
  readonly name: string;
  /** Higher ones scroll inside the card. */
  readonly height?: number;
}
/** The Dashboard component of a page. */
export default function PlacedDashboard({ name, height }: PlacedDashboardProps) {
  const places = useSalesPlaces();
  const { timeZone } = useArea();
  const box = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  const dashboard = useDashboard(name);
  const { busy, refresh } = dashboard;
  useEffect(() => {
    if (!box.current) return;
    const watcher = new ResizeObserver(([entry]) => setNarrow(entry!.contentRect.width < NARROW));
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, []);
  return (
    <div ref={box}>
      <PlacesProvider value={places}>
        <Answer of={dashboard} wait={<CardStencil rows={6} />}>{({ dashboard: design, components, asOf }) => {
          const body = design.body as JsonObject;
          return (
            <Card title={text(body['title']) ?? design.label} icon="standard:dashboard" href={places.view('dashboard', name)} actions={<ButtonIcon icon="utility:refresh" label="Refresh" variant="border-filled" disabled={busy} onClick={() => void refresh()} />}>
              <div className="rp-placed" style={{ maxHeight: height }}><DashboardGrid body={body} components={components} asOf={asOfWords(asOf, timeZone)} loading={busy} narrow={narrow} onRefresh={() => void refresh()} /></div>
            </Card>
          );
        }}</Answer>
      </PlacesProvider>
    </div>
  );
}
