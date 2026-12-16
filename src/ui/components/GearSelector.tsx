import type { VirtualShifting } from '../../core/control/virtualShifting';
import { useStore } from '../hooks';

/**
 * On-screen gears: chainrings on top (active one highlighted), the cassette below with the
 * active cog in the middle and its neighbours on either side. Clicking a number shifts there.
 */
export function GearSelector({ shifting }: { shifting: VirtualShifting }) {
  const gear = useStore(shifting);

  if (gear.chainring === null || gear.cog === null) {
    // Virtual drivetrain: no teeth, just the neighbouring ratios.
    return (
      <div className="gears" aria-label="Gears">
        <div className="gears__row">
          <Neighbour value={gear.easierRatio?.toFixed(2) ?? null} label="Shift easier" onClick={() => shifting.shift(-1)} />
          <span className="gears__active">{gear.label}</span>
          <Neighbour value={gear.harderRatio?.toFixed(2) ?? null} label="Shift harder" onClick={() => shifting.shift(1)} />
        </div>
      </div>
    );
  }

  const { cassette, cog } = gear;
  const at = cassette.indexOf(cog);
  const smaller = cassette[at - 1] ?? null;
  const larger = cassette[at + 1] ?? null;
  // Big ring first, like on the bike seen from the drive side.
  const rings = [...gear.chainrings].reverse();

  return (
    <div className="gears" aria-label="Gears">
      <div className="gears__row gears__row--rings">
        {rings.map((teeth) => (
          <button
            key={teeth}
            type="button"
            className={teeth === gear.chainring ? 'gears__ring gears__ring--active' : 'gears__ring'}
            aria-pressed={teeth === gear.chainring}
            aria-label={`Chainring ${teeth}`}
            onClick={() => shifting.selectChainring(teeth)}
          >
            {teeth}
          </button>
        ))}
      </div>
      <div className="gears__row">
        <Neighbour value={smaller} label={`Cog ${smaller} (harder)`} onClick={() => smaller !== null && shifting.selectCog(smaller)} />
        <span className="gears__active" aria-label={`Cog ${cog}`}>
          {cog}
        </span>
        <Neighbour value={larger} label={`Cog ${larger} (easier)`} onClick={() => larger !== null && shifting.selectCog(larger)} />
      </div>
    </div>
  );
}

function Neighbour({ value, label, onClick }: { value: number | string | null; label: string; onClick: () => void }) {
  if (value === null) return <span className="gears__neighbour gears__neighbour--empty" aria-hidden="true" />;
  return (
    <button type="button" className="gears__neighbour" aria-label={label} onClick={onClick}>
      {value}
    </button>
  );
}
