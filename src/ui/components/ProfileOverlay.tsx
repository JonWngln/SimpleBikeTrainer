import { useEffect } from 'react';
import type { PacketLog } from '../../core/ble/packetLog';
import type { RideStatus } from '../../core/engine/rideEngine';
import type { Drivetrain } from '../../core/physics/drivetrain';
import type { RideHistory } from '../../core/recording/rideHistory';
import type { RiderSettingsStore } from '../../core/settings/riderSettings';
import type { SegmentSync } from '../../core/strava/segmentSync';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import type { StravaUploader } from '../../core/strava/stravaUploader';
import type { WorkoutPlayer } from '../../core/workout/workoutPlayer';
import type { WorkoutsState } from '../useWorkouts';
import { BleLogPanel } from './BleLogPanel';
import { Icon } from './Icon';
import { RideHistoryPanel } from './RideHistoryPanel';
import { RiderSettingsPanel } from './RiderSettingsPanel';
import { StravaPanel } from './StravaPanel';
import { VersionPanel } from './VersionPanel';
import { WorkoutsTab } from './WorkoutsTab';

const TABS = [
  { id: 'rider', label: 'Rider' },
  { id: 'workouts', label: 'Workouts' },
  { id: 'rides', label: 'Rides' },
  { id: 'connections', label: 'Connections' },
  { id: 'developer', label: 'Developer' },
] as const;

export type ProfileTab = (typeof TABS)[number]['id'];

/** Profile overlay opened from the avatar in the top bar: settings, workouts, ride history, Strava, dev tools. */
export function ProfileOverlay({
  tab,
  onTabChange,
  onClose,
  settings,
  drivetrains,
  history,
  strava,
  uploader,
  segmentSync,
  packetLog,
  workouts,
  player,
  rideStatus,
  canLeavePage,
  onSwitchUser,
}: {
  tab: ProfileTab;
  onTabChange: (tab: ProfileTab) => void;
  onClose: () => void;
  settings: RiderSettingsStore;
  drivetrains: Drivetrain[];
  history: RideHistory;
  strava: StravaAccount;
  uploader: StravaUploader;
  segmentSync: SegmentSync;
  packetLog: PacketLog;
  workouts: WorkoutsState;
  player: WorkoutPlayer;
  rideStatus: RideStatus;
  canLeavePage: boolean;
  onSwitchUser: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="profile-overlay">
      <div className="profile-overlay__scrim" onClick={onClose} />
      <aside className="profile-overlay__panel" role="dialog" aria-label="Profile">
        <nav className="profile-overlay__tabs" aria-label="Profile sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" data-tour={`tab-${t.id}`} aria-pressed={tab === t.id} onClick={() => onTabChange(t.id)}>
              {t.label}
            </button>
          ))}
          <button type="button" className="profile-overlay__switch" onClick={onSwitchUser}>
            Switch user
          </button>
        </nav>
        <div className="profile-overlay__body">
          <button type="button" className="profile-overlay__close" aria-label="Close profile" onClick={onClose}>
            <Icon name="close" />
          </button>
          {tab === 'rider' && <RiderSettingsPanel store={settings} drivetrains={drivetrains} />}
          {tab === 'workouts' && <WorkoutsTab workouts={workouts} player={player} rideStatus={rideStatus} onStarted={onClose} />}
          {tab === 'rides' && <RideHistoryPanel history={history} strava={strava} uploader={uploader} />}
          {tab === 'connections' && <StravaPanel account={strava} segmentSync={segmentSync} canLeavePage={canLeavePage} />}
          {tab === 'developer' && (
            <div className="developer-tab">
              <VersionPanel />
              <BleLogPanel log={packetLog} />
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
