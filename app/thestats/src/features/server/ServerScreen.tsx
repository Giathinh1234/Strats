import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../core/store';
import { fetchHarness, type HarnessInfo } from '../../core/host/harness';
import { loadNativeModel } from '../../core/host/models';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card, CardHead } from '../../ui/Card';
import { Icon } from '../../ui/Icon';

export function ServerScreen() {
  const { toast } = useApp();
  const [info, setInfo] = useState<HarnessInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setInfo(await fetchHarness());
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied.`, 'success');
    } catch {
      toast(`${label}: ${text}`, 'info');
    }
  };

  const load = async (model: string) => {
    setBusy(model);
    try {
      await loadNativeModel(model);
      toast(`Loading ${model}… the model list refreshes when it is ready.`, 'success');
      await refresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not start loading the model.', 'danger');
    } finally {
      setBusy(null);
    }
  };

  const modelCount = info?.models.length ?? 0;
  const loadedCount = info?.models.filter((model) => model.loaded).length ?? 0;
  const defaultModel = info?.models.find((model) => model.loaded)?.id ?? info?.models[0]?.id ?? 'q2_0';
  const hostOnly = info?.hostOnly?.enabled === true;

  return (
    <div className="screen server">
      <header className="hero">
        <div className="hero__text">
          <span className="eyebrow">Local API</span>
          <h1>One lightweight server, running in the background.</h1>
          <p>{hostOnly
            ? 'The web host and MCP endpoint are running in host-only mode. Model loading and inference are disabled until an engine backend exists for this system.'
            : "The Strats host serves OpenAI-compatible chat and an MCP endpoint from the app's own background process. No model is loaded until a client calls one."}</p>
        </div>
      </header>

      <div className="settings-grid">
        {hostOnly ? (
          <Card className="storage-card">
            <CardHead
              title="Host-only mode"
              hint={info?.hostOnly?.kind === 'asahi-linux' ? 'Apple Silicon Linux (Asahi)' : info?.hostOnly?.kind}
              icon={<Icon name="layers" size={18} />}
              action={<Badge tone="warn" dot>inference off</Badge>}
            />
            <p className="fine"><strong>{info?.hostOnly?.reason}</strong></p>
            <p className="fine">{info?.hostOnly?.detail}</p>
            <p className="fine">
              {typeof info?.hostOnly?.reportedVramGb === 'number' && info.hostOnly.reportedVramGb > 0
                ? `Linux/DRM reports ${info.hostOnly.reportedVramGb} GB of GPU/VRAM memory. It is system-RAM-backed on Apple Silicon: the same physical memory pool, not extra VRAM.`
                : 'If Linux reports GPU/VRAM memory, the host labels it as system-RAM-backed DRM/GEM memory rather than extra dedicated VRAM.'}
            </p>
          </Card>
        ) : null}
        <Card className="storage-card">
          <CardHead
            title="Server"
            hint={loading ? 'Checking…' : info ? 'Running with the app' : 'Host not reachable'}
            icon={<Icon name="layers" size={18} />}
            action={<Badge tone={info ? 'accent' : 'muted'} dot>{info ? 'running' : 'offline'}</Badge>}
          />
          {info ? (
            <>
              <p className="fine"><strong>OpenAI-compatible:</strong> {info.baseUrl}</p>
              <div className="row-actions">
                <Button variant="secondary" icon="copy" onClick={() => void copy('API address', info.baseUrl)}>Copy API URL</Button>
                <Button variant="secondary" icon="copy" onClick={() => void copy('MCP address', info.mcpUrl)}>Copy MCP URL</Button>
                <Button variant="ghost" icon="refresh" loading={loading} onClick={() => void refresh()}>Refresh</Button>
              </div>
              <p className="fine"><strong>MCP endpoint:</strong> {info.mcpUrl}</p>
              <p className="fine">{info.note}</p>
              <div className="row-actions">
                {hostOnly
                  ? <Badge tone="warn">inference disabled</Badge>
                  : <Badge tone={info.autoStart ? 'accent' : 'muted'}>auto-load on call</Badge>}
                <Badge tone={hostOnly ? 'muted' : info.tools ? 'accent' : 'muted'}>{hostOnly ? 'MCP status tools' : 'tools forwarded'}</Badge>
                <Badge tone="neutral">{info.apiKeyRequired ? 'API key required' : 'no API key on localhost'}</Badge>
              </div>
            </>
          ) : (
            <>
              <p className="fine">The background server is not answering right now. It starts with The Strats desktop app.</p>
              <div className="row-actions"><Button variant="secondary" icon="refresh" loading={loading} onClick={() => void refresh()}>Try again</Button></div>
            </>
          )}
        </Card>

        <Card>
          <CardHead
            title="Models"
            hint={hostOnly ? 'Inference is disabled on this system' : 'Called models load automatically'}
            icon={<Icon name="models" size={18} />}
            action={<Badge tone="neutral">{loadedCount} loaded · {modelCount} available</Badge>}
          />
          {info?.models?.length ? (
            <div className="server-models">
              {info.models.map((model) => (
                <div key={model.id} className="server-model" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: '1px solid color-mix(in srgb, currentColor 8%, transparent)' }}>
                  <div>
                    <strong>{model.label}</strong>
                    <div className="fine">{model.id}{model.context ? ` · ${Math.round(model.context / 1024)}k context` : ''}</div>
                  </div>
                  <div className="row-actions" style={{ margin: 0 }}>
                    <Badge tone={model.loaded ? 'accent' : model.status === 'unavailable' ? 'warn' : 'neutral'} dot>{model.status}</Badge>
                    {!model.loaded && model.status !== 'unavailable' ? (
                      <Button variant="secondary" size="sm" loading={busy === model.id} disabled={busy !== null} onClick={() => void load(model.id)}>Load</Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="fine">{hostOnly
              ? 'No models can be listed or loaded while the host is in host-only mode.'
              : 'No installed models are listed yet. Prepare one on the Models tab first.'}</p>
          )}
        </Card>

        <Card>
          <CardHead title="Hermes" hint="Paste into ~/.hermes/config.yaml" icon={<Icon name="command" size={18} />} />
          <pre className="fine" style={{ whiteSpace: 'pre-wrap', overflowX: 'auto' }}>{`model:
  base_url: ${info?.baseUrl ?? 'http://127.0.0.1:47837/v1'}
  default: ${defaultModel}
  provider: custom
mcp_servers:
  strats:
    url: ${info?.mcpUrl ?? 'http://127.0.0.1:47837/mcp'}
    enabled: true`}</pre>
          <p className="fine">{hostOnly
            ? 'Hermes can connect to the MCP endpoint now; model calls will stay unavailable until an inference engine exists for this system.'
            : 'Hermes uses The Strats as its model server and calls its tools over MCP.'}</p>
          <div className="row-actions">
            <Button variant="secondary" icon="copy" disabled={!info} onClick={() => void copy('Hermes config', `model:\n  base_url: ${info?.baseUrl}\n  default: ${defaultModel}\n  provider: custom\nmcp_servers:\n  strats:\n    url: ${info?.mcpUrl}\n    enabled: true`)}>Copy Hermes snippet</Button>
          </div>
        </Card>

        <Card>
          <CardHead title="Other clients" hint="OpenAI-compatible tools" icon={<Icon name="external" size={18} />} />
          <p className="fine">{hostOnly
            ? 'OpenAI-compatible clients can reach the API address, but chat requests are refused with a host-only message until an engine backend exists.'
            : <>Point any OpenAI-compatible client at <strong>{info?.baseUrl ?? 'http://127.0.0.1:47837/v1'}</strong> with model <strong>{defaultModel}</strong>. Tool definitions are forwarded to the engine.</>}</p>
          <pre className="fine" style={{ whiteSpace: 'pre-wrap', overflowX: 'auto' }}>{`curl ${info?.baseUrl ?? 'http://127.0.0.1:47837/v1'}/models
curl ${info?.baseUrl ?? 'http://127.0.0.1:47837/v1'}/chat/completions \\
  -H 'content-type: application/json' \\
  -d '{"model":"${defaultModel}","messages":[{"role":"user","content":"Hello"}]}'`}</pre>
        </Card>
      </div>
    </div>
  );
}
