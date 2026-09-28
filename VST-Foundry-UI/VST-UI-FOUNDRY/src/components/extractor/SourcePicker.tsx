import { useEffect, useMemo, useRef, useState } from "react";
import { Upload, ImageOff, Images, Search, X } from "lucide-react";

// One selectable source image the extractor can operate on. `kind` only drives
// the small caption under each thumbnail; `url` is what actually gets loaded.
export interface ExtractSource {
  id: string;
  name: string;
  url: string;
  kind: "background" | "placed" | "asset";
}

const KIND_LABEL: Record<ExtractSource["kind"], string> = {
  background: "Background",
  placed: "On canvas",
  asset: "Library",
};

interface SourcePickerProps {
  // The short, always-visible strip: background + images already on the canvas.
  stripSources: ExtractSource[];
  // The full asset library — NOT shown inline; reached through "Browse library"
  // so a 1000+ item library never floods the bar.
  librarySources: ExtractSource[];
  activeUrl: string | null;
  onSelect: (url: string) => void;
  onImport: (file: File) => void;
}

// A single thumbnail button, shared by the strip and the browse grid.
function SourceThumb({
  src,
  active,
  onSelect,
  size = "strip",
}: {
  src: ExtractSource;
  active: boolean;
  onSelect: (url: string) => void;
  size?: "strip" | "grid";
}) {
  const img =
    size === "grid" ? "w-full h-16 object-cover" : "w-14 h-10 object-cover";
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={`Use ${src.name} (${KIND_LABEL[src.kind]}) as extract source`}
      title={`${src.name} — ${KIND_LABEL[src.kind]}`}
      onClick={() => onSelect(src.url)}
      className={`shrink-0 flex flex-col items-center gap-1 p-1 rounded border transition-colors ${
        size === "grid" ? "w-full" : ""
      } ${
        active
          ? "border-app-accent bg-app-base"
          : "border-app-border bg-app-base hover:bg-app-surface-hover"
      }`}
    >
      <img src={src.url} alt="" className={`${img} rounded-sm bg-app-surface`} />
      <span
        className={`text-[10px] leading-none max-w-full truncate ${
          active ? "text-app-accent" : "text-app-muted"
        }`}
      >
        {size === "grid" ? src.name : KIND_LABEL[src.kind]}
      </span>
    </button>
  );
}

// Horizontal strip of the "near" sources (background + on-canvas) plus Import,
// and a "Browse library" button that opens a searchable grid over the full
// asset library. Keeps the bar short instead of listing every library asset.
export default function SourcePicker({
  stripSources,
  librarySources,
  activeUrl,
  onSelect,
  onImport,
}: SourcePickerProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [query, setQuery] = useState("");

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onImport(file);
    // Reset so importing the same file twice still fires onChange.
    e.target.value = "";
  };

  // If the active source is a library image (not in the strip), pin it to the
  // end of the strip so the current source is always visible at a glance.
  const activeLibrarySource = useMemo(
    () =>
      librarySources.find(
        (s) => s.url === activeUrl && !stripSources.some((t) => t.url === s.url),
      ) ?? null,
    [librarySources, stripSources, activeUrl],
  );

  // Filter the library by name; cap what we render so a huge library stays snappy.
  const RENDER_CAP = 240;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? librarySources.filter((s) => s.name.toLowerCase().includes(q))
      : librarySources;
  }, [librarySources, query]);
  const shown = filtered.slice(0, RENDER_CAP);

  // Escape closes the browse dialog; focus the search box when it opens.
  useEffect(() => {
    if (!browseOpen) return;
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBrowseOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [browseOpen]);

  const pickFromLibrary = (url: string) => {
    onSelect(url);
    setBrowseOpen(false);
  };

  return (
    <div className="flex items-center gap-2 border-b border-app-border bg-app-surface px-3 py-2 shrink-0 overflow-x-auto">
      <span className="text-xs text-app-muted uppercase tracking-wide shrink-0 mr-1">
        Source
      </span>

      {stripSources.length === 0 && !activeLibrarySource && (
        <span className="text-xs text-app-muted flex items-center gap-1.5">
          <ImageOff className="w-3.5 h-3.5" />
          No images yet — import one or browse the library
        </span>
      )}

      {stripSources.map((src) => (
        <SourceThumb
          key={src.id}
          src={src}
          active={src.url === activeUrl}
          onSelect={onSelect}
        />
      ))}

      {activeLibrarySource && (
        <SourceThumb
          key={activeLibrarySource.id}
          src={activeLibrarySource}
          active
          onSelect={onSelect}
        />
      )}

      <div className="shrink-0 ml-auto flex items-center gap-2">
        {librarySources.length > 0 && (
          <button
            type="button"
            onClick={() => setBrowseOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={browseOpen}
            className="text-sm font-medium py-1.5 px-3 rounded border border-app-border bg-app-surface text-app-main hover:bg-app-surface-hover transition-colors flex items-center gap-2"
          >
            <Images className="w-4 h-4" />
            Browse library ({librarySources.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="text-sm font-medium py-1.5 px-3 rounded border border-app-border bg-app-surface text-app-main hover:bg-app-surface-hover transition-colors flex items-center gap-2"
        >
          <Upload className="w-4 h-4" />
          Import image
        </button>
      </div>
      <input
        ref={fileRef}
        id="extract-source-import"
        name="extract-source-import"
        type="file"
        accept="image/*"
        onChange={handleFile}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      {browseOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Browse library images"
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setBrowseOpen(false)}
        >
          <div
            className="bg-app-base border border-app-border rounded-xl shadow-2xl w-full max-w-3xl max-h-[80vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-app-border bg-app-surface px-4 py-2.5 flex items-center justify-between gap-4 shrink-0">
              <h3 className="text-sm font-bold text-app-main uppercase tracking-wide flex items-center gap-2">
                <Images className="w-4 h-4 text-app-accent" />
                Library
              </h3>
              <button
                type="button"
                aria-label="Close library browser"
                onClick={() => setBrowseOpen(false)}
                className="p-1 text-app-muted hover:text-app-main rounded hover:bg-app-surface-hover transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2.5 border-b border-app-border shrink-0">
              <label htmlFor="extract-library-search" className="sr-only">
                Search library images
              </label>
              <div className="flex items-center gap-2 bg-app-surface border border-app-border rounded px-2.5 py-1.5">
                <Search className="w-4 h-4 text-app-muted shrink-0" />
                <input
                  ref={searchRef}
                  id="extract-library-search"
                  name="extract-library-search"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name…"
                  className="bg-transparent text-app-main text-sm w-full outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                    className="text-app-muted hover:text-app-main"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {shown.length === 0 ? (
                <div className="text-app-muted text-sm flex flex-col items-center gap-2 py-12">
                  <ImageOff className="w-8 h-8 opacity-50" />
                  No library images match “{query}”.
                </div>
              ) : (
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                  {shown.map((src) => (
                    <SourceThumb
                      key={src.id}
                      src={src}
                      active={src.url === activeUrl}
                      onSelect={pickFromLibrary}
                      size="grid"
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-app-border px-4 py-2 text-[11px] text-app-muted shrink-0">
              {filtered.length > RENDER_CAP
                ? `Showing first ${RENDER_CAP} of ${filtered.length} — refine your search to narrow it down.`
                : `${filtered.length} image${filtered.length === 1 ? "" : "s"}`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
