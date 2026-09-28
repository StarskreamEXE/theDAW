import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { VOID_KEYS } from './schema';
import { cleanVoidParams, resolveVoidRuntime, voidAssetBase } from './runtime';

export interface VoidPanelProps {
  params: Record<string, number>;
  display?: Record<string, number>;
  onChange: (next: Record<string, number>) => void;
  idPrefix: string;
  /** Explicit id is preferred in new callers. Existing panels include it in idPrefix. */
  entryId?: string;
  layout?: 'compact' | 'expanded';
  enabled?: boolean;
  onToggleEnabled?: () => void;
  headerExtra?: React.ReactNode;
}
function Surface(props: VoidPanelProps) {
  const frame = useRef<HTMLIFrameElement>(null), port = useRef<MessagePort | null>(null);
  const latest = useRef(props); latest.current = props;
  const shadow = useRef(props.params); shadow.current = props.params;
  const [height, setHeight] = useState(1400);
  const sendState = useCallback(() => port.current?.postMessage({ type: 'state', params: latest.current.params, display: latest.current.display ?? {} }), []);
  const connect = useCallback(() => {
    port.current?.close();
    const channel = new MessageChannel(); port.current = channel.port1;
    channel.port1.onmessage = ({ data: d }: MessageEvent) => {
      if (!d || typeof d !== 'object') return;
      const p = latest.current, rt = resolveVoidRuntime(p.entryId ?? p.idPrefix);
      if (d.type === 'ready') sendState();
      else if (d.type === 'change' && d.patch && typeof d.patch === 'object' && !Array.isArray(d.patch)) {
        const entries = Object.entries(d.patch);
        if (entries.length > VOID_KEYS.size || entries.some(([k, v]) => !VOID_KEYS.has(k) || typeof v !== 'number' || !Number.isFinite(v))) return;
        const next = { ...shadow.current, ...cleanVoidParams({ ...shadow.current, ...d.patch }) };
        shadow.current = next;
        p.onChange(next); // Existing host callback handles automation, persistence and the live push.
      } else if (d.type === 'midi' && Array.isArray(d.data) && d.data.length <= 3 && d.data.every((n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255)) {
        if (rt) rt.midi(d.data);
        else channel.port1.postMessage({ type: 'status', message: 'This effect has no active live rack instance. Start the host audio engine and enable the insert.' });
      } else if (d.type === 'panic') rt?.panic();
      else if (d.type === 'resume') {
        if (rt && 'resume' in rt.context) void (rt.context as AudioContext).resume().catch((e: Error) => channel.port1.postMessage({ type: 'status', message: e.message }));
        else channel.port1.postMessage({ type: 'status', message: 'Start playback in theDAW to create the live audio context.' });
      } else if (d.type === 'height' && Number.isFinite(d.height)) setHeight(Math.max(600, Math.min(4000, d.height + 2)));
    };
    channel.port1.start();
    frame.current?.contentWindow?.postMessage({ type: 'VOID_CONNECT' }, window.location.origin, [channel.port2]);
  }, [sendState]);
  useEffect(sendState, [props.params, props.display, sendState]);
  useEffect(() => {
    let previous: unknown = null, lastStatus = '';
    const timer = window.setInterval(() => {
      const p = latest.current, rt = resolveVoidRuntime(p.entryId ?? p.idPrefix);
      const status = rt?.error?.message ?? (rt ? 'NATIVE RACK CONNECTED' : 'WAITING FOR LIVE RACK — enable the effect and start theDAW audio');
      if (lastStatus !== status) { lastStatus = status; port.current?.postMessage({ type: 'status', message: status }); }
      if (rt?.telemetry && rt.telemetry !== previous) { previous = rt.telemetry; port.current?.postMessage({ type: 'telemetry', packet: rt.telemetry }); }
    }, 50);
    return () => {
      clearInterval(timer); port.current?.close(); port.current = null;
      const p = latest.current;
      // Release audition notes, but do not destroy DSP or erase the delay tail on UI close.
      resolveVoidRuntime(p.entryId ?? p.idPrefix)?.midi([0xb0, 123, 0]);
    };
  }, []);
  return <iframe ref={frame} title="VOID — patchable modulation processor" onLoad={connect}
    src={`${voidAssetBase}index.html?embedded=1`}
    allow="midi" sandbox="allow-scripts allow-same-origin allow-downloads allow-modals"
    style={{ display: 'block', width: '100%', minWidth: 640, height, border: 0, background: '#09080b', borderRadius: 20 }} />;
}
/** React adapter for theDAW's existing schema-driven effect panel. */
export function VoidPanel(props: VoidPanelProps) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => { if (!open) return; const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && e.target === document.body) close(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [open, close]);
  const buttonStyle: React.CSSProperties = { background: '#241a2d', color: '#dbc5ec', border: '1px solid #765887', borderRadius: 5, padding: '8px 12px', cursor: 'pointer', fontSize: 11 };
  const actions = <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 0' }}>
    <button type="button" style={buttonStyle} onClick={() => setOpen(true)}>OPEN VOID MODULE</button>
    {props.onToggleEnabled && <button type="button" style={buttonStyle} aria-pressed={!!props.enabled} onClick={props.onToggleEnabled}>{props.enabled ? 'BYPASS' : 'ENABLE'}</button>}
    {props.headerExtra}
  </div>;
  return <div data-void-panel={props.entryId ?? props.idPrefix}>
    {actions}
    {props.layout === 'expanded' && !open && <div style={{ overflow: 'auto', maxHeight: '78vh' }}><Surface {...props} /></div>}
    {open && createPortal(<div role="dialog" aria-modal="true" aria-label="VOID module" style={{ position: 'fixed', inset: 16, zIndex: 2147483000, background: '#09080bf5', border: '1px solid #6e527b', borderRadius: 14, padding: 12, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 10, color: '#cdb9dd' }}><span>VOID / GANTASMO</span><button type="button" style={buttonStyle} onClick={close}>CLOSE</button></div>
      <div style={{ flex: 1, overflow: 'auto' }}><Surface {...props} /></div>
    </div>, document.body)}
  </div>;
}
