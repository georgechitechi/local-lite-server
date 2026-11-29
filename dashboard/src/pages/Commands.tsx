import { useEffect, useState } from 'react';
import { Copy, KeyRound, Play, Terminal } from 'lucide-react';
import { apiFetch, type StatsPayload } from '../api';
import { PageCard } from '../components/PageCard';

export function Commands({
  stats,
  token,
}: {
  stats: StatsPayload;
  token: string;
}) {
  const [cmd, setCmd] = useState(stats.commands[0]?.name ?? '');
  const [idemKey, setIdemKey] = useState('');
  const [argsText, setArgsText] = useState('{}');
  const [output, setOutput] = useState('Command result will appear here.');
  const [status, setStatus] = useState<'idle' | 'running' | 'ok' | 'error'>('idle');
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [copiedOut, setCopiedOut] = useState(false);

  useEffect(() => {
    if (!cmd && stats.commands.length > 0) setCmd(stats.commands[0].name);
  }, [cmd, stats.commands]);

  const run = async () => {
    if (!cmd) return;
    setStatus('running');
    try {
      const args = JSON.parse(argsText || '{}');
      const res = await apiFetch(`/cmd/${cmd}`, token, {
        method: 'POST',
        headers: idemKey.trim() ? { 'Idempotency-Key': idemKey.trim() } : undefined,
        body: JSON.stringify({ args }),
      });
      setOutput(JSON.stringify(res, null, 2));
      setStatus('ok');
    } catch (e: any) {
      setOutput(e?.message || 'Command failed');
      setStatus('error');
    }
  };

  const copyCurl = () => {
    if (!cmd) return;
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(argsText || '{}');
    } catch {
      parsed = {};
    }
    const curl = `curl -X POST "${window.location.origin}/cmd/${cmd}" -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json"${idemKey.trim() ? ` -H "Idempotency-Key: ${idemKey.trim()}"` : ''} -d '${JSON.stringify({ args: parsed })}'`;
    void navigator.clipboard?.writeText(curl);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 1500);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PageCard
          title="Command Runner"
          subtitle="Execute transactional domain commands"
          icon={<Terminal size={16} />}
          actions={
            <>
              <button className="btn btn-sm" onClick={copyCurl} disabled={!cmd}>
                <Copy size={14} /> {copiedCurl ? 'Copied' : 'cURL'}
              </button>
              <button
                className="btn btn-primary btn-sm"
                onClick={run}
                disabled={!cmd || status === 'running'}
              >
                <Play size={14} /> {status === 'running' ? 'Running...' : 'Run Command'}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <label className="grid gap-1.5 text-xs">
              <span className="text-[#8a9bb5]">Command</span>
              <select
                className="select"
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
              >
                {stats.commands.length === 0 ? (
                  <option value="">No commands registered</option>
                ) : (
                  stats.commands.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({c.isolation})
                    </option>
                  ))
                )}
              </select>
            </label>

            <div className="grid gap-1.5 text-xs">
              <span className="text-[#8a9bb5]">Idempotency-Key (optional)</span>
              <div className="flex gap-2">
                <input
                  className="input min-w-0 flex-1 font-mono"
                  value={idemKey}
                  onChange={(e) => setIdemKey(e.target.value)}
                  placeholder="UUID or unique request key"
                />
                <button
                  type="button"
                  className="btn btn-sm shrink-0"
                  onClick={() => setIdemKey(crypto.randomUUID())}
                >
                  <KeyRound size={13} /> Generate
                </button>
              </div>
            </div>

            <label className="grid gap-1.5 text-xs">
              <span className="text-[#8a9bb5]">Arguments (JSON)</span>
              <textarea
                className="textarea"
                rows={8}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
              />
            </label>
          </div>
        </PageCard>

        <PageCard
          title="Execution Output"
          subtitle="JSON response or error payload"
          icon={<Play size={16} />}
          actions={
            <button
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(output);
                setCopiedOut(true);
                setTimeout(() => setCopiedOut(false), 1500);
              }}
            >
              <Copy size={13} /> {copiedOut ? 'Copied' : 'Copy'}
            </button>
          }
        >
          <pre className="code m-0 min-h-[270px] max-h-[420px]">{output}</pre>
        </PageCard>
    </div>
  );
}
