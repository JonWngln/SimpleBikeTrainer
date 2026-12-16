import { useEffect, useRef, useState } from 'react';
import type { RideRecord } from '../../core/recording/types';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import { activityUrl } from '../../core/strava/stravaApi';
import type { StravaUploader } from '../../core/strava/stravaUploader';
import { useStore } from '../hooks';

/** Upload state of one ride: link when uploaded, progress, retry, or an upload button with a name/description dialog. */
export function StravaUpload({ ride, account, uploader }: { ride: RideRecord; account: StravaAccount; uploader: StravaUploader }) {
  const { connected } = useStore(account);
  const [dialog, setDialog] = useState(false);
  const strava = ride.strava;

  if (strava?.state === 'done' && strava.activityId !== null) {
    return (
      <a className="strava-link" href={activityUrl(strava.activityId)} target="_blank" rel="noreferrer">
        View on Strava
      </a>
    );
  }
  if (strava?.state === 'uploading' || strava?.state === 'processing') {
    return <span className="strava-progress">{strava.state === 'uploading' ? 'Uploading…' : 'Strava processing…'}</span>;
  }
  if (!connected) return null;

  return (
    <>
      <button
        type="button"
        className={strava?.state === 'error' ? 'strava-button strava-button--error' : 'strava-button'}
        title={strava?.error ?? 'Upload to Strava'}
        onClick={() => setDialog(true)}
      >
        {strava?.state === 'error' ? 'Retry Strava' : 'Strava'}
      </button>
      {dialog && (
        <UploadDialog
          ride={ride}
          onCancel={() => setDialog(false)}
          onUpload={(details) => {
            setDialog(false);
            void uploader.upload(ride.id, details);
          }}
        />
      )}
    </>
  );
}

function UploadDialog({
  ride,
  onCancel,
  onUpload,
}: {
  ride: RideRecord;
  onCancel: () => void;
  onUpload: (details: { name: string; description: string }) => void;
}) {
  const [name, setName] = useState(ride.name);
  const [description, setDescription] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className="upload-dialog" onCancel={onCancel}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onUpload({ name: name.trim() || ride.name, description: description.trim() });
        }}
      >
        <h2>Upload to Strava</h2>
        {ride.strava?.error && <p className="tile__error">Last attempt: {ride.strava.error}</p>}
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label>
          Description
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="strava__actions">
          <button type="submit" className="primary">
            Upload
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
