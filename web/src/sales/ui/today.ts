import { useEffect, useState } from 'react';
import { parseIsoDate, toIsoDate, todayIn, type YMD } from '../../ui';

const LOOK_AGAIN_MS = 60_000;

/** Today, also on a page that stays open over midnight. */
export function useToday(timeZone: string): YMD {
  const [day, setDay] = useState(() => toIsoDate(todayIn(timeZone)));
  useEffect(() => {
    const look = (): void => setDay(toIsoDate(todayIn(timeZone)));
    look();
    // A timer until midnight would come too late after the computer has slept.
    const timer = setInterval(look, LOOK_AGAIN_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [timeZone]);
  return parseIsoDate(day)!;
}
