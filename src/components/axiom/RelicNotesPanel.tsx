"use client";

import { useCallback, useEffect, useState } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { logActivity } from "@/lib/activity";
import { useAuth } from "@/components/axiom/AuthProvider";
import { Note, BusinessEntity } from "@/types/axiom";
import { formatDateTime } from "@/lib/utils";
import { StickyNote, Trash2 } from "lucide-react";

/**
 * Per-Relic notes. Simple log, newest first — one textbox, one Add button,
 * no cross-entity sharing, no record-type variants. Everything written here
 * lives on the notes table with custom_work_id = this Relic and nowhere else.
 */
export default function RelicNotesPanel({
  relicId,
  entity,
}: {
  relicId: string;
  entity: BusinessEntity;
}) {
  const { userEmail } = useAuth();
  const [notes, setNotes] = useState<Note[]>([]);
  const [body, setBody] = useState("");
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await axiom
      .from("notes")
      .select("*")
      .eq("custom_work_id", relicId)
      .order("created_at", { ascending: false });
    setNotes((data as Note[]) || []);
    setLoading(false);
  }, [relicId]);

  useEffect(() => { load(); }, [load]);

  async function add() {
    const text = body.trim();
    if (!text) return;
    setAdding(true);
    try {
      const { data, error } = await axiom
        .from("notes")
        .insert({ entity, body: text, custom_work_id: relicId, created_by: userEmail || null })
        .select()
        .single();
      if (error || !data) {
        alert(error?.message || "Couldn't add that note — nothing was saved. Your text is still here.");
        return;
      }
      await logActivity({ action: "created", entity: "note", entity_id: data.id, label: "Added note on Relic", user_name: userEmail });
      setBody("");
      load();
    } finally {
      setAdding(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this note? This can't be undone.")) return;
    await axiom.from("notes").delete().eq("id", id);
    load();
  }

  return (
    <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 flex items-center gap-2">
          <StickyNote size={14} className="text-accent" /> Notes
          {notes.length > 0 && <span className="text-muted text-xs font-normal">· {notes.length}</span>}
        </h3>
      </div>

      <div className="mb-4">
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="What happened on this Relic? (⌘↵ to post)"
          rows={2}
          className="w-full bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent resize-y min-h-[60px]"
        />
        <div className="flex justify-end mt-2">
          <button
            onClick={add}
            disabled={!body.trim() || adding}
            className="text-xs px-3 py-1.5 border border-accent text-accent hover:bg-accent hover:text-background disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-accent transition-colors"
          >
            {adding ? "Adding…" : "Add note"}
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-xs text-muted animate-pulse">Loading…</p>
      ) : notes.length === 0 ? (
        <p className="text-xs text-muted italic">No notes yet.</p>
      ) : (
        <div className="space-y-2">
          {notes.map((n) => (
            <div key={n.id} className="group bg-background border-l-2 border-accent/40 px-3 py-2">
              <div className="flex items-center justify-between mb-1 text-xs text-muted">
                <span className="font-medium text-foreground/80">
                  {n.created_by ? n.created_by.split("@")[0] : "Team"}
                </span>
                <span className="flex items-center gap-2">
                  <span>{formatDateTime(n.created_at)}</span>
                  <button
                    onClick={() => remove(n.id)}
                    className="text-muted hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Delete note"
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              </div>
              <p className="text-sm text-foreground whitespace-pre-wrap">{n.body}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
