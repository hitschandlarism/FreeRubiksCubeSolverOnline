import { COLOR_META, CubeState, FACE_META, FaceId, StickerColor } from '../cube/types';

interface CubeNetProps {
  state: CubeState;
  compact?: boolean;
  showLabels?: boolean;
  interactive?: boolean;
  activeColor?: StickerColor;
  highlightedFace?: FaceId | null;
  onStickerClick?: (face: FaceId, idx: number) => void;
  onFaceClick?: (face: FaceId) => void;
}

const NET_GRID: (FaceId | null)[][] = [
  [null, 'U', null, null],
  ['L', 'F', 'R', 'B'],
  [null, 'D', null, null],
];

export function CubeNet({
  state,
  compact = false,
  showLabels = false,
  interactive = false,
  highlightedFace = null,
  onStickerClick,
  onFaceClick,
}: CubeNetProps) {
  const n = state.size;
  const tileClass = compact
    ? n === 2
      ? 'w-5 h-5 rounded-[3px] text-[8px]'
      : 'w-3.5 h-3.5 rounded-[2px] text-[6px]'
    : n === 2
    ? 'w-12 h-12 sm:w-14 sm:h-14 rounded-md text-xs'
    : 'w-9 h-9 sm:w-11 sm:h-11 rounded-[5px] text-[11px]';

  const gapClass = compact ? 'gap-0.5' : 'gap-1';
  const gridGap = compact ? 'gap-1.5' : 'gap-2.5 sm:gap-3';

  return (
    <div
      className={`inline-grid grid-cols-4 ${gridGap} select-none`}
      aria-label={`All 6 sides of the ${n}×${n} cube`}
    >
      {NET_GRID.flatMap((row, rIdx) =>
        row.map((face, cIdx) => {
          if (!face) {
            return <div key={`empty-${rIdx}-${cIdx}`} />;
          }
          const meta = FACE_META[face];
          const isHighlighted = highlightedFace === face;
          return (
            <div
              key={face}
              className={`flex flex-col items-center ${
                isHighlighted
                  ? 'ring-2 ring-[#1D4ED8] ring-offset-2 ring-offset-white rounded-md'
                  : ''
              }`}
            >
              {!compact && (
                <button
                  type="button"
                  onClick={() => onFaceClick?.(face)}
                  className={`text-[11px] font-medium mb-1 whitespace-nowrap shrink-0 transition-colors ${
                    isHighlighted
                      ? 'text-[#1D4ED8]'
                      : 'text-[#5B6270] hover:text-[#111318]'
                  }`}
                  title={meta.hint}
                >
                  {meta.shortLabel} · {COLOR_META[meta.color].name}
                </button>
              )}
              <div
                className={`grid ${gapClass} p-1 bg-[#181B22] rounded-md ${
                  n === 2 ? 'grid-cols-2' : 'grid-cols-3'
                }`}
                onClick={compact && onFaceClick ? () => onFaceClick(face) : undefined}
              >
                {state.faces[face].map((color, idx) => {
                  const cm = COLOR_META[color];
                  const isCenter = n === 3 && idx === 4;
                  const canClick = interactive && (!isCenter || !compact);
                  return (
                    <button
                      key={`${face}-${idx}`}
                      type="button"
                      disabled={!canClick}
                      onClick={(e) => {
                        if (!canClick) return;
                        e.stopPropagation();
                        onStickerClick?.(face, idx);
                      }}
                      title={
                        canClick
                          ? `${meta.shortLabel} #${idx + 1} (${cm.name})${isCenter ? ' — center' : ''}`
                          : `${meta.shortLabel}: ${cm.name}`
                      }
                      style={{
                        backgroundColor: cm.hex,
                        color: cm.textHex,
                        boxShadow: `inset 0 0 0 1px ${color === 'W' ? '#CBD5E1' : 'rgba(0,0,0,0.08)'}`,
                      }}
                      className={`${tileClass} font-mono font-semibold flex items-center justify-center transition-transform ${
                        canClick
                          ? 'hover:scale-105 active:scale-95 cursor-pointer'
                          : 'cursor-default'
                      }`}
                    >
                      {showLabels && !compact ? cm.label : ''}
                    </button>
                  );
                })}
              </div>
              {compact && (
                <span className="text-[10px] font-mono text-[#5B6270] mt-0.5 leading-none">
                  {meta.shortLabel}
                </span>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
