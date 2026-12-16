import { useEffect, useRef } from 'react';
import type { RoutesState } from '../useRoutes';
import { RouteLibraryPanel } from './RouteLibraryPanel';

/** Opened by "Start ride": choose or import a route, then start. */
export function RouteDialog({ routes, onStart, onCancel }: { routes: RoutesState; onStart: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const canStart = routes.selectedId !== null;
  return (
    <dialog ref={ref} className="route-dialog" onCancel={onCancel}>
      <RouteLibraryPanel state={routes} locked={false} />
      <div className="route-dialog__actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!canStart} title={canStart ? undefined : 'Choose a route first'} onClick={onStart}>
          Start ride
        </button>
      </div>
    </dialog>
  );
}
