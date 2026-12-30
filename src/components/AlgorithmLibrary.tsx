import { useMemo, useState } from 'react';
import { Copy, Check, Play, Search } from 'lucide-react';
import { ALGORITHM_LIBRARY } from '../cube/algorithms';
import { AlgorithmEntry, CubeSize } from '../cube/types';
import { invertAlgorithm } from '../cube/engine';

interface AlgorithmLibraryProps {
  cubeSize: CubeSize;
  onSelectSize: (size: CubeSize) => void;
  onPracticeCase: (entry: AlgorithmEntry) => void;
}

function CasePreviewSVG({ size, topMask }: { size: CubeSize; topMask: number[] }) {
  const cell = size === 2 ? 24 : 16;
  const gap = 3;
  const pad = 4;
  const total = size * cell + (size - 1) * gap + pad * 2;
  return (
    <svg
      width={total}
      height={total}
      viewBox={`0 0 ${total} ${total}`}
      className="shrink-0 rounded-md bg-[#181B22]"
      aria-hidden="true"
    >
      {topMask.map((val, idx) => {
        const row = Math.floor(idx / size);
        const col = idx % size;
        return (
          <rect
            key={idx}
            x={pad + col * (cell + gap)}
            y={pad + row * (cell + gap)}
            width={cell}
            height={cell}
            rx={3}
            fill={val === 1 ? '#FACC15' : '#334155'}
          />
        );
      })}
    </svg>
  );
}

export function AlgorithmLibrary({
  cubeSize,
  onSelectSize,
  onPracticeCase,
}: AlgorithmLibraryProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const entriesForSize = useMemo(
    () => ALGORITHM_LIBRARY.filter((a) => a.cubeSize === cubeSize),
    [cubeSize]
  );

  const categories = useMemo(() => {
    const set = new Set<string>(entriesForSize.map((a) => a.category));
    return ['All', ...Array.from(set)];
  }, [entriesForSize]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entriesForSize.filter((a) => {
      if (category !== 'All' && a.category !== category) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.notation.toLowerCase().includes(q) ||
        a.why.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q)
      );
    });
  }, [entriesForSize, category, query]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Clipboard blocked in restricted iframe — silently ignore
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#111318] tracking-tight">
            Algorithm Reference
          </h1>
          <p className="text-sm text-[#5B6270] mt-1">
            Open-source notation, intuition, and alternative sequences for {cubeSize}×{cubeSize} layer-by-layer solving.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Size switcher */}
          <div className="flex items-center gap-1 p-1 bg-[#E9ECF2] rounded-lg">
            {([2, 3] as CubeSize[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  onSelectSize(s);
                  setCategory('All');
                }}
                aria-pressed={cubeSize === s}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  cubeSize === s
                    ? 'bg-[#1D4ED8] text-white shadow-sm'
                    : 'text-[#5B6270] hover:text-[#111318] hover:bg-white/70'
                }`}
              >
                {s}×{s} Cube
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[#5B6270] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search algorithms..."
              className="pl-9 pr-3 py-2 text-sm bg-white border border-[#E2E5EB] rounded-lg text-[#111318] placeholder:text-[#8A92A0] w-56"
            />
          </div>
        </div>
      </div>

      {/* Category tabs */}
      <div className="flex flex-wrap items-center gap-1.5 pb-4 mb-6 border-b border-[#E2E5EB]">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              category === cat
                ? 'bg-[#111318] text-white'
                : 'text-[#5B6270] hover:text-[#111318] hover:bg-[#E9ECF2]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-[#E2E5EB] rounded-xl p-10 text-center text-sm text-[#5B6270]">
          No algorithms match &ldquo;{query}&rdquo;. Clear the search filter to view all cases.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((entry) => {
            const inv = invertAlgorithm(entry.notation);
            return (
              <article
                key={entry.id}
                className="bg-white border border-[#E2E5EB] rounded-xl p-5 flex flex-col gap-4"
              >
                <div className="flex items-start gap-4">
                  <CasePreviewSVG size={entry.cubeSize} topMask={entry.topMask} />
                  <div className="flex-1 min-w-0">
                    <div className="text-xs text-[#5B6270]">
                      <span>{entry.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{entry.moveCount} moves</span>
                    </div>
                    <h2 className="text-base font-semibold text-[#111318] mt-0.5">
                      {entry.name}
                    </h2>
                    <p className="text-xs text-[#5B6270] mt-1 leading-relaxed">
                      {entry.recognition}
                    </p>
                  </div>
                </div>

                {/* Primary algorithm */}
                <div className="flex items-center justify-between gap-2 bg-[#F5F6F8] border border-[#E2E5EB] rounded-lg px-3.5 py-2.5">
                  <code className="font-mono text-sm font-semibold text-[#111318] break-words">
                    {entry.notation}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy(entry.id, entry.notation)}
                    className="p-1.5 text-[#5B6270] hover:text-[#111318] rounded-md transition-colors shrink-0"
                    title="Copy algorithm"
                    aria-label={`Copy ${entry.name} notation`}
                  >
                    {copiedId === entry.id ? (
                      <Check className="w-4 h-4 text-[#16A34A]" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <div className="space-y-1.5 text-sm">
                  <p className="text-[#111318] leading-relaxed">
                    <span className="font-semibold">Why it works: </span>
                    <span className="text-[#3C424E]">{entry.why}</span>
                  </p>
                  <p className="text-xs text-[#5B6270]">
                    Inverse: <span className="font-mono text-[#111318]">{inv}</span>
                  </p>
                </div>

                {entry.alternatives.length > 0 && (
                  <div className="pt-3 border-t border-[#E2E5EB] space-y-2">
                    <p className="text-xs font-semibold text-[#5B6270]">Alternatives</p>
                    {entry.alternatives.map((alt, idx) => (
                      <div key={idx} className="text-xs space-y-0.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-medium text-[#111318]">{alt.name}</span>
                          <code className="font-mono text-[11px] text-[#1D4ED8]">
                            {alt.notation}
                          </code>
                        </div>
                        <p className="text-[#5B6270]">{alt.note}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-auto pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onPracticeCase(entry)}
                    className="px-3.5 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Load on 3D Cube
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
