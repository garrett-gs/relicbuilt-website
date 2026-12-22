import type { ReactNode } from "react";

/** "REL-20261109-1" → { date: "20261109", seq: "01" }. Null for older numbers. */
export function parseRelicNumber(n?: string | null) {
  const m = (n || "").match(/^(?:REL|WR)-(\d{8})(?:-(\d+))?$/);
  return m ? { date: m[1], seq: (m[2] || "1").padStart(2, "0") } : null;
}

function Boxes({ digits }: { digits: string }) {
  return (
    <span className="flex border border-[var(--accent-lit)] bg-background text-foreground">
      {digits.split("").map((d, i) => (
        <span key={i} className={"w-7 text-center leading-[34px]" + (i ? " border-l border-[var(--accent-lit)]" : "")}>{d}</span>
      ))}
    </span>
  );
}

/** The number, boxed like the build packet. Older numbers print as plain text. */
export function RelicNumber({ value }: { value?: string | null }) {
  const p = parseRelicNumber(value);
  if (!p) return <span className="font-blueprint font-bold text-lg">{value || "Not numbered"}</span>;
  return (
    <span role="img" aria-label={value || undefined} className="flex gap-1.5 font-blueprint font-bold text-[19px]">
      <Boxes digits={p.date} />
      <Boxes digits={p.seq} />
    </span>
  );
}

/** Number on top, then the work, then the client. Nothing else goes in here. */
export default function RelicTitleBlock({
  number, stage, name, description, client, clientNote,
}: {
  number?: string | null;
  stage: ReactNode;
  name: string;
  description?: string | null;
  client?: string | null;
  clientNote?: string | null;
}) {
  const strip = "bg-[var(--raised)] text-muted text-[13px] font-medium px-5 py-[3px]";
  return (
    <header className="border-b-2 border-accent bg-background">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 bg-accent px-5 py-2 text-[var(--on-accent)]">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          <span className="font-blueprint font-bold text-sm">Relic no.</span>
          <RelicNumber value={number} />
        </div>
        <div className="font-semibold">{stage}</div>
      </div>
      <div className="flex flex-wrap">
        <div className="min-w-0 flex-[3_1_420px]">
          <div className={strip}>Work</div>
          <div className="px-5 pt-3 pb-4">
            <h1 className="font-blueprint font-bold text-[26px] md:text-[32px] leading-[1.1] break-words">{name}</h1>
            {description && <p className="mt-1.5 text-[17px] line-clamp-2">{description}</p>}
          </div>
        </div>
        <div className="flex-[1_1_280px] border-l border-border">
          <div className={strip}>Client</div>
          <div className="px-5 pt-3 pb-4">
            <p className="font-blueprint font-bold text-[17px] leading-snug">{client || "No client yet"}</p>
            {clientNote && <p className="mt-1 text-muted">{clientNote}</p>}
          </div>
        </div>
      </div>
    </header>
  );
}
