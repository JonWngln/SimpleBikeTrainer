import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZwo, stepPower, ZwoParseError } from './zwo';

const samples = join(__dirname, '../../workouts');

const ALL_ELEMENTS = `<?xml version="1.0"?>
<workout_file>
  <author>Me</author>
  <name>Mixed</name>
  <description>Everything at once</description>
  <workout>
    <Warmup Duration="300" PowerLow="0.4" PowerHigh="0.7"/>
    <SteadyState Duration="120" Power="88" Cadence="95">
      <textevent timeoffset="30" message="Hold it"/>
    </SteadyState>
    <IntervalsT Repeat="2" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5" Cadence="105" CadenceResting="80">
      <textevent timeoffset="0" message="Go"/>
      <textevent timeoffset="100" message="Second one"/>
    </IntervalsT>
    <freeride Duration="180" FlatRoad="1"/>
    <Ramp Duration="60" PowerLow="0.6" PowerHigh="0.8"/>
    <Cooldown Duration="240" PowerLow="0.6" PowerHigh="0.3"/>
    <SomethingNew Duration="10"/>
  </workout>
</workout_file>`;

describe('parseZwo', () => {
  it('reads metadata and keeps the element order', () => {
    const w = parseZwo(ALL_ELEMENTS);
    expect(w).toMatchObject({ name: 'Mixed', author: 'Me', description: 'Everything at once' });
    expect(w.steps.map((s) => s.kind)).toEqual(['ramp', 'steady', 'steady', 'steady', 'steady', 'steady', 'free', 'ramp', 'ramp']);
    expect(w.totalDurationS).toBe(300 + 120 + 2 * 90 + 180 + 60 + 240);
  });

  it('understands percentages, cadence and text events', () => {
    const steady = parseZwo(ALL_ELEMENTS).steps[1]!;
    expect(steady).toMatchObject({ startPower: 0.88, endPower: 0.88, cadenceRpm: 95, texts: [{ offsetS: 30, message: 'Hold it' }] });
  });

  it('expands IntervalsT into on/off steps and splits its text events', () => {
    const steps = parseZwo(ALL_ELEMENTS).steps.slice(2, 6);
    expect(steps.map((s) => [s.repeat?.index, s.repeat?.part, s.startPower, s.cadenceRpm, s.durationS])).toEqual([
      [1, 'on', 1.2, 105, 60],
      [1, 'off', 0.5, 80, 30],
      [2, 'on', 1.2, 105, 60],
      [2, 'off', 0.5, 80, 30],
    ]);
    expect(new Set(steps.map((s) => s.blockIndex)).size).toBe(1);
    expect(steps[0]!.texts).toEqual([{ offsetS: 0, message: 'Go' }]);
    expect(steps[2]!.texts).toEqual([{ offsetS: 10, message: 'Second one' }]);
  });

  it('interpolates ramps, also downwards', () => {
    const w = parseZwo(ALL_ELEMENTS);
    expect(stepPower(w.steps[0]!, 150)).toBeCloseTo(0.55);
    expect(stepPower(w.steps[8]!, 240)).toBeCloseTo(0.3);
    expect(stepPower(w.steps[6]!, 10)).toBeNull();
  });

  it('rejects files that are not workouts', () => {
    expect(() => parseZwo('<gpx></gpx>')).toThrow(ZwoParseError);
    expect(() => parseZwo('<workout_file><workout></workout></workout_file>')).toThrow(/no steps/);
    expect(() => parseZwo('<workout_file><workout><SteadyState Duration="0" Power="1"/></workout></workout_file>')).toThrow(/positive/);
    expect(() => parseZwo('not xml <')).toThrow(ZwoParseError);
  });

  it('uses the fallback name when the file has none', () => {
    expect(parseZwo('<workout_file><workout><FreeRide Duration="60"/></workout></workout_file>', 'my-file').name).toBe('my-file');
  });

  it('parses every shipped sample workout', () => {
    const files = readdirSync(samples).filter((f) => f.endsWith('.zwo'));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      const w = parseZwo(readFileSync(join(samples, file), 'utf8'));
      expect(w.author).toBe('SimpleBikeTrainer');
      expect(w.totalDurationS).toBeGreaterThan(30 * 60);
    }
  });
});
