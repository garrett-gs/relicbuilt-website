"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Loader2, Mic, Send, Sparkles, Square } from "lucide-react";
import type { EstimateDiff } from "@/lib/estimate-diff";
import { cn } from "@/lib/utils";

const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);

type Msg = { role: "user" | "assistant"; content: string };

// Minimal typing for the browser's speech recognition (Chrome/Safari prefix it).
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void; stop: () => void;
}
type RecognitionCtor = new () => Recognition;
const noSubscribe = () => () => {};
function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/**
 * Ask Claude, open beside the numbers. Same chat as the drawer (same messages,
 * same /api/estimate-chat call); the host owns the state and the saving.
 */
export default function ClaudeEstimatePanel({
  messages, input, onInput, loading, onSend, diff, onApply, onDiscard, endRef,
}: {
  messages: Msg[];
  input: string;
  onInput: (v: string) => void;
  loading: boolean;
  onSend: () => void;
  /** What applying Claude's draft would change; null when there's no draft. */
  diff: EstimateDiff | null;
  onApply: () => void;
  onDiscard: () => void;
  endRef?: RefObject<HTMLDivElement | null>;
}) {
  // Talk: only where the browser supports speech recognition
  const canTalk = useSyncExternalStore(noSubscribe, () => !!recognitionCtor(), () => false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const base = useRef("");
  const inputRef = useRef(input);
  useEffect(() => { inputRef.current = input; }, [input]);
  useEffect(() => () => rec.current?.stop(), []);

  function toggleTalk() {
    if (listening) { rec.current?.stop(); return; }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = "en-US";
    r.continuous = true;
    r.interimResults = true;
    base.current = inputRef.current ? inputRef.current.replace(/\s*$/, " ") : "";
    r.onresult = (e) => {
      let finals = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finals += res[0].transcript; else interim += res[0].transcript;
      }
      // Words go in the box for review; nothing is sent automatically.
      onInput((base.current + finals + interim).replace(/\s+/g, " ").trimStart());
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  }

  const add = diff?.changes.filter((c) => c.kind === "added") || [];
  const chg = diff?.changes.filter((c) => c.kind === "changed") || [];
  const rem = diff?.changes.filter((c) => c.kind === "removed") || [];
  const nothing = diff && diff.changes.length === 0 && !diff.markup;

  return (
    <section aria-label="Ask Claude" className="flex max-h-[70vh] min-h-[360px] flex-col border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <Sparkles size={15} className="text-[var(--accent-lit)]" aria-hidden="true" />
        <h3 className="font-blueprint font-bold text-sm">Ask Claude</h3>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 && (
          <div className="space-y-2 py-4 text-muted">
            <p>Describe the job and Claude drafts the lines, labor and markup. You see what changes before anything moves.</p>
            <p className="text-sm">Try: &ldquo;Steel and walnut dining table, 8 ft, powder coat base&rdquo;</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
            <p className={cn(
              "max-w-[90%] whitespace-pre-wrap px-3 py-2 text-[15px] leading-relaxed",
              m.role === "user" ? "bg-accent text-[var(--on-accent)]" : "border border-border bg-background"
            )}>
              {m.content}
            </p>
          </div>
        ))}
        {loading && (
          <p className="flex items-center gap-2 text-muted"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Thinking…</p>
        )}

        {diff && (
          <div className="border border-[var(--accent-lit)] bg-background p-3">
            <p className="font-blueprint font-bold text-sm">What changes</p>
            {nothing ? (
              <p className="mt-1 text-muted">Nothing changes from what&apos;s on the estimate now.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-[15px]">
                {add.map((c, i) => <li key={"a" + i}><span className="font-semibold text-[var(--accent-lit)]">Add</span> {c.description} <span className="text-muted">({c.group === "labor" ? "labor, " : ""}{c.detail})</span></li>)}
                {chg.map((c, i) => <li key={"c" + i}><span className="font-semibold">Change</span> {c.description} <span className="text-muted">({c.detail})</span></li>)}
                {rem.map((c, i) => <li key={"r" + i}><span className="font-semibold text-[#e07a63]">Remove</span> {c.description} <span className="text-muted">({c.detail})</span></li>)}
                {diff.markup && <li><span className="font-semibold">Markup</span> {diff.markup.from}% → {diff.markup.to}%</li>}
              </ul>
            )}
            <p className="mt-2 border-t border-border pt-2">
              Quote total <span className="font-mono">{usd(diff.total.from)}</span> → <span className="font-mono font-bold">{usd(diff.total.to)}</span>
            </p>
            <div className="mt-3 flex gap-2">
              <button onClick={onApply} className="axiom-btn flex-1 bg-accent px-3 py-2 text-[var(--on-accent)]">Apply</button>
              <button onClick={onDiscard} className="axiom-btn flex-1 border border-border px-3 py-2 hover:border-[var(--accent-lit)]">Discard</button>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="border-t border-border p-3">
        <label htmlFor="ask-claude-input" className="sr-only">Message to Claude</label>
        <textarea
          id="ask-claude-input"
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSend(); } }}
          placeholder="Describe the job or ask for a change…"
          rows={2}
          disabled={loading}
          className="w-full resize-none border border-border bg-background px-3 py-2 text-[15px] focus:border-[var(--accent-lit)] focus:outline-none"
        />
        <div className="mt-2 flex items-center gap-2">
          {canTalk && (
            <button
              type="button"
              onClick={toggleTalk}
              aria-pressed={listening}
              className={cn(
                "axiom-btn inline-flex items-center gap-1.5 px-3 py-1.5",
                listening ? "bg-[var(--alert)] text-white" : "border border-border hover:border-[var(--accent-lit)]"
              )}
            >
              {listening ? <Square size={12} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
              {listening ? "Stop" : "Talk"}
            </button>
          )}
          <span className="text-sm text-muted">{listening ? "Listening… your words go in the box." : "Enter to send"}</span>
          <button
            onClick={onSend}
            disabled={loading || !input.trim()}
            className="axiom-btn ml-auto inline-flex items-center gap-1.5 bg-accent px-3 py-1.5 text-[var(--on-accent)] disabled:opacity-40"
          >
            <Send size={13} aria-hidden="true" /> Send
          </button>
        </div>
      </div>
    </section>
  );
}
