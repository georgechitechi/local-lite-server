import { useEffect, useRef, useState } from 'react';
import { Radio, RefreshCw, Camera } from 'lucide-react';
import { apiFetch, getActiveProject, type StatsPayload } from '../api';

export function Lenses({
  stats,
  token,
}: {
  stats: StatsPayload;
  token: string;
}) {
  const [lens, setLens] = useState(stats.lenses[0] ?? '');
  const [since, setSince] = useState('0');
  const [argsText, setArgsText] = useState('{}');
  const [output, setOutput] = useState(
    'Select a lens and click Pull Deltas, Snapshot, or Stream via /ws.',
  );
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const [sseLog, setSseLog] = useState<string>('Disconnected.');
  const [sseActive, setSseActive] = useState(false);
  const sseRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!lens && stats.lenses.length > 0) setLens(stats.lenses[0]);
  }, [lens, stats.lenses]);

  useEffect(() => {
    return () => {
      wsRef.current?.close();
      sseRef.current?.close();
    };
  }, []);

  const toggleSse = () => {
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
      setSseActive(false);
      return;
    }
    const proj = getActiveProject();
    const qs = `token=${encodeURIComponent(token.trim())}${proj ? `&project=${encodeURIComponent(proj)}` : ''}`;
    const es = new EventSource(`/sync/events?${qs}`);
    sseRef.current = es;
    setSseActive(true);
    setSseLog('Listening on /sync/events...');
    es.onmessage = (ev) => {
      setSseLog((prev) => `${new Date().toLocaleTimeString()} ${ev.data}\n${prev}`.slice(0, 6000));
    };
    es.onerror = () => {
      setSseLog((prev) => `[SSE reconnecting/closed]\n${prev}`.slice(0, 6000));
    };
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
      return;
    }
    if (!lens) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const proj = getActiveProject();
    const qs = `token=${encodeURIComponent(token.trim())}${proj ? `&project=${encodeURIComponent(proj)}` : ''}`;
    const ws = new WebSocket(`${proto}//${window.location.host}/ws?${qs}`);
    wsRef.current = ws;
    setWsConnected(true);
    setOutput('Connecting to /ws...');

    ws.onopen = () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(argsText || '{}');
      } catch {
        parsed = {};
      }
      ws.send(
        JSON.stringify({
          type: 'subscribeLens',
          id: 'dash-lens',
          lens,
          since: Number(since || 0),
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
  };

  return (
    <div className="card">
      <div className="card-title">Sync Lens Explorer &amp; WebSocket Stream</div>
      <div className="row">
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
        <input
          className="input"
          type="number"
          style={{ width: 110 }}
          value={since}
          onChange={(e) => setSince(e.target.value)}
          placeholder="since"
        />
        <button className="btn btn-primary" onClick={pullDeltas}>
          <RefreshCw size={14} /> Pull Deltas
        </button>
        <button className="btn" onClick={fetchSnapshot}>
          <Camera size={14} /> Snapshot
        </button>
        <button
          className={`btn ${wsConnected ? 'btn-danger' : ''}`}
          onClick={toggleWs}
        >
          <Radio size={14} /> {wsConnected ? 'Disconnect WS' : 'Stream via /ws'}
        </button>
      </div>
      <textarea
        className="textarea"
        rows={3}
        value={argsText}
        onChange={(e) => setArgsText(e.target.value)}
      />
      <pre className="code">{output}</pre>

      <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <div className="card-title" style={{ margin: 0 }}>
            Live Sync Event Inspector (/sync/events SSE)
          </div>
          <div className="row" style={{ gap: 10 }}>
            <span className="kpi-sub">
              WS Clients: <strong>{stats.ws.connectedClients}</strong> · Rooms:{' '}
              <strong>{stats.ws.presenceRooms}</strong> ({stats.ws.presenceMembers} members)
            </span>
            <button
              className={`btn btn-sm ${sseActive ? 'btn-danger' : 'btn-primary'}`}
              onClick={toggleSse}
            >
              <Radio size={13} /> {sseActive ? 'Disconnect SSE' : 'Connect /sync/events'}
            </button>
          </div>
        </div>
        <pre className="code">{sseLog}</pre>
      </div>
    </div>
  );
}
