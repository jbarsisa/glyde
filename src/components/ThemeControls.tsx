import { PRESETS, onColour, type BubbleShape, type FontChoice, type Mode, type Theme, type Wallpaper, type Density } from '../lib/theme';

type Field = 'mode' | 'preset' | 'bubble' | 'font' | 'textSize' | 'density' | 'wallpaper' | 'motion';

export function ThemeControls({
  value,
  onChange,
  fields,
}: {
  value: Theme;
  onChange: (patch: Partial<Theme>) => void;
  fields: Field[];
}) {
  const has = (f: Field) => fields.includes(f);
  return (
    <div className="theme-controls">
      {has('mode') && (
        <fieldset>
          <legend>Mode</legend>
          <div className="seg">
            {(
              [
                ['dark', 'Dark'],
                ['oled', 'Black'],
                ['light', 'Light'],
              ] as [Mode, string][]
            ).map(([m, label]) => (
              <button type="button" key={m} className={value.mode === m ? 'on' : ''} aria-pressed={value.mode === m} onClick={() => onChange({ mode: m })}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {has('preset') && (
        <fieldset>
          <legend>Colours</legend>
          <div className="preset-grid">
            {PRESETS.map((p) => {
              const on = value.accent.toLowerCase() === p.accent.toLowerCase() && value.accent2.toLowerCase() === p.accent2.toLowerCase();
              return (
                <button
                  type="button"
                  key={p.id}
                  className={`preset${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => onChange({ preset: p.id, accent: p.accent, accent2: p.accent2 })}
                >
                  <span className="preset-swatch" style={{ background: p.accent, color: onColour(p.accent) }}>
                    Aa
                  </span>
                  <span className="preset-dot" style={{ background: p.accent2 }} />
                  <span className="preset-name">{p.name}</span>
                </button>
              );
            })}
          </div>
          <div className="custom-colours">
            <label>
              <input type="color" value={value.accent} onChange={(e) => onChange({ preset: 'custom', accent: e.target.value.toUpperCase() })} />
              <span>Bubble colour</span>
            </label>
            <label>
              <input type="color" value={value.accent2} onChange={(e) => onChange({ preset: 'custom', accent2: e.target.value.toUpperCase() })} />
              <span>Highlight</span>
            </label>
          </div>
        </fieldset>
      )}

      {has('bubble') && (
        <fieldset>
          <legend>Bubble shape</legend>
          <div className="seg">
            {(
              [
                ['round', 'Round'],
                ['soft', 'Soft'],
                ['square', 'Square'],
                ['pill', 'Pill'],
              ] as [BubbleShape, string][]
            ).map(([b, label]) => (
              <button type="button" key={b} className={value.bubble === b ? 'on' : ''} aria-pressed={value.bubble === b} onClick={() => onChange({ bubble: b })}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {has('wallpaper') && (
        <fieldset>
          <legend>Wallpaper</legend>
          <div className="seg wrap">
            {(
              [
                ['none', 'None'],
                ['glow', 'Glow'],
                ['dots', 'Dots'],
                ['grid', 'Grid'],
                ['waves', 'Waves'],
                ['stripes', 'Stripes'],
              ] as [Wallpaper, string][]
            ).map(([w, label]) => (
              <button type="button" key={w} className={value.wallpaper === w ? 'on' : ''} aria-pressed={value.wallpaper === w} onClick={() => onChange({ wallpaper: w })}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {has('font') && (
        <fieldset>
          <legend>Font</legend>
          <div className="seg wrap">
            {(
              [
                ['inter', 'Clean', "'Inter'"],
                ['rounded', 'Rounded', "'Nunito'"],
                ['serif', 'Serif', "'Fraunces'"],
                ['readable', 'Easy read', "'Atkinson Hyperlegible'"],
              ] as [FontChoice, string, string][]
            ).map(([f, label, family]) => (
              <button
                type="button"
                key={f}
                className={value.font === f ? 'on' : ''}
                aria-pressed={value.font === f}
                style={{ fontFamily: family }}
                onClick={() => onChange({ font: f })}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {has('textSize') && (
        <fieldset>
          <legend>Text size: {value.textSize}px</legend>
          <input type="range" min={13} max={22} step={1} value={value.textSize} onChange={(e) => onChange({ textSize: Number(e.target.value) })} aria-label="Message text size" />
        </fieldset>
      )}

      {has('density') && (
        <fieldset>
          <legend>Spacing</legend>
          <div className="seg">
            {(
              [
                ['comfy', 'Roomy'],
                ['compact', 'Compact'],
              ] as [Density, string][]
            ).map(([d, label]) => (
              <button type="button" key={d} className={value.density === d ? 'on' : ''} aria-pressed={value.density === d} onClick={() => onChange({ density: d })}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {has('motion') && (
        <label className="toggle">
          <input type="checkbox" checked={value.reduceMotion} onChange={(e) => onChange({ reduceMotion: e.target.checked })} />
          <span>Reduce motion</span>
        </label>
      )}
    </div>
  );
}

export function ThemePreview({ theme, style }: { theme: Theme; style: Record<string, string> }) {
  return (
    <div className="theme-preview chat-surface" style={style} data-wallpaper={theme.wallpaper}>
      <div className="bubble in">Still on for tonight?</div>
      <div className="bubble out">Yes! See you at 7</div>
      <div className="bubble in">Bringing the new ball</div>
    </div>
  );
}
