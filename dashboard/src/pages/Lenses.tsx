import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Copy, Layers, Radio, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch, getActiveProject, type StatsPayload } from '../api';
import { PageCard } from '../components/PageCard';

const STORAGE_KEY = 'lls_lenses_state';

interface PersistedLensesState {
  lens?: string;
  since?: string;
  argsText?: string;
  output?: string;
  sseLog?: string;
  wsAuto?: boolean;
  sseAuto?: boolean;
}

function loadState(): PersistedLensesState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PersistedLensesState) : {};
  } catch {
    return {};
  }
}

export function Lenses({
  stats,
  token,
}: {
  stats: StatsPayload;
  token: string;
}) {
  const [initial] = useState<PersistedLensesState>(loadState);
  const [lens, setLens] = useState(initial.lens || stats.lenses[0] || '');
  const [since, setSince] = useState(initial.since ?? '0');
  const [argsText, setArgsText] = useState(initial.argsText ?? '{}');
  const [output, setOutput] = useState(
    initial.output ?? 'Select a lens and click Pull Deltas, Snapshot, or Stream via /ws.',
  );
  const [wsConnected, setWsConnected] = useState(false);
  const [wsAuto, setWsAuto] = useState(Boolean(initial.wsAuto));
  const wsRef = useRef<WebSocket | null>(null);
  const [sseLog, setSseLog] = useState<string>(initial.sseLog ?? 'Disconnected.');
  const [sseActive, setSseActive] = useState(false);
  const [sseAuto, setSseAuto] = useState(Boolean(initial.sseAuto));
  const sseRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!lens && stats.lenses.length > 0) setLens(stats.lenses[0]);
  }, [lens, stats.lenses]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          lens,
          since,
          argsText,
          output,
          sseLog,
          wsAuto,
          sseAuto,
        }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [lens, since, argsText, output, sseLog, wsAuto, sseAuto]);

  const buildStreamQs = useCallback(() => {
    const proj = getActiveProject();
    const params = new URLSearchParams();
    if (token.trim()) params.set('token', token.trim());
    if (proj) params.set('project', proj);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }, [token]);

  const connectSse = useCallback(() => {
    if (sseRef.current) return;
    const es = new EventSource(`/sync/events${buildStreamQs()}`);
    sseRef.current = es;
    setSseActive(true);
    setSseLog((prev) =>
      prev === 'Disconnected.' || prev === 'Cleared.'
        ? 'Listening on /sync/events...'
        : `Listening on /sync/events...\n${prev}`.slice(0, 6000),
    );
    es.onmessage = (ev) => {
      setSseLog((prev) => `${new Date().toLocaleTimeString()} ${ev.data}\n${prev}`.slice(0, 6000));
    };
    es.onerror = () => {
      setSseLog((prev) => `[SSE reconnecting/closed]\n${prev}`.slice(0, 6000));
    };
  }, [buildStreamQs]);

  const connectWs = useCallback(
    (targetLens: string, targetSince: string, targetArgs: string) => {
      if (!targetLens || wsRef.current) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws${buildStreamQs()}`);
      wsRef.current = ws;
      setWsConnected(true);
      setOutput((prev) =>
        prev.startsWith('Select a lens') ? 'Connecting to /ws...' : prev,
      );

      ws.onopen = () => {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(targetArgs || '{}');
        } catch {
          parsed = {};
        }
        ws.send(
          JSON.stringify({
            type: 'subscribeLens',
            id: 'dash-lens',
            lens: targetLens,
            since: Number(targetSince || 0),
            args: parsed,
          }),
        );
      };
      ws.onmessage = (ev) => {
        setOutput((prev) => `${ev.data}\n\n${prev}`.slice(0, 6000));
      };
      ws.onclose = () => {
        wsRef.current = null;
        setWsConnected(false);
      };
    },
    [buildStreamQs],
  );

  useEffect(() => {
    if (initial.sseAuto) connectSse();
    if (initial.wsAuto && (initial.lens || stats.lenses[0])) {
      connectWs(
        initial.lens || stats.lenses[0] || '',
        initial.since ?? '0',
        initial.argsText ?? '{}',
      );
    }
    return () => {
      wsRef.current?.close();
      wsRef.current = null;
      sseRef.current?.close();
      sseRef.current = null;
    };
    // Run once on mount to restore persisted stream connections
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSse = () => {
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
      setSseActive(false);
      setSseAuto(false);
      return;
    }
    setSseAuto(true);
    connectSse();
  };

  const pullDeltas = async () => {
    if (!lens) return;
    try {
      const res = await apiFetch(
        `/sync/lens/${encodeURIComponent(lens)}?since=${encodeURIComponent(since)}&args=${encodeURIComponent(argsText)}`,
        token,
      );
      setOutput(JSON.stringify(res, null, 2));
    } catch (e: any) {
      setOutput(e?.message || 'Pull failed');
    }
  };

  const fetchSnapshot = async () => {
    if (!lens) return;
    try {
      const res = await apiFetch(
        `/sync/snapshot/${encodeURIComponent(lens)}?format=json&args=${encodeURIComponent(argsText)}`,
        token,
      );
      setOutput(JSON.stringify(res, null, 2));
    } catch (e: any) {
      setOutput(e?.message || 'Snapshot failed');
    }
  };

  const toggleWs = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
      setWsConnected(false);
      setWsAuto(false);
      return;
    }
    if (!lens) return;
    setWsAuto(true);
    connectWs(lens, since, argsText);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PageCard
          title="Lens Query & Stream"
          subtitle="Query or stream /ws"
          icon={<Layers size={16} />}
          actions={
            <>
              <button className="btn btn-primary btn-sm" onClick={pullDeltas} disabled={!lens}>
                <RefreshCw size={14} /> Pull Deltas
              </button>
              <button className="btn btn-sm" onClick={fetchSnapshot} disabled={!lens}>
                <Camera size={14} /> Snapshot
              </button>
              <button
                className={`btn btn-sm ${wsConnected ? 'btn-danger' : ''}`}
                onClick={toggleWs}
                disabled={!lens && !wsConnected}
              >
                <Radio size={14} /> {wsConnected ? 'Disconnect WS' : 'Stream /ws'}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="grid gap-1.5 text-xs sm:col-span-2">
                <span className="text-[#8a9bb5]">Sync Lens</span>
                <select
                  className="select"
                  value={lens}
                  onChange={(e) => setLens(e.target.value)}
                >
                  {stats.lenses.length === 0 ? (
                    <option value="">No lenses registered</option>
                  ) : (
                    stats.lenses.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))
                  )}
                </select>
              </label>
              <label className="grid gap-1.5 text-xs">
                <span className="text-[#8a9bb5]">Since Checkpoint</span>
                <input
                  className="input font-mono"
                  type="number"
                  value={since}
                  onChange={(e) => setSince(e.target.value)}
                  placeholder="0"
                />
              </label>
            </div>

            <label className="grid gap-1.5 text-xs">
              <span className="text-[#8a9bb5]">Lens Arguments (JSON)</span>
              <textarea
                className="textarea"
                rows={6}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
              />
            </label>
          </div>
        </PageCard>

        <PageCard
          title="Lens Response"
          subtitle={wsConnected ? 'Streaming live frames from /ws' : 'Latest HTTP / WS payload'}
          icon={<Radio size={16} />}
          actions={
            <button
              className="btn btn-sm"
              onClick={() => void navigator.clipboard?.writeText(output)}
            >
              <Copy size={13} /> Copy
            </button>
          }
        >
          <pre className="code m-0 min-h-[225px] max-h-[360px]">{output}</pre>
        </PageCard>
      </div>

      <PageCard
        title="Live Sync Event Inspector (/sync/events SSE)"
        subtitle={`WS Clients: ${stats.ws.connectedClients} · Rooms: ${stats.ws.presenceRooms} (${stats.ws.presenceMembers} members)`}
        icon={<Radio size={16} />}
        actions={
          <>
            <button className="btn btn-sm" onClick={() => setSseLog('Cleared.')}>
              <Trash2 size={13} /> Clear
            </button>
            <button
              className={`btn btn-sm ${sseActive ? 'btn-danger' : 'btn-primary'}`}
              onClick={toggleSse}
            >
              <Radio size={13} /> {sseActive ? 'Disconnect SSE' : 'Connect /sync/events'}
            </button>
          </>
        }
      >
        <pre className="code m-0 max-h-[260px]">{sseLog}</pre>
      </PageCard>
    </div>
  );
}
