import type { RideHistory } from '../recording/rideHistory';
import type { RideStravaUpload } from '../recording/types';
import type { Clock } from '../time/clock';
import { messageOf, type StravaAccount, type StravaConfig } from './stravaAccount';
import { duplicateActivityId, getUpload, startUpload, type Fetch, type UploadStatus } from './stravaApi';

export interface UploadDetails {
  name: string;
  description: string;
}

/** Turns a ride into the FIT file to upload. */
export type RideEncoder = (rideId: number) => Promise<{ name: string; data: Uint8Array }>;

/**
 * Uploads rides to Strava and follows the upload until Strava has made an activity of it.
 * Progress is stored on the ride (`RideRecord.strava`), so the history shows it.
 */
export class StravaUploader {
  private readonly active = new Set<number>();

  constructor(
    private readonly account: Pick<StravaAccount, 'accessToken'>,
    private readonly history: RideHistory,
    private readonly encode: RideEncoder,
    private readonly fetch: Fetch,
    private readonly clock: Clock,
    private readonly config: StravaConfig,
  ) {}

  isUploading(rideId: number): boolean {
    return this.active.has(rideId);
  }

  /** Uploads a ride. Resolves when Strava finished processing or the upload failed; never throws. */
  async upload(rideId: number, details: UploadDetails): Promise<RideStravaUpload> {
    if (this.active.has(rideId)) throw new Error('This ride is already being uploaded');
    this.active.add(rideId);
    try {
      await this.history.update(rideId, { name: details.name });
      let status = await this.set(rideId, { state: 'uploading', uploadId: null, activityId: null, error: null });
      try {
        const file = await this.encode(rideId);
        const ride = (await this.history.get(rideId))?.ride;
        const token = await this.account.accessToken();
        const started = await startUpload(this.fetch, token, {
          file: file.data,
          fileName: file.name,
          name: details.name,
          description: details.description,
          externalId: `sbt-${ride?.startedAt ?? rideId}`,
        });
        status = await this.follow(rideId, started);
      } catch (error) {
        status = await this.set(rideId, { ...status, state: 'error', error: messageOf(error) });
      }
      return status;
    } finally {
      this.active.delete(rideId);
    }
  }

  /** After a reload: keeps following uploads that were still being processed. */
  async resumePending(): Promise<void> {
    for (const ride of await this.history.list()) {
      const strava = ride.strava;
      if (!strava || (strava.state !== 'uploading' && strava.state !== 'processing') || this.active.has(ride.id)) continue;
      if (strava.uploadId === null) {
        await this.set(ride.id, { ...strava, state: 'error', error: 'The upload was interrupted. Try again.' });
        continue;
      }
      this.active.add(ride.id);
      void this.follow(ride.id, { id: strava.uploadId, status: '', error: null, activityId: null })
        .catch((error: unknown) => this.set(ride.id, { ...strava, state: 'error', error: messageOf(error) }))
        .finally(() => this.active.delete(ride.id));
    }
  }

  /** Polls the upload until it has an activity, an error, or the timeout passes. */
  private async follow(rideId: number, initial: UploadStatus): Promise<RideStravaUpload> {
    const deadline = this.clock.now() + this.config.pollTimeoutMs;
    let upload = initial;
    for (;;) {
      const duplicate = duplicateActivityId(upload.error);
      if (upload.activityId !== null || duplicate !== null) {
        return this.set(rideId, { state: 'done', uploadId: upload.id, activityId: upload.activityId ?? duplicate, error: null });
      }
      if (upload.error) return this.set(rideId, { state: 'error', uploadId: upload.id, activityId: null, error: upload.error });
      if (this.clock.now() >= deadline) {
        return this.set(rideId, {
          state: 'error',
          uploadId: upload.id,
          activityId: null,
          error: 'Strava is still processing the ride. Check your Strava feed later.',
        });
      }
      await this.set(rideId, { state: 'processing', uploadId: upload.id, activityId: null, error: null });
      await new Promise<void>((resolve) => this.clock.after(this.config.pollIntervalMs, resolve));
      upload = await getUpload(this.fetch, await this.account.accessToken(), upload.id);
    }
  }

  private async set(rideId: number, upload: Omit<RideStravaUpload, 'updatedAt'>): Promise<RideStravaUpload> {
    const strava = { ...upload, updatedAt: this.clock.now() };
    await this.history.update(rideId, { strava });
    return strava;
  }
}
