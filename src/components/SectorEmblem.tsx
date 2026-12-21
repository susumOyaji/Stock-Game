import { SectorId } from '../game/types';

interface SectorEmblemProps {
  sector: SectorId;
  color: string;
  size?: number;
}

export function SectorEmblem({ sector, color, size = 36 }: SectorEmblemProps) {
  return (
    <div
      className="flex items-center justify-center rounded-lg border border-[#E2DCD0] bg-[#FAF8F3] shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.58)}
        height={Math.round(size * 0.58)}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {sector === 'tech' && (
          <>
            <rect x="6" y="6" width="12" height="12" rx="2" />
            <rect x="10" y="10" width="4" height="4" />
            <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
          </>
        )}
        {sector === 'energy' && (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v3M12 19v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M2 12h3M19 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12" />
          </>
        )}
        {sector === 'food' && (
          <>
            <path d="M12 21V11" />
            <path d="M12 11c0-4 3-7 7-7 0 4-3 7-7 7Z" />
            <path d="M12 15c0-3.5-2.6-6-6-6 0 3.5 2.6 6 6 6Z" />
          </>
        )}
        {sector === 'bio' && (
          <>
            <path d="M9 3h6M10 3v6.5L5.2 18a2 2 0 0 0 1.7 3h10.2a2 2 0 0 0 1.7-3L14 9.5V3" />
            <path d="M7.5 15h9" />
          </>
        )}
        {sector === 'infra' && (
          <>
            <rect x="5" y="3" width="14" height="14" rx="3" />
            <path d="M5 11h14M9 17l-2 4M15 17l2 4" />
            <circle cx="9" cy="14" r="0.8" fill={color} />
            <circle cx="15" cy="14" r="0.8" fill={color} />
          </>
        )}
        {sector === 'finance' && (
          <>
            <path d="M3 10l9-6 9 6" />
            <path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8" />
            <path d="M3 20h18" />
          </>
        )}
      </svg>
    </div>
  );
}
