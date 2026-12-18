import { useEffect } from 'react';
import { useApp } from '../../core/store';
import { fmt } from '../../core/format';
import { Field } from '../../ui/Field';
import { useTelemetry } from '../../core/telemetry';
import { autoCapGb } from './autoCap';

/**
 * The process-cap slider plus its Auto switch, shared by Settings and the
 * Models memory-selector card. Auto derives the cap from the current mode
 * and this Mac's RAM (see autoCap.ts); dragging the slider turns Auto off.
 */
export function CapControl() {
  const { settings, updateSettings } = useApp();
  const { telemetry } = useTelemetry();
  const totalGb = telemetry.memoryTotalGb;
  const autoGb = autoCapGb(settings.mode, totalGb);
  // The host accepts caps from 5 to 64 GB. Keep the slider's domain wide
  // enough for this Mac's RAM, any auto value, and a persisted cap, so it
  // never presents a value the host would reject or snaps a >16 GB setting.
  const maxGb = Math.min(64, Math.max(16, Math.ceil(totalGb), Math.ceil(autoGb), Math.ceil(settings.capGb)));
  const valueGb = Math.min(maxGb, Math.max(5, settings.capGb));

  useEffect(() => {
    if (settings.capAuto && Math.abs(settings.capGb - autoGb) > 0.05) {
      updateSettings({ capGb: autoGb });
    }
    // capGb deliberately excluded: this effect settles it, then stops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.capAuto, settings.mode, totalGb]);

  return (
    <>
      <Field
        label={`Process cap · ${fmt(valueGb, 1)} GB`}
        hint={settings.capAuto
          ? `Auto · ${settings.mode === 'sport' ? 'Sport+ takes the whole machine' : settings.mode === 'normal' ? 'Normal leaves 8 GB for macOS and the expert arena' : 'Performance leaves 4 GB for macOS'} (${fmt(autoGb, 1)} GB here). Dragging the slider turns Auto off.`
          : `${fmt(valueGb, 1)} GB cap on this ${fmt(totalGb, 1)} GB Mac · ${fmt(Math.max(0, totalGb - valueGb), 1)} GB stays outside the engine's budget. Dragging turns Auto off; the engine reads the cap on the next model launch.`}
      >
        <input
          className="range"
          type="range"
          min={5}
          max={maxGb}
          step={0.1}
          value={valueGb}
          aria-label="Process memory cap"
          aria-valuetext={`${fmt(valueGb, 1)} GB`}
          onChange={(event) => updateSettings({ capGb: Number(event.target.value), capAuto: false })}
        />
      </Field>
      <div className="settings-row">
        <div>
          <strong>Auto cap</strong>
          <span>Best fit for the current mode, recomputed for this Mac. Normal protects macOS and keeps experts resident; Sport+ disregards the ceiling.</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.capAuto}
          aria-label="Auto process cap"
          className={`switch ${settings.capAuto ? 'is-on' : ''}`.trim()}
          onClick={() => updateSettings(settings.capAuto ? { capAuto: false } : { capAuto: true, capGb: autoGb })}
        >
          <span />
        </button>
      </div>
    </>
  );
}
