import { useEffect, useRef, useState } from 'react';

/** Briefly confirms a manual lap (Z button) over the map. */
export function LapToast({ lap, durationMs = 2000 }: { lap: number; durationMs?: number }) {
  const [visible, setVisible] = useState(false);
  const previous = useRef(lap);
  useEffect(() => {
    const marked = lap > previous.current;
    previous.current = lap;
    if (!marked) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), durationMs);
    return () => clearTimeout(timer);
  }, [lap, durationMs]);
  return visible ? (
    <div className="lap-toast" role="status">
      Lap {lap}
    </div>
  ) : null;
}
