import { useEffect, useState } from 'react';
import { useApp } from '../../core/store';
import { fmt } from '../../core/format';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card, CardHead } from '../../ui/Card';
import { Field } from '../../ui/Field';
import { Icon } from '../../ui/Icon';
import { Segmented } from '../../ui/Segmented';
import { MachineModeControl } from '../machineguard/MachineModeControl';
import { CapControl } from '../machineguard/CapControl';
import { useMachineGuardState } from '../machineguard/useMachineGuardState';
import { useTelemetry } from '../../core/telemetry';
import { checkAppUpdates, linkOpenCode, openExternal, opencodeStatus, qwen4EngineChoice, qwen4Status, setQwen4EngineChoice, setMachineGuardSettings, startAppUpdate, unlinkOpenCode, type ComponentUpdateCheck, type OpenCodeStatus, type Qwen4EngineId, type Qwen4Status } from '../../core/host';
import type { Theme } from '../../core/types';

const ENGINE_PRESENTATION: Record<string, { blurb: string; supports: string[] }> = {
  fork: {
    blurb: 'The tuned build: Metal streaming with host-dense/head skip gates, learned-profile prefetch, experts-copy sidecar reads, and the MTP drafter. Fastest measured engine on this Mac.',
    supports: ['Metal · q4_lite', 'MTP drafter', 'Spec 6 + 2', 'Learned profile', 'Experts copy'],
  },
  legacy: {
    blurb: 'The original in-repo q4_lite Metal build. No MTP drafter; kept as the reliable fallback when the fork binary is missing.',
    supports: ['Metal · q4_lite', 'Spec 2'],
  },
  'repo-metal': {
    blurb: "Built from this repo's engine/ tree (build-metal-q4lite). Same family as Legacy; useful when comparing a fresh repo build against the fork.",
    supports: ['Metal · q4_lite'],
  },
};

export function SettingsScreen() {
  const { settings, updateSettings, setTheme, consent, setConsent, openThermal, toast } = useApp();
  const { thermal, readDie, readingDie } = useTelemetry();
  const pressure = thermal?.pressure ?? 'nominal';
  const die = thermal?.die;
  const { guard, setGuard } = useMachineGuardState();

  const readNow = async () => {
    const result = await readDie();
    if (result.ok && result.celsius != null) toast(`Die temperature ${result.celsius.toFixed(1)} °C`, 'success');
    else toast(result.reason ?? 'No die temperature was available.', 'warn');
  };

  const togglePowerGuard = async () => {
    try {
      const state = await setMachineGuardSettings({ powerGuard: !(guard?.powerGuard ?? false) });
      setGuard(state);
      if (state.powerGuard) toast('Watching package power. Normal mode can now back down near 30 W.', 'success');
      else if (!state.powerStarting) toast('Power watching stopped.', 'info');
    } catch {
      toast('The host is not reachable, so power watching cannot change.', 'warn');
    }
  };

  const [ocStatus, setOcStatus] = useState<OpenCodeStatus | null>(null);
  const [ocBusy, setOcBusy] = useState(false);
  const [updateCheck, setUpdateCheck] = useState<ComponentUpdateCheck | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateNote, setUpdateNote] = useState('');

  useEffect(() => {
    let cancelled = false;
    void opencodeStatus().then((s) => { if (!cancelled && s) setOcStatus(s); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const auto = localStorage.getItem('strats.autoUpdateCheck') !== '0';
    if (!auto) return;
    void checkAppUpdates().then((r) => { if (!cancelled && r) setUpdateCheck(r); });
    return () => { cancelled = true; };
  }, []);

  const [engineStatus, setEngineStatus] = useState<Qwen4Status | null>(null);
  const [engineBusy, setEngineBusy] = useState(false);
  const [engineLoading, setEngineLoading] = useState(true);
  const [engineFailed, setEngineFailed] = useState(false);
  const [selectedEngineId, setSelectedEngineId] = useState<string | null>(() => qwen4EngineChoice());

  const loadEngine = async (choice: Qwen4EngineId | null, busy: boolean) => {
    if (busy) setEngineBusy(true); else setEngineLoading(true);
    try {
      const status = await qwen4Status(undefined, undefined, choice ?? undefined);
      setEngineStatus(status);
      setEngineFailed(!status);
    } finally {
      setEngineLoading(false);
      setEngineBusy(false);
    }
  };

  const chooseEngine = (engine: Qwen4EngineId) => {
    setSelectedEngineId(engine);
    setQwen4EngineChoice(engine);
    void loadEngine(engine, true);
  };

  useEffect(() => {
    const choice = qwen4EngineChoice();
    void loadEngine(choice, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedEngine = engineStatus?.engines?.find((e) => e.id === selectedEngineId)
    ?? engineStatus?.engines?.find((e) => e.active)
    ?? engineStatus?.engines?.[0]
    ?? null;

  const linkOpenCodeNow = async () => {
    setOcBusy(true);
    try {
      const result = await linkOpenCode();
      setOcStatus({ configPath: result.configPath, linked: true, models: result.models });
      toast(`Linked ${result.models.length} model${result.models.length === 1 ? '' : 's'} to OpenCode as provider "strats". Restart OpenCode to pick it up.`, 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The models could not be linked to OpenCode.', 'danger');
    } finally {
      setOcBusy(false);
    }
  };

  const unlinkOpenCodeNow = async () => {
    setOcBusy(true);
    try {
      await unlinkOpenCode();
      setOcStatus((s) => (s ? { ...s, linked: false, models: [] } : s));
      toast('Removed the "strats" provider from OpenCode. Your other providers are untouched.', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The provider could not be removed.', 'danger');
    } finally {
      setOcBusy(false);
    }
  };

  const checkUpdatesNow = async () => {
    setUpdateBusy(true);
    setUpdateNote('Checking for updates…');
    try {
      const r = await checkAppUpdates();
      setUpdateCheck(r);
      const s = r?.strata;
      setUpdateNote(s?.message ?? 'Update check finished.');
      if (s?.status === 'available') toast(s.message ?? 'A new version is available.', 'info');
      else toast(s?.message ?? 'Update check finished.', 'success');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Update check failed.';
      setUpdateNote(msg);
      toast(msg, 'danger');
    } finally {
      setUpdateBusy(false);
    }
  };

  const installUpdateNow = async () => {
    setUpdateBusy(true);
    setUpdateNote('Starting update (seamless)… the app will restart if an app update is installed.');
    try {
      await startAppUpdate(true);
      toast('Update started. Follow progress in the app; it may restart when finished.', 'success');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not start the update.';
      setUpdateNote(msg);
      toast(msg, 'danger');
    } finally {
      setUpdateBusy(false);
    }
  };

  const autoUpdate = localStorage.getItem('strats.autoUpdateCheck') !== '0';
  const toggleAutoUpdate = () => {
    const next = localStorage.getItem('strats.autoUpdateCheck') === '0' ? '1' : '0';
    localStorage.setItem('strats.autoUpdateCheck', next);
    toast(next === '1' ? 'Auto update check on launch enabled.' : 'Auto update check on launch disabled.', 'info');
    // force rerender by touching note
    setUpdateNote(next === '1' ? 'Auto check enabled for next launch.' : 'Auto check disabled.');
  };

  const reset = () => {
    try { localStorage.removeItem('thestats.prefs.v1'); } catch { /* ignore */ }
    window.location.reload();
  };

  return (
    <div className="screen settings">
      <header className="hero">
        <div className="hero__text">
          <span className="eyebrow">Preferences</span>
          <h1>Settings that stay out of the way.</h1>
          <p>Appearance, the memory ceiling, the thermal guard, and the one permission that matters.</p>
        </div>
      </header>

      <div className="settings-grid">
        <Card className="update-card">
          <CardHead
            title="Updates"
            hint="The Strats v0.1.2 · fork build"
            icon={<Icon name="refresh" size={18} />}
            action={<Badge tone={updateCheck?.strata?.status === 'available' ? 'warn' : updateCheck?.strata?.status === 'current' ? 'accent' : 'muted'} dot>{updateCheck?.strata?.status === 'available' ? 'update available' : updateCheck?.strata?.status === 'current' ? 'up to date' : updateCheck ? 'checked' : 'not checked'}</Badge>}
          />
          <p className="fine">
            Installed: <strong>{updateCheck?.strata?.installedVersion ?? '0.1.2'}</strong>
            {updateCheck?.strata?.latestVersion ? <> · Latest: <strong>{updateCheck.strata.latestVersion}</strong></> : null}
          </p>
          {updateCheck?.strata?.message ? <p className="fine">{updateCheck.strata.message}</p> : <p className="fine">Checks the signed app feed and Strata components. Auto-check on launch is {autoUpdate ? 'on' : 'off'}.</p>}
          {updateCheck?.strata?.installPathWarning ? <p className="fine">{String(updateCheck.strata.installPathWarning)}</p> : null}
          {updateNote ? <p className="fine">{updateNote}</p> : null}
          <div className="row-actions">
            <Button variant="secondary" icon="refresh" loading={updateBusy} onClick={() => void checkUpdatesNow()}>Check for updates</Button>
            <Button variant="primary" icon="download" loading={updateBusy} disabled={!updateCheck?.strata?.canInstall} onClick={() => void installUpdateNow()}>Update The Strats</Button>
            <Button variant="ghost" icon="shield" onClick={toggleAutoUpdate}>{autoUpdate ? 'Auto-check: on' : 'Auto-check: off'}</Button>
            <a
              className="btn btn--ghost"
              href="https://github.com/Giathinh1234/Strats/issues/new/choose"
              target="_blank"
              rel="noreferrer"
              onClick={(event) => { event.preventDefault(); void openExternal('https://github.com/Giathinh1234/Strats/issues/new/choose'); }}
            ><Icon name="alert" size={16} /> Report issue / suggestion</a>
          </div>
          <p className="fine">Updates install only when you press Update. Engine/model/component updates use the existing Strata updater; app updates use the signed desktop feed. If the shell updater is unavailable in this build, component updates still work.</p>
        </Card>

        <Card>
          <CardHead title="Appearance" hint="The whole shell follows this" icon={<Icon name="sun" size={18} />} />
          <Field label="Theme" hint="System follows macOS. The choice is saved in this browser.">
            <Segmented<Theme>
              ariaLabel="Theme"
              value={settings.theme}
              onChange={(value) => setTheme(value)}
              options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]}
            />
          </Field>
          <div className="settings-row">
            <div><strong>Demo data when offline</strong><span>Keep the shell useful when The Strats host is not running.</span></div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.demoWhenOffline}
              className={`switch ${settings.demoWhenOffline ? 'is-on' : ''}`.trim()}
              onClick={() => updateSettings({ demoWhenOffline: !settings.demoWhenOffline })}
            >
              <span />
            </button>
          </div>
        </Card>

        <Card>
          <CardHead title="Machine budget" hint="The engine's own ceiling, not a wish" icon={<Icon name="memory" size={18} />} />
          <MachineModeControl onGuardState={setGuard} />
          <div className="settings-row">
            <div>
              <strong>Power back-down{guard?.powerStarting ? ' · waiting for administrator approval…' : ''}</strong>
              <span>macOS hides package power from ordinary apps. Turning this on asks for your administrator password once, then reads it read-only with powermetrics so Normal mode can watch the ~30 W line. Nothing is installed, and turning it off kills the reader.</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={guard?.powerGuard ?? false}
              aria-label="Power back-down"
              className={`switch ${guard?.powerGuard ? 'is-on' : ''}`.trim()}
              disabled={!guard || Boolean(guard?.powerStarting)}
              onClick={() => void togglePowerGuard()}
            >
              <span />
            </button>
          </div>
          {guard?.powerError ? <p className="fine">{guard.powerError}</p> : null}
          <CapControl />
          <Field label={`Thermal guard · ${settings.thermalLimitC} °C`} hint={settings.mode === 'sport' ? 'Off in Sport+: the guard is disregarded in this mode.' : 'Back off first, pause if it stays hot, resume five degrees under. The fanless Air still throttles; the guard just makes it graceful.'}>
            <input
              className="range"
              type="range"
              min={80}
              max={100}
              step={1}
              value={settings.thermalLimitC}
              disabled={settings.mode === 'sport'}
              aria-label="Thermal guard limit"
              onChange={(event) => updateSettings({ thermalLimitC: Number(event.target.value) })}
            />
          </Field>
          <div className="budget-summary">
            <div><span>Cap</span><strong>{fmt(settings.capGb, 1)} GB</strong></div>
            <div><span>Guard</span><strong>{settings.mode === 'sport' ? 'off (Sport+)' : `${settings.thermalLimitC} °C`}</strong></div>
            <div><span>Pressure</span><strong>{pressure}</strong></div>
            <div><span>Swap</span><strong>{guard?.swapUsedMb != null ? `${fmt(guard.swapUsedMb / 1024, 1)} GB` : '—'}</strong></div>
            <div><span>Power</span><strong>{guard?.powerW != null ? `${fmt(guard.powerW, 0)} W` : 'not reported'}</strong></div>
            <div><span>Effective cap</span><strong>{guard ? `${fmt(guard.effectiveCapGb, 1)} GB` : `${fmt(settings.capGb, 1)} GB`}</strong></div>
          </div>
          {guard && guard.reducedGb > 0 ? (
            <p className="fine">Backed down {fmt(guard.reducedGb, 1)} GB ({(guard.reason ?? guard.lastAction).includes('power') ? 'power' : 'swap'}) — effective cap {fmt(guard.effectiveCapGb, 1)} GB until swap/power calm down.</p>
          ) : null}
          {settings.mode === 'normal' ? (
            <p className="fine">In Normal mode the host backs the effective cap down when swap reaches 1 GB or power nears 30 W, and restores it as things calm. On Apple Silicon the engine reports no power number, so until Power back-down is on, only swap is watched.</p>
          ) : null}
          <p className="fine">The cap is a launch setting. Changing it here records the choice; the engine reads it when the next model starts.</p>
        </Card>

        <Card className="permission-card">
          <CardHead
            title="Temperature permission"
            hint="Consent first, always"
            icon={<Icon name="shield" size={18} />}
            action={<Badge tone={consent === 'granted' ? 'accent' : consent === 'denied' ? 'muted' : 'warn'} dot>{consent === 'granted' ? 'granted' : consent === 'denied' ? 'pressure only' : 'not asked'}</Badge>}
          />
          <div className="permission-grid">
            <div className="permission-item">
              <span className="permission-item__icon"><Icon name="gauge" size={18} /></span>
              <div><strong>Thermal pressure</strong><span>No permission. Updates every two seconds.</span></div>
              <Badge tone={pressure === 'critical' ? 'danger' : pressure === 'serious' ? 'warn' : pressure === 'fair' ? 'info' : 'accent'}>{pressure}</Badge>
            </div>
            <div className="permission-item">
              <span className="permission-item__icon"><Icon name="thermometer" size={18} /></span>
              <div><strong>Battery sensor</strong><span>A real sensor, no prompt.</span></div>
              <strong>{thermal?.batteryCelsius != null ? `${fmt(thermal.batteryCelsius, 1)} °C` : '—'}</strong>
            </div>
            <div className="permission-item">
              <span className="permission-item__icon"><Icon name="cpu" size={18} /></span>
              <div><strong>CPU / GPU die</strong><span>One administrator prompt. Nothing is installed.</span></div>
              <strong>{die ? `${fmt(die.celsius, 1)} °C` : '—'}</strong>
            </div>
          </div>
          <div className="row-actions">
            <Button variant="primary" icon="shield" onClick={openThermal}>{consent === 'granted' ? 'Review permission' : 'Allow temperature readings'}</Button>
            {consent === 'granted' ? <Button variant="secondary" icon="refresh" loading={readingDie} onClick={() => { void readNow(); }}>Read die now</Button> : null}
            {consent !== 'denied' ? <Button variant="ghost" onClick={() => { setConsent('denied'); updateSettings({ thermalPrompted: true }); toast('Using thermal pressure only.', 'info'); }}>Use pressure only</Button> : null}
          </div>
          <p className="fine">The password goes to macOS, not to The Strats. A dismissed prompt changes nothing. macOS may not expose a die sensor at all on recent Apple silicon; the card says so instead of inventing a number.</p>
        </Card>

        <Card>
          <CardHead
            title="OpenCode"
            hint="Use this Mac's models inside OpenCode"
            icon={<Icon name="command" size={18} />}
            action={<Badge tone={ocStatus?.linked ? 'accent' : 'muted'} dot>{ocStatus ? (ocStatus.linked ? 'linked' : 'not linked') : 'checking…'}</Badge>}
          />
          <p className="fine">
            {ocStatus
              ? ocStatus.linked
                ? `Linked · ${ocStatus.models.length} model${ocStatus.models.length === 1 ? '' : 's'} (${ocStatus.models.join(', ') || 'none'}) · ${ocStatus.configPath}`
                : `Not linked · would write ${ocStatus.configPath}`
              : 'Checking the OpenCode config…'}
          </p>
          <div className="row-actions">
            <Button variant="primary" icon="command" loading={ocBusy} onClick={() => void linkOpenCodeNow()}>Link models to OpenCode</Button>
            <Button variant="ghost" loading={ocBusy} disabled={!ocStatus?.linked} onClick={() => void unlinkOpenCodeNow()}>Unlink</Button>
          </div>
          <p className="fine">Adds one <code>strats</code> provider pointing at this app's local API (<code>127.0.0.1:47837/v1</code>) with every installed model. Your other providers and settings stay untouched, a timestamped backup is written first, and an invalid config is refused rather than overwritten. Restart OpenCode after linking so it picks the models up. A model answers in OpenCode while it is loaded here.</p>
        </Card>

        <Card>
          <CardHead
            title="Engine"
            hint="Which engine binary this app runs Qwen4 with"
            icon={<Icon name="cpu" size={18} />}
            action={engineStatus?.running
              ? <Badge tone="accent" dot>running</Badge>
              : engineLoading
                ? <Badge tone="muted" dot>checking…</Badge>
                : engineStatus
                  ? <Badge tone={engineStatus.present && engineStatus.engine ? 'info' : 'muted'} dot>{engineStatus.present && engineStatus.engine ? 'installed' : 'unavailable'}</Badge>
                  : <Badge tone="danger" dot>unavailable</Badge>}
          />
          {engineStatus ? (
            <>
              <div className="budget-summary">
                <div><span>Engine</span><strong>{engineStatus.engineId === 'fork' ? 'Fork · Metal q4_lite' : engineStatus.engineId === 'legacy' ? 'Legacy q4_lite' : engineStatus.engineId ?? '—'}</strong></div>
                <div><span>Installed</span><strong>{engineStatus.engine ? 'yes' : 'missing'}</strong></div>
                <div><span>Model files</span><strong>{engineStatus.present ? `present · ${engineStatus.quant ?? '?'}` : 'missing'}</strong></div>
                <div><span>Variant</span><strong>{engineStatus.variantLabel ?? engineStatus.variant ?? '—'}</strong></div>
                <div><span>Speculation</span><strong>{engineStatus.specLabel ?? (engineStatus.spec != null ? `spec ${engineStatus.spec}` : '—')}</strong></div>
                <div><span>MTP drafter</span><strong>{engineStatus.mtp ? 'on' : 'off'}</strong></div>
                <div><span>Context</span><strong>{engineStatus.contextMax != null ? `${fmt(engineStatus.contextMax, 0)} tokens` : '—'}</strong></div>
                <div><span>Arena budget</span><strong>{engineStatus.arenaPlan ? `${fmt(engineStatus.arenaPlan.arenaGb, 1)} GB (${engineStatus.arenaPlan.mode})` : '—'}</strong></div>
                <div><span>Running</span><strong>{engineStatus.running ? `yes · pid ${engineStatus.running.pid}` : 'no'}</strong></div>
                <div><span>Learned profile</span><strong>{engineStatus.learnedProfile ? (engineStatus.learnedProfile.exists ? `yes · ${engineStatus.learnedProfile.modifiedAt?.slice(0, 10) ?? '?'}` : 'missing') : '—'}</strong></div>
              </div>
              {engineStatus.enginePath ? <p className="fine"><code>{engineStatus.enginePath}</code></p> : null}
              {engineStatus.engines?.length ? (
                <>
                  <p className="fine"><strong>Installed on this Mac</strong> — the selected engine is the one Launch starts. While an engine is running, the choice applies from the next launch.</p>
                  <div className="engine-picker" role="listbox" aria-label="Installed engines">
                    {engineStatus.engines.map((e) => {
                      const selected = selectedEngine?.id === e.id;
                      return (
                        <button
                          key={e.id}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          disabled={!e.exists}
                          className={`engine-option${selected ? ' is-selected' : ''}`}
                          onClick={() => { if (e.id === 'fork' || e.id === 'legacy' || e.id === 'repo-metal') chooseEngine(e.id); }}
                        >
                          <span className="engine-option__icon"><Icon name="cpu" size={17} /></span>
                          <span className="engine-option__main">
                            <strong>{e.label}</strong>
                            <span>{e.exists ? `${fmt((e.sizeBytes ?? 0) / 1048576, 1)} MB · built ${e.modifiedAt?.slice(0, 10) ?? '?'}${e.stale ? ' · rebuild available' : ''}` : 'Not built on this Mac'}</span>
                          </span>
                          {selected ? <span className="engine-option__check"><Icon name="check" size={15} /></span> : e.id === engineStatus.engineId ? <Badge tone="accent">selected</Badge> : null}
                        </button>
                      );
                    })}
                  </div>
                  {selectedEngine ? (
                    <div className="engine-detail">
                      <p>{ENGINE_PRESENTATION[selectedEngine.id]?.blurb ?? ''}</p>
                      <div className="engine-chips">
                        {engineStatus.running && selectedEngine.active ? <Badge tone="accent" dot>in use</Badge> : <Badge tone="muted">next launch</Badge>}
                        {(ENGINE_PRESENTATION[selectedEngine.id]?.supports ?? []).map((s) => <Badge key={s} tone="muted">{s}</Badge>)}
                      </div>
                      <p className="fine"><code>{selectedEngine.path}</code></p>
                      <p className="fine">sha256 {selectedEngine.sha256 ?? '?'}…{selectedEngine.source ? ` · source ${selectedEngine.source.hash} (${selectedEngine.source.date})${selectedEngine.source.dirty ? ' · uncommitted engine changes' : ''}${selectedEngine.source.subject ? ` · “${selectedEngine.source.subject}”` : ''}` : selectedEngine.repoDir === null ? ' · standalone tree, no git — the build date + hash are its version' : ''}{selectedEngine.stale ? ' · source is newer than this binary — a rebuild is available' : ''}</p>
                    </div>
                  ) : null}
                </>
              ) : null}
              {engineStatus.speedTips?.length ? (
                <>
                  <p className="fine"><strong>Could make it faster</strong></p>
                  {engineStatus.speedTips.map((tip) => (
                    <p key={tip.id} className="fine"><strong>{tip.title}.</strong> {tip.detail}</p>
                  ))}
                </>
              ) : null}
            </>
          ) : engineLoading ? (
            <p className="fine">Reading engine status…</p>
          ) : (
            <p className="fine">{engineFailed ? 'Could not read the engine status. The host may not be running.' : 'No engine status yet.'}</p>
          )}
          <div className="row-actions">
            <Button variant="secondary" icon="refresh" loading={engineBusy} onClick={() => void loadEngine(qwen4EngineChoice(), true)}>Refresh engine status</Button>
          </div>
          <p className="fine">This is the standalone q4_lite Metal engine the host launches for Qwen4-35B-A3B — the same model served to OpenCode. The fork build adds host-dense/head skip gates and the MTP drafter; the legacy build is the fallback. Launch uses the selected engine; until one is chosen the host prefers the fork, and STRATA_QWEN4_ENGINE still overrides both.</p>
        </Card>

        <Card>
          <CardHead title="About" hint="The fork, in one place" icon={<Icon name="sparkles" size={18} />} />
          <div className="about">
            <div className="about__mark"><img src="/brand/strats-mark-dark.svg" alt="" width={36} height={36} /></div>
            <div>
              <h3>The Strats <span className="muted">v0.1.2</span></h3>
              <p>A modular front end for The Strats. The stats screen, the model library, the chat shell and the consent-first thermal helper are separate pieces.</p>
            </div>
          </div>
          <div className="about__links">
            <a
              href="https://github.com/Giathinh1234/Strats"
              target="_blank"
              rel="noreferrer"
              onClick={(event) => { event.preventDefault(); void openExternal('https://github.com/Giathinh1234/Strats'); }}
            ><Icon name="external" size={15} /> Fork on GitHub</a>
            <button type="button" onClick={reset}><Icon name="refresh" size={15} /> Reset preferences</button>
          </div>
          <p className="fine">The classic shell lives in <code>app/host</code>. This fork lives in <code>app/thestats</code> and reuses the same host API.</p>
        </Card>
      </div>
    </div>
  );
}
