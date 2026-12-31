import React, { useEffect, useRef, useState } from 'react';
import { X, RotateCcw } from 'lucide-react';

interface MaceSmashAnimationProps {
  onComplete?: () => void;
  autoPlay?: boolean;
}

const TENOR_SOURCE_URL =
  'https://tenor.com/view/rocket-mace-elytra-mace-minecraft-mace-combat-pvp-gif-11812529904962532830';
const GIF_DURATION_MS = 4000;

export const MaceSmashAnimation: React.FC<MaceSmashAnimationProps> = ({
  onComplete,
  autoPlay = true,
}) => {
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const isFinishedRef = useRef(false);
  const [playKey, setPlayKey] = useState(() => Date.now());
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const handleClose = () => {
    if (isFinishedRef.current) return;
    isFinishedRef.current = true;
    onCompleteRef.current?.();
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Auto-close shortly after one full 4s GIF cycle once loaded
  useEffect(() => {
    if (!autoPlay || !isLoaded || isFinishedRef.current) return;
    const timer = setTimeout(() => {
      handleClose();
    }, GIF_DURATION_MS + 200);
    return () => clearTimeout(timer);
  }, [autoPlay, isLoaded, playKey]);

  const handleReplay = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsLoaded(false);
    setLoadError(false);
    setPlayKey(Date.now());
  };

  return (
    <div
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label="Minecraft 1.21 Mace Smash"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-4 select-none"
    >
      <style>{`
        @keyframes mace-gif-progress {
          from { width: 0%; }
          to { width: 100%; }
        }
      `}</style>

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl mc-panel border-2 sm:border-4 border-mc-border shadow-2xl overflow-hidden bg-[#0c0d11]"
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-[#14151b] border-b border-mc-border">
          <span className="text-mc-diamond font-pixel text-[10px] sm:text-xs truncate">
            Minecraft 1.21 Mace Smash
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleReplay}
              title="Replay GIF"
              aria-label="Replay animation"
              className="w-7 h-7 bg-[#1f222c] hover:bg-[#2b2f3d] border border-mc-border text-slate-200 flex items-center justify-center rounded transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              title="Close (Esc)"
              aria-label="Close animation"
              className="w-7 h-7 bg-red-950/80 hover:bg-red-700 border border-red-500/80 text-red-200 hover:text-white flex items-center justify-center rounded transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Real In-Game Minecraft Mace Smash Animated GIF (from Tenor) */}
        <div className="relative w-full aspect-[374/211] bg-black flex items-center justify-center overflow-hidden">
          {!isLoaded && !loadError && (
            <div className="absolute inset-0 flex items-center justify-center text-xs font-mono text-slate-400">
              Loading mace hit animation…
            </div>
          )}

          {loadError ? (
            <div className="p-4 text-center text-xs font-mono text-red-300 space-y-2">
              <p>Could not load mace smash GIF.</p>
              <a
                href={TENOR_SOURCE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-400 underline"
              >
                View original on Tenor
              </a>
            </div>
          ) : (
            <img
              key={playKey}
              src={`/mace-smash.gif?t=${playKey}`}
              alt="In-game Minecraft 1.21 Elytra Wind Burst mace smash attack"
              onLoad={() => setIsLoaded(true)}
              onError={() => setLoadError(true)}
              className={`w-full h-full object-cover transition-opacity duration-150 ${
                isLoaded ? 'opacity-100' : 'opacity-0'
              }`}
              draggable={false}
            />
          )}
        </div>

        {/* Progress Bar */}
        <div className="h-1 w-full bg-slate-900 overflow-hidden">
          {isLoaded && autoPlay && (
            <div
              key={playKey}
              className="h-full bg-gradient-to-r from-cyan-400 via-sky-300 to-emerald-400"
              style={{
                animation: `mace-gif-progress ${GIF_DURATION_MS}ms linear forwards`,
              }}
            />
          )}
        </div>

        {/* Footer / Source Credit */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-1.5 bg-[#101116] text-[10px] font-mono text-slate-400">
          <a
            href={TENOR_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-cyan-300 underline decoration-slate-600 truncate"
          >
            Source: Tenor (authren)
          </a>
          <span className="shrink-0 text-slate-500">Tap outside / Esc</span>
        </div>
      </div>
    </div>
  );
};
