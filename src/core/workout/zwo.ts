import { XMLParser, XMLValidator } from 'fast-xml-parser';

/** One step of a workout, after expanding repeats. Power is a fraction of FTP. */
export interface WorkoutStep {
  kind: 'steady' | 'ramp' | 'free';
  /** The `.zwo` element, lower case: warmup, cooldown, ramp, steadystate, intervalst, freeride, maxeffort. */
  source: string;
  durationS: number;
  /** Target at the start / end of the step (equal for steady); null for free riding. */
  startPower: number | null;
  endPower: number | null;
  cadenceRpm: number | null;
  /** Index of the `.zwo` element this step came from (repeats share one). */
  blockIndex: number;
  /** For IntervalsT: which repetition (1-based) and whether this is the on or off part. */
  repeat: { index: number; count: number; part: 'on' | 'off' } | null;
  /** Text events, offsets relative to the step's start. */
  texts: { offsetS: number; message: string }[];
}

export interface Workout {
  name: string;
  description: string;
  author: string;
  steps: WorkoutStep[];
  totalDurationS: number;
}

export class ZwoParseError extends Error {
  override name = 'ZwoParseError';
}

type OrderedNode = Record<string, unknown> & { ':@'?: Record<string, string> };

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  preserveOrder: true, // segment order matters and tags of different types interleave
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
});

const tagOf = (node: OrderedNode) => Object.keys(node).find((k) => k !== ':@') ?? '';
const childrenOf = (node: OrderedNode) => (node[tagOf(node)] as OrderedNode[] | undefined) ?? [];
const attrsOf = (node: OrderedNode): Record<string, string> => node[':@'] ?? {};

function findChild(nodes: OrderedNode[], tag: string): OrderedNode | undefined {
  return nodes.find((n) => tagOf(n).toLowerCase() === tag.toLowerCase());
}

function textOf(node: OrderedNode | undefined): string {
  if (!node) return '';
  return childrenOf(node)
    .map((c) => (typeof c['#text'] === 'string' || typeof c['#text'] === 'number' ? String(c['#text']) : ''))
    .join('')
    .trim();
}

/** Attribute lookup ignoring case (files in the wild use both `Power` and `power`). */
function attr(attrs: Record<string, string>, name: string): string | undefined {
  const key = Object.keys(attrs).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : attrs[key];
}

function num(attrs: Record<string, string>, name: string): number | null {
  const raw = attr(attrs, name);
  if (raw === undefined || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function required(attrs: Record<string, string>, name: string, tag: string): number {
  const value = num(attrs, name);
  if (value === null) throw new ZwoParseError(`<${tag}> needs a numeric ${name}`);
  return value;
}

function duration(attrs: Record<string, string>, name: string, tag: string): number {
  const value = required(attrs, name, tag);
  if (value <= 0) throw new ZwoParseError(`<${tag}> ${name} must be positive`);
  return value;
}

function power(attrs: Record<string, string>, name: string, tag: string): number {
  const value = required(attrs, name, tag);
  // Some editors write percentages (e.g. 75) instead of fractions (0.75).
  const fraction = value > 5 ? value / 100 : value;
  if (fraction < 0) throw new ZwoParseError(`<${tag}> ${name} must not be negative`);
  return fraction;
}

function texts(nodes: OrderedNode[]): WorkoutStep['texts'] {
  return nodes
    .filter((n) => tagOf(n).toLowerCase() === 'textevent')
    .map((n) => ({ offsetS: num(attrsOf(n), 'timeoffset') ?? 0, message: attr(attrsOf(n), 'message') ?? '' }))
    .filter((t) => t.message !== '');
}

/** Parses a Zwift `.zwo` workout (SPEC §3.2). Unknown elements are ignored. */
export function parseZwo(xml: string, fallbackName = 'Workout'): Workout {
  if (XMLValidator.validate(xml) !== true) throw new ZwoParseError('Not a valid XML file');
  const root = findChild(parser.parse(xml) as OrderedNode[], 'workout_file');
  if (!root) throw new ZwoParseError('Not a Zwift workout (.zwo): <workout_file> is missing');
  const meta = childrenOf(root);
  const workoutNode = findChild(meta, 'workout');
  if (!workoutNode) throw new ZwoParseError('The workout has no <workout> section');

  const steps: WorkoutStep[] = [];
  childrenOf(workoutNode).forEach((node, blockIndex) => {
    const tag = tagOf(node);
    if (tag === '#text') return;
    const a = attrsOf(node);
    const cadence = num(a, 'Cadence');
    const events = texts(childrenOf(node));
    const source = tag.toLowerCase();
    const base = { blockIndex, source, cadenceRpm: cadence, repeat: null, texts: events };
    switch (tag.toLowerCase()) {
      case 'steadystate': {
        const p = num(a, 'Power') !== null ? power(a, 'Power', tag) : (power(a, 'PowerLow', tag) + power(a, 'PowerHigh', tag)) / 2;
        steps.push({ ...base, kind: 'steady', durationS: duration(a, 'Duration', tag), startPower: p, endPower: p });
        break;
      }
      case 'warmup':
      case 'cooldown':
      case 'ramp':
        steps.push({
          ...base,
          kind: 'ramp',
          durationS: duration(a, 'Duration', tag),
          startPower: power(a, 'PowerLow', tag),
          endPower: power(a, 'PowerHigh', tag),
        });
        break;
      case 'intervalst': {
        const count = Math.round(required(a, 'Repeat', tag));
        if (count < 1) throw new ZwoParseError('<IntervalsT> Repeat must be at least 1');
        const on = { durationS: duration(a, 'OnDuration', tag), power: power(a, 'OnPower', tag), cadence: cadence };
        const off = { durationS: duration(a, 'OffDuration', tag), power: power(a, 'OffPower', tag), cadence: num(a, 'CadenceResting') };
        for (let index = 1; index <= count; index++) {
          for (const [part, p] of [['on', on], ['off', off]] as const) {
            // Text events of an interval block are timed from the block's start.
            const offset = (index - 1) * (on.durationS + off.durationS) + (part === 'off' ? on.durationS : 0);
            steps.push({
              kind: 'steady',
              source,
              durationS: p.durationS,
              startPower: p.power,
              endPower: p.power,
              cadenceRpm: p.cadence,
              blockIndex,
              repeat: { index, count, part },
              texts: events.filter((t) => t.offsetS >= offset && t.offsetS < offset + p.durationS).map((t) => ({ ...t, offsetS: t.offsetS - offset })),
            });
          }
        }
        break;
      }
      case 'freeride':
      case 'maxeffort':
        steps.push({ ...base, kind: 'free', durationS: duration(a, 'Duration', tag), startPower: null, endPower: null });
        break;
      default:
        break; // e.g. <SolidState> variants we don't know: skip rather than reject the file
    }
  });
  if (steps.length === 0) throw new ZwoParseError('The workout has no steps');

  return {
    name: textOf(findChild(meta, 'name')) || fallbackName,
    description: textOf(findChild(meta, 'description')),
    author: textOf(findChild(meta, 'author')),
    steps,
    totalDurationS: steps.reduce((sum, s) => sum + s.durationS, 0),
  };
}

/** Target power (fraction of FTP) `elapsedS` seconds into a step; null for free riding. */
export function stepPower(step: WorkoutStep, elapsedS: number): number | null {
  if (step.startPower === null || step.endPower === null) return null;
  const t = Math.min(1, Math.max(0, elapsedS / step.durationS));
  return step.startPower + (step.endPower - step.startPower) * t;
}
