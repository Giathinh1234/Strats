import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../core/store';
import { DEMO_MODELS } from '../../core/demo';
import { fmt, modelDisplayName, tok } from '../../core/format';
import { cancelNativeOperation, hostHealth, installNativeModel, launchQwen4, listModels, loadNativeModel, machineGuardState, modelFolderTargets, nativeState, planModelsFolder, qwen4ContextRisk, qwen4EngineChoice, qwen4Status, startModelsFolder, stopQwen4, unloadNativeInstance, waitForNativeReady, type HostModels, type HostNativeState, type ModelFolderInfo, type ModelsFolderPlan, type Qwen4Context, type Qwen4Status, type Qwen4Variant } from '../../core/host';
import { startFineTune, type FineTuneOptions } from '../../core/host/harness';
import { buildGenerations, loadPolicy, type ModelGeneration, type ModelVersion } from './modelCatalog';
import type { ModelInfo } from '../../core/types';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card, CardHead } from '../../ui/Card';
import { Field, Select } from '../../ui/Field';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';
import { Progress } from '../../ui/Progress';
import { Segmented } from '../../ui/Segmented';
import { MachineModeControl } from '../machineguard/MachineModeControl';
import { CapControl } from '../machineguard/CapControl';
import { useMachineGuardState } from '../machineguard/useMachineGuardState';
import { useTelemetry } from '../../core/telemetry';

const contexts = [
  { value: '8192', label: '8k' },
  { value: '32768', label: '32k' },
  { value: '65536', label: '64k' },
  { value: '131072', label: '128k' },
  { value: '262144', label: '256k' },
];

function fitLabel(fit: ModelInfo['fit']) {
  return fit === 'fits' ? 'fits' : fit === 'tight' ? 'tight' : 'too big';
}

function fitOf(minMemoryGb: number | undefined): ModelInfo['fit'] {
  if (!minMemoryGb) return 'fits';
  if (minMemoryGb <= 12) return 'fits';
  if (minMemoryGb <= 17) return 'tight';
  return 'too-big';
}

function mapModels(library: HostModels | null, native: HostNativeState | null, decodeTps: number): ModelInfo[] {
  const running = native?.instances?.find((instance) => instance.status === 'ready' || instance.status === 'loading');
  const installed = native?.installed?.models ?? [];

  if (installed.length) {
    return installed
      .map((model) => ({
        id: model.model,
        name: modelDisplayName(model.model_name || model.model),
        family: 'The Strats Control',
        quant: model.backend ? model.backend.toUpperCase() : 'local',
        sizeGb: model.diskGb ?? 0,
        context: model.context ?? 32768,
        tps: running?.model === model.model && running.status === 'ready' ? decodeTps : 0,
        loaded: running?.model === model.model,
        instanceId: running?.model === model.model ? running.id : undefined,
        installed: true,
        fit: fitOf(model.diskGb),
        note: model.ready
          ? 'Installed and ready. The app and the terminal share this model and its settings.'
          : 'Installed, but its files need attention before it can load.',
      }))
      .sort((a, b) => Number(b.loaded) - Number(a.loaded) || a.name.localeCompare(b.name));
  }

  // No demo fallback here: when the host is live but the library read came
  // back empty/failed, the screen shows its honest empty state instead of
  // demo rows (whose Qwen4 card claims loaded:true with no instance to
  // unload — the "can't unload Qwen4" bug). Demo rows are set explicitly
  // only on the offline path in fetchModels below.
  if (!library?.variants?.length) return [];
  const loadedId = native?.defaultId
    ? native.instances?.find((instance) => instance.id === native.defaultId)?.variantId
    : library.loaded;
  const rows = library.variants
    .filter((variant) => !variant.designOnly)
    .map((variant) => ({
      id: variant.id,
      name: modelDisplayName(variant.name || variant.label || variant.id),
      family: variant.family || 'The Strats',
      quant: variant.quant || '',
      sizeGb: variant.diskGb ?? 0,
      context: variant.contextMax ?? 32768,
      tps: variant.id === loadedId ? decodeTps : 0,
      loaded: variant.id === loadedId || variant.state === 'loaded',
      instanceId: native?.instances?.find((instance) => instance.variantId === variant.id || instance.id === variant.id || instance.model === variant.id)?.id,
      installed: false,
      fit: fitOf(variant.minMemoryGb),
      note: variant.blurb || 'Not installed. Download it in the terminal, then load it here.',
    }));
  return rows.sort((a, b) => Number(b.loaded) - Number(a.loaded) || a.name.localeCompare(b.name)).slice(0, 12);
}

export function ModelsScreen() {
  const { settings, toast, navigate } = useApp();
  const [tuneFor, setTuneFor] = useState<{ id: string; label: string } | null>(null);
  const [tuneOpts, setTuneOpts] = useState<FineTuneOptions>({ mode: 'quick', use: 'chat', goal: 'speed' });
  const [tuneBusy, setTuneBusy] = useState(false);
  const [tuneJobId, setTuneJobId] = useState<string | null>(null);
  const [tuneNote, setTuneNote] = useState('');
  const startTune = async () => {
    if (!tuneFor) return;
    setTuneBusy(true); setTuneNote('Starting fine tune…');
    try {
      const started = await startFineTune(tuneFor.id, tuneOpts) as { id?: string; summary?: string };
      setTuneJobId(started?.id ?? null);
      setTuneNote(started?.summary ?? 'Fine tune started. Keep the Mac quiet while it measures.');
    } catch (error) {
      setTuneNote(error instanceof Error ? error.message : 'Could not start fine tune.');
    } finally { setTuneBusy(false); }
  };
  useEffect(() => {
    if (!tuneJobId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void nativeState().then((state) => {
        if (cancelled) return;
        const job = state?.jobs?.find((item) => item.id === tuneJobId);
        if (!job) return;
        if (job.summary) setTuneNote(job.summary);
        if (job.state === 'done' || job.state === 'error' || job.state === 'cancelled') {
          setTuneNote(job.error ?? job.summary ?? (job.state === 'done' ? 'Fine tune finished.' : `Fine tune ${job.state}.`));
          setTuneJobId(null);
        }
      });
    }, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [tuneJobId]);
  const { telemetry } = useTelemetry();
  const [_models, setModels] = useState<ModelInfo[]>([]);
  void _models;
  const [hostLive, setHostLive] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [loadLabel, setLoadLabel] = useState('');
  void loadLabel;
  const [unloading, setUnloading] = useState<string | null>(null);
  const [installing, setInstalling] = useState<Record<string, { jobId?: string; summary?: string }>>({});
  const installPolls = useRef<Record<string, number>>({});
  const cancelInstalls = useRef<Set<string>>(new Set());
  const installWaits = useRef<Record<string, { timer: number; resolve: () => void }>>({});
  const [qwen4, setQwen4] = useState<Qwen4Status | null>(null);
  const [qwen4Variant, setQwen4Variant] = useState<Qwen4Variant>('a');
  const [qwen4Context, setQwen4Context] = useState<Qwen4Context>(262144);
  const [stoppingQwen4, setStoppingQwen4] = useState(false);
  const [launchingQwen4, setLaunchingQwen4] = useState(false);
  const [confirmRiskyLaunch, setConfirmRiskyLaunch] = useState(false);
  const riskyContext = qwen4ContextRisk(qwen4Context);
  const { guard, setGuard } = useMachineGuardState();
  const [context, setContext] = useState('262144');
  const [selectedGeneration, setSelectedGeneration] = useState('qwen4');
  const [nativeFromState, setNativeFromState] = useState<HostNativeState | null>(null);
  const [folders, setFolders] = useState<ModelFolderInfo | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderSummary, setFolderSummary] = useState('');
  const [folderMoveTarget, setFolderMoveTarget] = useState<string | null>(null);
  const [folderPlan, setFolderPlan] = useState<ModelsFolderPlan['plan'] | null>(null);

  const decodeRef = useRef(telemetry.decodeTps);
  decodeRef.current = telemetry.decodeTps;

  const fetchModels = useCallback(async () => {
    const health = await hostHealth();
    if (!health) {
      setHostLive(false);
      setModels(DEMO_MODELS);
      setNativeFromState(null);
      setFolders(null);
      return;
    }
    setHostLive(true);
    void modelFolderTargets().then(setFolders);
    const [library, native] = await Promise.all([listModels(), nativeState()]);
    setNativeFromState(native);
    // Both reads failed: keep the honest empty state (with Retry) rather
    // than demo rows pretending a model is loaded.
    setModels(library || native ? mapModels(library, native, decodeRef.current) : []);
  }, []);

  useEffect(() => {
    void fetchModels();
    // A load/unload finishing in the background (or in the terminal) must
    // show up here without remounting; mount-only data goes stale.
    const timer = window.setInterval(() => { void fetchModels(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [fetchModels]);

  // Qwen4 runs outside Control (custom q4_lite engine), so its
  // card comes from the host's filesystem/process probe, refreshed too.
  const refreshQwen4 = useCallback(async () => {
    const s = await qwen4Status(qwen4Variant, qwen4Context, qwen4EngineChoice() ?? undefined);
    if (s) setQwen4(s);
  }, [qwen4Variant, qwen4Context]);

  useEffect(() => {
    void refreshQwen4();
    const timer = window.setInterval(() => { void refreshQwen4(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [refreshQwen4]);

  // No install timer may outlive the screen. Resolving the wait lets the
  // polling loop see the cancellation marker and exit cleanly.
  useEffect(() => () => {
    for (const [key, wait] of Object.entries(installWaits.current)) {
      cancelInstalls.current.add(key);
      window.clearTimeout(wait.timer);
      delete installWaits.current[key];
      wait.resolve();
    }
  }, []);

  const copyQwen4Command = async () => {
    if (!qwen4?.command) return;
    try {
      await navigator.clipboard.writeText(qwen4.command);
      toast('Qwen4 run command copied. Paste it in Terminal.', 'success');
    } catch {
      toast('Clipboard unavailable here — the command is in the host log path on the card.', 'warn');
    }
  };

  const launchQwen4Engine = async () => {
    if (qwen4?.running || launchingQwen4) return;
    setConfirmRiskyLaunch(false);
    setLaunchingQwen4(true);
    try {
      const launched = await launchQwen4(qwen4Variant, qwen4Context, qwen4EngineChoice() ?? undefined);
      toast(
        launched.alreadyRunning
          ? 'Qwen4 is already running.'
          : 'Qwen4 launching — the engine is loading the model (about a minute).',
        'success',
      );
      window.setTimeout(() => { void refreshQwen4(); }, 1500);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Qwen4 could not be launched.', 'danger');
    } finally {
      setLaunchingQwen4(false);
    }
  };

  const requestQwen4Launch = () => {
    if (qwen4?.running || launchingQwen4) return;
    // 512k/1M are real sizes but heavy enough to kill the engine or the
    // machine's comfort: show the cost and require an explicit yes.
    if (riskyContext) {
      setConfirmRiskyLaunch(true);
      return;
    }
    void launchQwen4Engine();
  };

  const stopQwen4Engine = async () => {
    if (!qwen4?.running || stoppingQwen4) return;
    setStoppingQwen4(true);
    try {
      await stopQwen4(qwen4.running.pid);
      toast('Qwen4 engine stopped.', 'success');
      setQwen4({ ...qwen4, running: null });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The Qwen4 engine could not be stopped.', 'danger');
    } finally {
      setStoppingQwen4(false);
    }
  };

  const contextTokens = Number(context);
  const baseGb = 4.0;
  const kvGb = (contextTokens / 32768) * 2.1;
  const arenaGb = 1.0;
  const needed = baseGb + kvGb + arenaGb;
  // Update immediately when the slider lowers the cap; wait for the guard to
  // confirm before treating a higher cap as effective.
  const capForFit = Math.max(0.1, Math.min(settings.capGb, guard?.effectiveCapGb ?? settings.capGb));
  const fitRatio = needed / capForFit;
  const fitState = fitRatio > 1 ? 'bad' : fitRatio > 0.85 ? 'tight' : 'ok';
  const fitTitle = fitState === 'bad' ? 'Over cap' : fitState === 'tight' ? 'Tight' : 'Fine';
  const fitTone = fitState === 'bad' ? 'danger' : fitState === 'tight' ? 'warn' : 'accent';
  // The old weights+KV+arena sum kept saying "It will not fit" for models
  // that demonstrably run fine here (experts stream from SSD on demand, so
  // total weights are not the working set). The verdict is therefore
  // simply "Fine"; the numbers stay visible as a guide, not a wall.

  const refreshAfterNativeChange = async () => {
    const [library, native] = await Promise.all([listModels(), nativeState()]);
    setNativeFromState(native);
    setModels(library || native ? mapModels(library, native, decodeRef.current) : []);
  };

  const useVersion = async (version: ModelVersion, opts: { afterInstall: boolean }) => {
    const guardNow = await machineGuardState();
    const policy = loadPolicy(guardNow);
    if (policy.warning) toast(policy.warning, policy.manualAllowed ? 'warn' : 'danger');
    if (opts.afterInstall && !policy.autoLoad) {
      await refreshAfterNativeChange();
      return;
    }
    if (!policy.manualAllowed) return;
    setLoading(version.id);
    setLoadLabel(`Starting ${version.label}…`);
    try {
      await loadNativeModel(version.id);
      toast(`${version.label} is loading. This can take a few minutes.`, 'info');
      setLoadLabel(`Loading ${version.label}…`);
      await waitForNativeReady(version.id);
      await refreshAfterNativeChange();
      toast(`${version.label} is ready. Opening Chat.`, 'success');
      navigate('chat');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The model could not be loaded.', 'danger');
    } finally {
      setLoading(null);
      setLoadLabel('');
    }
  };

  const prepareFolderMove = async (target: string) => {
    if (folderBusy) return;
    setFolderBusy(true);
    try {
      const res = await planModelsFolder(target);
      if (res.cancelled) return;
      const issue = res.plan?.issue;
      if (issue) throw new Error(issue.details ? `${issue.message ?? 'That move is not possible.'} ${issue.details}` : (issue.message ?? 'That move is not possible.'));
      const choice = res.plan?.choices?.move;
      if (choice && choice.possible === false) throw new Error(choice.reason ?? 'That move is not possible right now.');
      setFolderPlan(res.plan ?? null);
      setFolderMoveTarget(target);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The models folder could not be checked.', 'danger');
    } finally {
      setFolderBusy(false);
    }
  };

  const startFolderMove = async () => {
    const target = folderMoveTarget;
    if (!target || folderBusy) return;
    setFolderMoveTarget(null);
    setFolderBusy(true);
    setFolderSummary('Moving your models…');
    try {
      const started = await startModelsFolder(target, { choice: 'move', stopRunning: true }) as { id?: string; done?: boolean; summary?: string; folder?: string };
      if (started?.done) {
        toast(started.summary ?? 'Your models are moved.', 'success');
      } else {
        const jobId = typeof started?.id === 'string' ? started.id : undefined;
        if (started?.summary) setFolderSummary(started.summary);
        const deadline = Date.now() + 30 * 60_000;
        let finished = false;
        while (Date.now() < deadline) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 2000));
          const native = await nativeState();
          const job = jobId
            ? native?.jobs?.find((item) => item.id === jobId)
            : [...(native?.jobs ?? [])].reverse().find((item) => item.kind === 'models-move');
          if (!job) continue;
          if (job.summary) setFolderSummary(job.summary);
          if (job.state === 'error') throw new Error(job.error ?? job.summary ?? 'The move failed.');
          if (job.state && job.state !== 'running' && job.state !== 'queued') {
            toast(job.summary ?? 'Your models are moved.', 'success');
            finished = true;
            break;
          }
        }
        if (!finished) throw new Error('The move is still running. Check Models again in a moment.');
      }
      const info = await modelFolderTargets();
      setFolders(info);
      await refreshAfterNativeChange();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The models could not be moved.', 'danger');
    } finally {
      setFolderBusy(false);
      setFolderSummary('');
      setFolderPlan(null);
    }
  };

  const stopInstallWait = (key: string) => {
    const wait = installWaits.current[key];
    if (!wait) return;
    window.clearTimeout(wait.timer);
    delete installWaits.current[key];
    wait.resolve();
  };

  const installVersion = async (version: ModelVersion) => {
    if (!hostLive || installing[version.key]) return;
    cancelInstalls.current.delete(version.key);
    setInstalling((current) => ({ ...current, [version.key]: {} }));
    installPolls.current[version.key] = 0;
    try {
      const op = await installNativeModel(version.family, version.model) as { id?: string } | null;
      // Only a real, non-empty id identifies the job we started.
      const jobId = typeof op?.id === 'string' && op.id.trim() ? op.id : undefined;
      if (jobId) setInstalling((current) => ({ ...current, [version.key]: { ...current[version.key], jobId } }));
      if (cancelInstalls.current.has(version.key)) return;
      const started = Date.now();
      for (;;) {
        await new Promise<void>((resolve) => {
          installWaits.current[version.key] = {
            timer: window.setTimeout(() => { delete installWaits.current[version.key]; resolve(); }, 3000),
            resolve,
          };
        });
        if (cancelInstalls.current.has(version.key)) break;
        installPolls.current[version.key] = (installPolls.current[version.key] ?? 0) + 1;
        if (Date.now() - started > 20 * 60_000) break;
        const native = await nativeState();
        if (cancelInstalls.current.has(version.key)) break;
        if (!native) continue;
        setNativeFromState(native);
        // With an id, follow only that job: `find` would let a stale job for
        // the same model win, and an id-less job can match an undefined id.
        // Fall back to model identity only when no id was returned.
        const job = jobId
          ? native.jobs?.find((item) => item.id === jobId)
          : native.jobs?.find((item) => item.model === version.model || item.model === version.id || item.model === version.label);
        if (job?.state === 'error') {
          toast(`Install failed: ${job.error ?? job.summary ?? 'the install failed'}`, 'danger');
          break;
        }
        if (job?.summary) {
          setInstalling((current) => ({ ...current, [version.key]: { ...current[version.key], summary: job.summary ?? undefined } }));
        }
        const installed = native.installed?.models?.some((item) => item.model === version.id || item.model === version.model || item.model === version.label);
        if (installed) {
          await refreshAfterNativeChange();
          await useVersion(version, { afterInstall: true });
          break;
        }
        if (job && ['done', 'complete', 'completed', 'succeeded', 'success'].includes(job.state ?? '')) {
          await refreshAfterNativeChange();
          await useVersion(version, { afterInstall: true });
          break;
        }
      }
    } catch (error) {
      if (!cancelInstalls.current.has(version.key)) {
        toast(error instanceof Error ? error.message : 'The model could not be installed.', 'danger');
      }
    } finally {
      stopInstallWait(version.key);
      setInstalling((current) => { const next = { ...current }; delete next[version.key]; return next; });
      delete installPolls.current[version.key];
    }
  };

  const cancelInstall = async (version: ModelVersion) => {
    const jobId = installing[version.key]?.jobId;
    cancelInstalls.current.add(version.key);
    stopInstallWait(version.key);
    setInstalling((current) => { const next = { ...current }; delete next[version.key]; return next; });
    delete installPolls.current[version.key];
    if (!jobId) return;
    try {
      await cancelNativeOperation(jobId);
      toast(`${version.label} install cancelled.`, 'info');
      await refreshAfterNativeChange();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The install could not be cancelled.', 'danger');
    }
  };

  const unload = async (model: ModelInfo) => {
    if (unloading || loading) return;
    if (!hostLive) {
      // Demo fallback: no host to unload from, so just mark it unloaded locally.
      setModels((rows) => rows.map((row) => (row.id === model.id ? { ...row, loaded: false, tps: 0, instanceId: undefined } : row)));
      toast(`${model.name} unloaded (demo).`, 'success');
      return;
    }
    if (!model.instanceId) {
      toast('This model is not loaded in a native instance that can be unloaded here.', 'warn');
      return;
    }
    setUnloading(model.id);
    try {
      await unloadNativeInstance(model.instanceId);
      toast(`${model.name} unloaded.`, 'success');
      const [library, native] = await Promise.all([listModels(), nativeState()]);
      setModels(mapModels(library, native, telemetry.decodeTps));
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The model could not be unloaded.', 'danger');
    } finally {
      setUnloading(null);
    }
  };

  const generations = buildGenerations(nativeFromState, decodeRef.current, hostLive ? undefined : DEMO_MODELS);
  // The Qwen4 local pack is not a Control family. When Control reports other
  // generations but no qwen4 one, add an empty tab so the sidecar card stays
  // reachable. Never duplicate a generation Control already provided.
  const shownGenerations: ModelGeneration[] = qwen4?.present && !generations.some((g) => g.id === 'qwen4')
    ? [{ id: 'qwen4', label: 'Qwen4', versions: [] }, ...generations]
    : generations;
  const activeGeneration = shownGenerations.find((g) => g.id === selectedGeneration) ?? shownGenerations[0] ?? null;
  const activeGenerationId = activeGeneration?.id ?? selectedGeneration;
  const showQwen4LocalPack = activeGenerationId === 'qwen4' && Boolean(qwen4?.present);

  return (
    <div className="screen models">
      <header className="hero">
        <div className="hero__text">
          <span className="eyebrow">Library</span>
          <h1>Models that fit this Mac.</h1>
          <p>{hostLive ? 'The App Host library, the same models and settings the terminal uses.' : 'The host is offline, so this is the built-in example library.'}</p>
        </div>
        <div className="hero__actions">
          <Badge tone={hostLive ? 'accent' : 'muted'} dot>{hostLive ? 'App Host' : 'demo library'}</Badge>
          <Button variant="secondary" icon="folder" onClick={() => toast(hostLive ? 'Import a GGUF from the terminal or the classic Models screen.' : 'Import needs the App Host.', 'info')}>Import GGUF</Button>
          <Button variant="primary" icon="stats" onClick={() => toast(`${telemetry.model} is serving ${fmt(telemetry.decodeTps, 1)} tok/s.`, 'info')}>Open Stats</Button>
        </div>
      </header>

      <div className="model-categories">
        <div className="generation-tabs" role="tablist" aria-label="Model generations">
          {shownGenerations.map((g) => (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={activeGenerationId === g.id}
              className={`generation-tab${activeGenerationId === g.id ? ' is-active' : ''}`}
              data-generation={g.id}
              onClick={() => setSelectedGeneration(g.id)}
            >
              {g.label}
            </button>
          ))}
        </div>
        <p className="fine">{activeGeneration ? `${activeGeneration.label} versions available or installed on this Mac.` : 'No model generations to show yet.'}</p>
      </div>

      <div className="models-grid">
        <div className="models-list">
          {hostLive && folders ? (
            <Card className="storage-card">
              <CardHead title="Model storage" hint="Move the whole model library between The Strats and Strata" icon={<Icon name="folder" size={18} />} />
              <p className="fine">Current folder: <code>{folders.current ?? 'not reported yet'}</code></p>
              <div className="model-card__actions">
                <Button
                  variant="secondary"
                  size="sm"
                  icon="folder"
                  disabled={folderBusy || folders.current === folders.strats}
                  loading={folderBusy && folderSummary !== ''}
                  onClick={() => void prepareFolderMove(folders.strats)}
                >Move to The Strats</Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="folder"
                  disabled={folderBusy || folders.current === folders.strata}
                  loading={folderBusy && folderSummary !== ''}
                  onClick={() => void prepareFolderMove(folders.strata)}
                >Move back to Strata</Button>
              </div>
              {folderSummary ? <p className="fine" role="status">{folderSummary}</p> : null}
            </Card>
          ) : null}

          {showQwen4LocalPack ? (
            <Card className={`model-card local-pack-card ${qwen4?.running ? 'is-loaded' : ''}`.trim()}>
              <div className="model-card__head">
                <div className="model-card__mark"><Icon name="chip" size={22} /></div>
                <div className="model-card__title">
                  <h2>Qwen4-35B-A3B</h2>
                  <p>Custom q4_lite engine · {qwen4?.quant === 'q4k' ? 'UD-Q4_K_XL' : 'UD-Q2_K_XL'} · 27.7 GB</p>
                </div>
                {qwen4?.running ? <Badge tone="accent" dot>running</Badge> : <Badge tone="neutral">not running</Badge>}
              </div>
              <p className="model-card__note">Not a Control model — it runs through the standalone Metal engine against the local pack, streaming experts from SSD (about 20 tok/s on varied text, 47 tok/s on predictable text at 32k on this Mac). Launch starts it from here and Stop ends it; once it is running, Chat answers through it automatically.</p>
              <div className="model-card__stats">
                <div><span>Context</span><strong>{qwen4?.running?.contextMax ? tok(qwen4.running.contextMax) : `${tok(qwen4Context)} run`}</strong></div>
                <div><span>Decode</span><strong>{qwen4?.running ? `${fmt(telemetry.decodeTps, 1)} tok/s` : 'not running'}</strong></div>
                <div><span>Engine</span><strong>{qwen4?.engine ? 'q4_lite found' : 'engine missing'}</strong></div>
              </div>
              {qwen4?.running ? null : (
                <>
                  <Segmented
                    ariaLabel="Qwen4 launch variant"
                    value={qwen4Variant}
                    onChange={setQwen4Variant}
                    options={[
                      { value: 'a', label: 'A · experts copy' },
                      { value: 'control', label: 'Control · legacy' },
                      { value: 'b', label: 'B · F16 legacy' },
                    ]}
                  />
                  <p className="small muted">
                    {qwen4Variant === 'a'
                      ? 'Default: reads the packed experts sidecar next to the GGUF. Same tokens, fewer scattered reads.'
                      : qwen4Variant === 'control'
                        ? 'Legacy: plain GGUF reads, no experts copy. Kept for comparison.'
                        : 'Legacy: F16 rough math. Identical tokens on short tasks; drifts on long ones.'}
                  </p>
                  <Segmented
                    ariaLabel="Qwen4 launch context"
                    value={String(qwen4Context)}
                    onChange={(value) => setQwen4Context(Number(value) as Qwen4Context)}
                    wrap
                    options={[
                      { value: '32768', label: '32k' },
                      { value: '65536', label: '64k' },
                      { value: '131072', label: '128k' },
                      { value: '262144', label: '256k' },
                      { value: '524288', label: '512k ⚠' },
                      { value: '1048576', label: '1M ⚠' },
                    ]}
                  />
                  {riskyContext ? (
                    <p className="notice notice--warn" role="status">
                      <strong>{riskyContext.label}.</strong> {riskyContext.detail}{' '}
                      The model supports this size, but this 16 GB Mac does not have the memory to run it comfortably.
                      You will be asked to confirm before launch.
                    </p>
                  ) : (
                    <p className="small muted">
                      {qwen4Context >= 262144
                        ? '256k launches with spec 2 (the model supports up to 1M). The KV cache is big at this size — expect slower decode and high memory use.'
                        : qwen4Context > 32768
                          ? 'Long context launches with spec 2 — measured +9% at 50k tokens (11.4 vs 10.48 tok/s); heavier footprint, expect roughly 11 tok/s there.'
                          : '32k uses spec 6 + MTP with a 0.4 draft gate — 21.4 tok/s fresh, 19.7 tok/s with 10k loaded (measured).'}
                    </p>
                  )}
                </>
              )}
              <div className="model-card__actions">
                {qwen4?.running ? (
                  <Button variant="ghost" size="sm" icon="stop" loading={stoppingQwen4} onClick={() => void stopQwen4Engine()}>Stop engine</Button>
                ) : (
                  <Button variant="primary" size="sm" icon="play" loading={launchingQwen4} onClick={requestQwen4Launch}>Launch Qwen4</Button>
                )}
                <Button variant="ghost" size="sm" icon="copy" onClick={() => void copyQwen4Command()}>Copy run command</Button>
              </div>
            </Card>
          ) : null}

          {hostLive && !activeGeneration && shownGenerations.length === 0 ? (
            <Card>
              <CardHead title="No models to show" hint="The App Host answered, but the library read came back empty" icon={<Icon name="chip" size={18} />} />
              <p className="fine">Control may still be starting, or the read timed out while a model loads. Nothing here is demo data — retry when it settles.</p>
              <div className="model-card__actions">
                <Button variant="secondary" size="sm" icon="refresh" onClick={() => void fetchModels()}>Retry</Button>
              </div>
            </Card>
          ) : null}

          {activeGeneration && activeGeneration.versions.length > 0 ? (
            <Card className="model-card">
              <CardHead
                title={<span className="generation-title">{activeGeneration.label}</span>}
                hint={`${activeGeneration.versions.length} version${activeGeneration.versions.length === 1 ? '' : 's'} · pick one to install or use`}
                icon={<Icon name="models" size={18} />}
              />
              <p className="fine">Versions come from the trusted Control catalog. Installed versions can be used now; missing versions can be downloaded from Hugging Face through Control.</p>
              <div className="version-list">
                {activeGeneration.versions.map((version) => {
                  const job = version.job;
                  const localInstall = installing[version.key];
                  const active = localInstall != null || job?.state === 'running' || job?.state === 'queued' || job?.state === 'installing';
                  const failed = job?.state === 'error';
                  const localSummary = localInstall?.summary ?? job?.summary;
                  const status = active
                    ? (localSummary || 'Working…')
                    : failed
                      ? (job?.error || job?.summary || 'Failed')
                      : version.installed
                        ? (version.ready ? 'Installed and ready' : 'Installed')
                        : version.needsNewerEngine
                          ? 'Needs newer engine'
                          : 'Not installed';
                  const actionLabel = active ? 'Installing…' : version.installed ? 'Use now' : 'Install';
                  const disabled = active || !hostLive;
                  return (
                    <div key={version.key} className={`version-card${version.installed ? ' is-installed' : ''}${active ? ' is-busy' : ''}`.trim()}>
                      <div className="version-card__main">
                        <div className="version-card__title-row">
                          <strong className="version-card__name">{version.label}</strong>
                          <span className="version-card__source">{version.source}</span>
                          <Badge tone={version.installed ? 'accent' : version.fit === 'too-big' ? 'warn' : 'neutral'}>
                            {version.installed ? 'installed' : fitLabel(version.fit)}
                          </Badge>
                        </div>
                        <p className="version-card__about">{version.about || `${version.familyTitle || version.generationLabel} version`}</p>
                        <div className="version-card__meta">
                          <span>{version.downloadGb ? `${version.downloadGb.toFixed(1)} GB` : 'size unknown'}</span>
                          <span className={`version-card__state${failed ? ' is-error' : ''}`}>{status}</span>
                        </div>
                      </div>
                      <div className="version-card__actions">
                        {version.installed ? (
                          <>
                            <Button variant="primary" size="sm" icon="play" disabled={disabled || loading === version.id} loading={loading === version.id} onClick={() => void useVersion(version, { afterInstall: false })}>Use now</Button>
                            <Button variant="ghost" size="sm" icon="sparkles" disabled={tuneBusy} onClick={() => { setTuneNote(''); setTuneJobId(null); setTuneFor({ id: version.model || version.id, label: version.label }); }}>Fine tune</Button>
                            {version.instanceId ? <Button variant="ghost" size="sm" loading={unloading === version.id} onClick={() => void unload({ id: version.id, name: version.label, family: version.generationLabel, quant: version.model, sizeGb: version.downloadGb, context: 32768, tps: 0, loaded: true, instanceId: version.instanceId, installed: true, fit: version.fit, note: version.about } as ModelInfo)}>Unload</Button> : null}
                          </>
                        ) : (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={active ? undefined : 'download'}
                              disabled={disabled || version.needsNewerEngine}
                              loading={active}
                              onClick={() => void installVersion(version)}
                            >{version.needsNewerEngine ? 'Needs newer engine' : actionLabel}</Button>
                            {localInstall?.jobId ? <Button variant="ghost" size="sm" onClick={() => void cancelInstall(version)}>Cancel</Button> : null}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}
        </div>

        <div className="models-side">
          <Card>
            <CardHead title="Memory fit" hint="Will this context fit inside the cap?" icon={<Icon name="memory" size={18} />} />
            <MachineModeControl onGuardState={setGuard} />
            {guard ? (
              <p className="fine">
                Swap {guard.swapUsedMb != null ? `${fmt(guard.swapUsedMb / 1024, 1)} GB` : '—'}
                {' · '}Power {guard.powerW != null ? `${fmt(guard.powerW, 0)} W` : 'not reported'}
                {' · '}Effective cap {fmt(guard.effectiveCapGb, 1)} GB
                {guard.reducedGb > 0 ? ` (backed down ${fmt(guard.reducedGb, 1)} GB: ${guard.reason ?? 'guard'})` : ''}
              </p>
            ) : null}
            <Field label="Context" hint="KV grows with the context. The arena needs at least 1 GB.">
              <Select ariaLabel="Context size" value={context} onChange={setContext} options={contexts} />
            </Field>
            <div className={`fitbox fitbox--${fitState}`}>
              <div className="fitbox__head">
                <strong>{fitTitle}</strong>
                <Badge tone={fitTone}>{fmt(needed, 1)} / {fmt(capForFit, 1)} GB</Badge>
              </div>
              <Progress value={fitRatio * 100} tone={fitTone} label="Planned memory" />
              {guard != null && guard.effectiveCapGb < settings.capGb ? (
                <p className="fine">The machine guard has backed the effective cap down to {fmt(guard.effectiveCapGb, 1)} GB (swap/power).</p>
              ) : null}
              <div className="fitbox__rows">
                <span>Weights <strong>{fmt(baseGb, 1)} GB</strong></span>
                <span>KV <strong>{fmt(kvGb, 1)} GB</strong></span>
                <span>Arena <strong>{fmt(arenaGb, 1)} GB</strong></span>
              </div>
            </div>
            <p className="fine">Experts stream from the SSD on demand, so total weights are not the working set — models that look too big by weights alone still run well here. These numbers are a guide, not a hard wall.</p>
          </Card>

          <Card>
            <CardHead title="The loaded plan" hint="What the engine is doing now" icon={<Icon name="gauge" size={18} />} />
            <div className="kv">
              <div><span>Model</span><strong>{modelDisplayName(telemetry.model)}</strong></div>
              <div><span>Context</span><strong>{tok(telemetry.contextMax)}</strong></div>
              <div><span>Decode</span><strong>{fmt(telemetry.decodeTps, 1)} tok/s</strong></div>
              <div><span>Memory</span><strong>{fmt(telemetry.memoryUsedGb, 1)} GB</strong></div>
              <div><span>Cap</span><strong>{fmt(telemetry.memoryCapGb, 1)} GB</strong></div>
            </div>
          </Card>
        </div>
      </div>

      <Card className="memory-selector-card">
        <CardHead title="Memory selector" hint="The process cap the next model load will plan against" icon={<Icon name="memory" size={18} />} />
        <CapControl />
      </Card>

      <Modal
        open={folderMoveTarget != null}
        tone="warn"
        title="Move the model library?"
        onClose={() => { if (!folderBusy) { setFolderMoveTarget(null); setFolderPlan(null); } }}
        actions={(
          <>
            <Button variant="ghost" onClick={() => { setFolderMoveTarget(null); setFolderPlan(null); }}>Cancel</Button>
            <Button variant="danger" icon="folder" onClick={() => void startFolderMove()}>Move models</Button>
          </>
        )}
      >
        <p>Move the whole model library to <code>{folderMoveTarget}</code>?</p>
        <p className="fine">
          {folderPlan?.models?.length
            ? `${folderPlan.models.length} model group${folderPlan.models.length === 1 ? '' : 's'} (${fmt(folderPlan.models.reduce((sum, model) => sum + (model.bytes ?? 0), 0) / 1e9, 1)} GB). `
            : ''}
          Running models are stopped first. Files are moved, not copied. Qwen4 packs, profiles and settings follow the library.
        </p>
      </Modal>

      <Modal
        open={confirmRiskyLaunch && riskyContext != null}
        tone="warn"
        title={riskyContext?.label ?? 'Launch warning'}
        onClose={() => setConfirmRiskyLaunch(false)}
        actions={(
          <>
            <Button variant="ghost" onClick={() => setConfirmRiskyLaunch(false)}>Cancel</Button>
            <Button variant="danger" icon="alert" onClick={() => void launchQwen4Engine()}>Launch anyway</Button>
          </>
        )}
      >
        <p>{riskyContext?.detail}</p>
        <p className="fine">
          {tok(qwen4Context)} context · int8 KV about {fmt(riskyContext?.kvGb ?? 0, 1)} GB before weights and arena.
          {' '}Swap pressure on this machine is the risk we care about most; if the engine is killed, nothing is damaged.
        </p>
      </Modal>
      <Modal
        open={Boolean(tuneFor)}
        title={tuneFor ? `Fine tune ${tuneFor.label}` : 'Fine tune'}
        onClose={() => { if (!tuneJobId) { setTuneFor(null); } }}
        actions={(
          <>
            <Button variant="ghost" onClick={() => { setTuneFor(null); setTuneJobId(null); }} disabled={Boolean(tuneJobId)}>Close</Button>
            <Button variant="primary" icon="sparkles" loading={tuneBusy} disabled={Boolean(tuneJobId)} onClick={() => void startTune()}>Start fine tune</Button>
          </>
        )}
      >
        <p className="fine">Finds the fastest settings for this GGUF model on this Mac and saves them as a tuning. Keep the Mac quiet while it measures. MLX files are not run by this engine, so they cannot be tuned here.</p>
        <div className="row-actions">
          <Segmented<NonNullable<FineTuneOptions['mode']>>
            ariaLabel="Fine tune mode"
            value={tuneOpts.mode ?? 'quick'}
            onChange={(mode) => setTuneOpts((o) => ({ ...o, mode }))}
            options={[{ value: 'quick', label: 'Quick' }, { value: 'thorough', label: 'Thorough' }]}
          />
          <Segmented<NonNullable<FineTuneOptions['goal']>>
            ariaLabel="Fine tune goal"
            value={tuneOpts.goal ?? 'speed'}
            onChange={(goal) => setTuneOpts((o) => ({ ...o, goal }))}
            options={[{ value: 'speed', label: 'Speed' }, { value: 'room', label: 'Leave RAM free' }]}
          />
          <Segmented<NonNullable<FineTuneOptions['use']>>
            ariaLabel="Fine tune use"
            value={tuneOpts.use ?? 'chat'}
            onChange={(use) => setTuneOpts((o) => ({ ...o, use }))}
            options={[{ value: 'chat', label: 'Chat' }, { value: 'coding', label: 'Coding' }]}
          />
        </div>
        {tuneNote ? <p className="fine">{tuneNote}</p> : null}
      </Modal>
    </div>
  );
}
