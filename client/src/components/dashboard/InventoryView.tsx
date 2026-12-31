import React, { useState, useEffect, useRef } from 'react';
import { Package, Trash2, ArrowUpRight, Shield, Hand, Utensils, Zap, MessageSquare, ArrowRightLeft, X } from 'lucide-react';
import { MinecraftTooltip } from './MinecraftTooltip';
import { getItemMeta, getDurabilityColor, formatEnchantment, getSlotLabel } from '../../utils/minecraftItems';
import { sounds } from '../../utils/audio';
import type { BotState } from './HUD';

export interface InventoryItem {
  slot: number;
  name: string;
  displayName: string;
  customName?: string;
  count: number;
  maxStackSize?: number;
  durabilityUsed?: number;
  maxDurability?: number;
  unbreakable?: boolean;
  enchants?: Array<{ name: string; level: number }>;
  lore?: string[];
  repairCost?: number;
  foodPoints?: number;
  saturation?: number;
  type: number;
}

interface InventoryViewProps {
  items: InventoryItem[];
  onTossItem: (slot: number, count?: number) => void;
  onEquipItem: (slot: number, destination: 'hand' | 'off-hand' | 'head' | 'torso' | 'legs' | 'feet') => void;
  onTossAll: () => void;
  onEatItem?: (slot: number) => void;
  onUseItem?: (slot: number) => void;
  onMoveItem?: (sourceSlot: number, destSlot: number) => void;
  onShareItem?: (slot: number) => void;
  botState?: BotState;
}

const isFoodItem = (name: string): boolean => {
  if (!name) return false;
  const n = name.toLowerCase().replace('minecraft:', '');
  const foods = [
    'apple', 'golden_apple', 'enchanted_golden_apple', 'beef', 'cooked_beef',
    'porkchop', 'cooked_porkchop', 'bread', 'golden_carrot', 'carrot',
    'potato', 'baked_potato', 'poisonous_potato', 'mutton', 'cooked_mutton',
    'chicken', 'cooked_chicken', 'salmon', 'cooked_salmon', 'cod', 'cooked_cod',
    'sweet_berries', 'glow_berries', 'cookie', 'melon_slice', 'dried_kelp',
    'pumpkin_pie', 'honey_bottle', 'mushroom_stew', 'beetroot_soup', 'rabbit_stew'
  ];
  return foods.includes(n) || n.includes('cooked_') || n.includes('apple') || n.includes('bread');
};

const getArmorDestination = (name: string): { destination: 'head' | 'torso' | 'legs' | 'feet'; label: string } | null => {
  if (!name) return null;
  const n = name.toLowerCase().replace('minecraft:', '');
  if (n.includes('helmet') || n.includes('cap') || n.includes('turtle_helmet') || n.includes('skull') || n.includes('head')) {
    return { destination: 'head', label: 'Wear Helmet' };
  }
  if (n.includes('chestplate') || n.includes('tunic') || n.includes('elytra')) {
    return { destination: 'torso', label: 'Wear Chestplate' };
  }
  if (n.includes('leggings') || n.includes('pants')) {
    return { destination: 'legs', label: 'Wear Leggings' };
  }
  if (n.includes('boots')) {
    return { destination: 'feet', label: 'Wear Boots' };
  }
  return null;
};

const isUsableItem = (name: string): boolean => {
  if (!name) return false;
  const n = name.toLowerCase().replace('minecraft:', '');
  return n.includes('potion') || n.includes('pearl') || n.includes('bucket') || n.includes('firework') || n.includes('bow');
};

export const InventoryView: React.FC<InventoryViewProps> = ({
  items,
  onTossItem,
  onEquipItem,
  onTossAll,
  onEatItem,
  onUseItem,
  onMoveItem,
  onShareItem,
  botState,
}) => {
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [movingFromSlot, setMovingFromSlot] = useState<number | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  const [activeHotbarIndex, setActiveHotbarIndex] = useState<number>(0); // 0 to 8 (slots 36 to 44)
  const drawerRef = useRef<HTMLDivElement>(null);
  const gridTopRef = useRef<HTMLDivElement>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashStatus = (msg: string) => {
    setActionStatus(msg);
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => setActionStatus(null), 2200);
  };

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  // Map items by slot index
  const itemMap = new Map<number, InventoryItem>();
  items.forEach((item) => {
    itemMap.set(item.slot, item);
  });

  // Always derive live item data so count, durability/health, and enchants update in real time
  const selectedItem = selectedSlot !== null ? (itemMap.get(selectedSlot) ?? null) : null;
  const movingItem = movingFromSlot !== null ? (itemMap.get(movingFromSlot) ?? null) : null;

  // Cancel Move Mode automatically if the source slot becomes empty
  useEffect(() => {
    if (movingFromSlot !== null && !itemMap.has(movingFromSlot)) {
      setMovingFromSlot(null);
    }
  }, [items, movingFromSlot]);

  // Support hotkeys 1-9 to select active hotbar slot, and Escape to cancel Move Mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && movingFromSlot !== null) {
        setMovingFromSlot(null);
        flashStatus('Move cancelled');
        return;
      }

      // If typing in an input or textarea, ignore
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      const num = parseInt(e.key, 10);
      if (!isNaN(num) && num >= 1 && num <= 9 && movingFromSlot === null) {
        setActiveHotbarIndex(num - 1);
        sounds.playClick();
        // Equip item in hotbar slot to main hand
        const hotbarSlot = 36 + (num - 1);
        if (itemMap.has(hotbarSlot)) {
          onEquipItem(hotbarSlot, 'hand');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [items, onEquipItem, movingFromSlot]);

  const handleSlotClick = (slotNumber: number) => {
    sounds.playClick();

    // If Move Mode is active, tapping any slot moves or swaps the item there (without equipping)
    if (movingFromSlot !== null) {
      if (slotNumber === movingFromSlot) {
        setMovingFromSlot(null);
        flashStatus('Move cancelled');
        return;
      }
      const srcItem = itemMap.get(movingFromSlot);
      if (srcItem) {
        const destItem = itemMap.get(slotNumber);
        onMoveItem?.(movingFromSlot, slotNumber);
        const verb = destItem ? 'Swapped' : 'Moved';
        flashStatus(`${verb} ${srcItem.customName || srcItem.displayName} → ${getSlotLabel(slotNumber)}`);
        setSelectedSlot(slotNumber);
      }
      setMovingFromSlot(null);
      return;
    }

    const item = itemMap.get(slotNumber);
    if (item) {
      setSelectedSlot(slotNumber);
      // Smoothly bring the details drawer into view on mobile screens
      setTimeout(() => {
        drawerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } else {
      setSelectedSlot(null);
    }

    // If clicking a hotbar slot, also set as active hotbar index
    if (slotNumber >= 36 && slotNumber <= 44) {
      setActiveHotbarIndex(slotNumber - 36);
      if (item) {
        onEquipItem(slotNumber, 'hand');
      }
    }
  };

  const renderSlot = (slotNumber: number, isHotbar: boolean = false, colIndex: number = 0) => {
    const item = itemMap.get(slotNumber);
    const isMovingSource = movingFromSlot === slotNumber && Boolean(item);
    const isMoveTarget = movingFromSlot !== null && movingFromSlot !== slotNumber;
    const isSelected = selectedSlot === slotNumber && Boolean(item);
    const isHovered = hoveredSlot === slotNumber && movingFromSlot === null;
    const isCurrentActiveHotbar = isHotbar && (slotNumber - 36 === activeHotbarIndex);
    const meta = item ? getItemMeta(item.name) : null;
    const slotDurabilityPercent =
      item && item.maxDurability && item.maxDurability > 0 && item.durabilityUsed !== undefined && item.durabilityUsed > 0
        ? Math.max(0, Math.round(((item.maxDurability - item.durabilityUsed) / item.maxDurability) * 100))
        : null;

    return (
      <div
        key={slotNumber}
        onClick={() => handleSlotClick(slotNumber)}
        onMouseEnter={() => setHoveredSlot(slotNumber)}
        onMouseLeave={() => setHoveredSlot(null)}
        className={`relative mc-slot group cursor-pointer transition-all hover:z-30 ${
          isMovingSource
            ? 'ring-2 ring-amber-400 border-amber-400 bg-amber-950/50 z-20 animate-pulse'
            : isMoveTarget
            ? 'border-dashed border-emerald-400/80 bg-emerald-950/15 hover:bg-emerald-950/50 hover:border-emerald-300 hover:ring-2 hover:ring-emerald-400'
            : isCurrentActiveHotbar
            ? 'ring-2 ring-white border-white bg-[#282a36] scale-105 z-10'
            : isSelected
            ? 'ring-2 ring-mc-green border-mc-green bg-[#1f232e] z-20'
            : 'hover:border-mc-emerald hover:bg-[#1a1b22]'
        }`}
      >
        {/* Slot index overlay badge */}
        {isHotbar && (
          <span className="absolute top-0.5 left-0.5 sm:left-1 font-pixel text-[6px] sm:text-[8px] text-slate-500 select-none leading-none">
            {slotNumber - 35}
          </span>
        )}

        {item && meta ? (
          <div className="relative w-full h-full flex items-center justify-center p-0.5 sm:p-1">
            {/* Authentic Pixel Graphic Icon */}
            <span className="text-base sm:text-xl leading-none select-none filter drop-shadow-[0_2px_3px_rgba(0,0,0,0.8)] transition-transform group-hover:scale-115">
              {meta.icon}
            </span>

            {/* Stack Count in Bottom Right (Minecraft authentic white font with shadow) */}
            {item.count > 1 && (
              <span className="absolute bottom-0.5 right-0.5 sm:right-1 font-pixel text-[8px] sm:text-[10px] leading-none text-white drop-shadow-[0_1.5px_1px_rgba(0,0,0,1)] select-none">
                {item.count}
              </span>
            )}

            {/* Durability / Health Bar (color-coded if damaged) */}
            {slotDurabilityPercent !== null && (
              <div className="absolute bottom-0 left-1 right-1 h-0.5 bg-black/80 rounded overflow-hidden">
                <div
                  className="h-full"
                  style={{
                    width: `${slotDurabilityPercent}%`,
                    backgroundColor: getDurabilityColor(slotDurabilityPercent),
                  }}
                />
              </div>
            )}

            {/* Minecraft Tooltip on Desktop Hover */}
            {isHovered && <MinecraftTooltip item={item} colIndex={colIndex} />}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="mc-panel p-3 sm:p-4 border border-mc-border shadow-lg min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mc-border pb-3 mb-3 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
          <Package className="w-4 h-4 text-mc-diamond shrink-0" />
          <h4 className="font-pixel text-[11px] sm:text-xs text-slate-100">Live Inventory</h4>
          <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap">
            ({items.length}/36 slots)
          </span>
        </div>

        <button
          onClick={() => {
            sounds.playPop();
            onTossAll();
          }}
          className="text-[10px] font-mono text-red-400 hover:text-red-300 bg-red-950/40 hover:bg-red-950/80 px-2.5 py-1.5 sm:py-1 border border-red-900 rounded flex items-center gap-1 transition-colors cursor-pointer shrink-0"
        >
          <Trash2 className="w-3 h-3" />
          <span>Drop All Items</span>
        </button>
      </div>

      {/* Quick Vitals in Numbers directly visible beside Inventory without scrolling */}
      {botState && (
        <div className="mb-4 bg-[#111217] border-2 border-mc-border p-2 sm:p-2.5 rounded shadow-inner grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-between gap-2 sm:gap-2.5 text-xs font-mono min-w-0">
          {/* Health in Numbers */}
          <div className="flex items-center gap-1.5 sm:gap-2 bg-[#1b1417] px-2 sm:px-3 py-1.5 rounded border border-red-900/60 shadow-sm sm:flex-1 sm:min-w-[130px] min-w-0">
            <span className="text-red-500 text-sm animate-pulse shrink-0">❤️</span>
            <div className="flex flex-col shrink-0">
              <span className="text-[8px] font-pixel text-red-400 uppercase">HP</span>
              <span className="font-pixel text-[10px] sm:text-[11px] text-white whitespace-nowrap">
                <strong className="text-red-400">{Math.round(botState.health)}</strong>/20
              </span>
            </div>
            <div className="flex-1 min-w-[24px] h-2 bg-black/60 rounded overflow-hidden border border-red-900/40 ml-0.5 sm:ml-1">
              <div 
                className="h-full bg-red-500 transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, (botState.health / 20) * 100))}%` }}
              />
            </div>
          </div>

          {/* Food in Numbers */}
          <div className="flex items-center gap-1.5 sm:gap-2 bg-[#1b1712] px-2 sm:px-3 py-1.5 rounded border border-amber-900/60 shadow-sm sm:flex-1 sm:min-w-[130px] min-w-0">
            <span className="text-amber-500 text-sm shrink-0">🍗</span>
            <div className="flex flex-col shrink-0">
              <span className="text-[8px] font-pixel text-amber-400 uppercase">Food</span>
              <span className="font-pixel text-[10px] sm:text-[11px] text-white whitespace-nowrap">
                <strong className="text-amber-400">{Math.round(botState.food)}</strong>/20
              </span>
            </div>
            <div className="flex-1 min-w-[24px] h-2 bg-black/60 rounded overflow-hidden border border-amber-900/40 ml-0.5 sm:ml-1">
              <div 
                className="h-full bg-amber-500 transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, (botState.food / 20) * 100))}%` }}
              />
            </div>
          </div>

          {/* Coordinates */}
          <div className="col-span-2 sm:col-span-1 flex items-center gap-2 bg-[#131620] px-2.5 sm:px-3 py-1.5 rounded border border-cyan-900/60 shadow-sm min-w-0">
            <span className="text-mc-diamond text-sm shrink-0">🧭</span>
            <div className="flex flex-col min-w-0">
              <span className="text-[8px] font-pixel text-cyan-400 uppercase">Coords</span>
              <span className="font-mono text-[11px] text-slate-200 break-words">
                X: <strong>{Math.round(botState.position.x)}</strong> Y: <strong>{Math.round(botState.position.y)}</strong> Z: <strong>{Math.round(botState.position.z)}</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      <div ref={gridTopRef} className="flex flex-col items-center w-full min-w-0">
        {/* Inline Action Feedback Toast */}
        {actionStatus && (
          <div className="mb-3 w-full max-w-[492px] px-3 py-2 rounded border border-emerald-500/60 bg-emerald-950/60 text-emerald-200 text-xs font-mono text-center break-words">
            ✓ {actionStatus}
          </div>
        )}

        {/* Active Move / Swap Mode Banner */}
        {movingFromSlot !== null && movingItem && (
          <div className="mb-3 w-full max-w-[492px] px-3 py-2.5 rounded border-2 border-amber-400/80 bg-amber-950/60 text-amber-100 text-xs font-mono flex flex-wrap items-center justify-between gap-2 shadow-lg">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <ArrowRightLeft className="w-4 h-4 text-amber-300 shrink-0 animate-pulse" />
              <span className="break-words min-w-0">
                Moving <strong className="text-white">{movingItem.customName || movingItem.displayName}</strong> from{' '}
                <span className="text-amber-300">{getSlotLabel(movingFromSlot)}</span> — tap any slot to move or swap.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                sounds.playClick();
                setMovingFromSlot(null);
                flashStatus('Move cancelled');
              }}
              className="px-2.5 py-1 rounded bg-black/50 hover:bg-black/80 border border-amber-400/60 text-amber-200 text-[11px] font-mono cursor-pointer shrink-0"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Main Inventory: 3 Rows of 9 (Slots 9 to 35) */}
        <div className="mb-3 w-full max-w-[492px] min-w-0">
          <div className="text-[10px] font-mono uppercase text-slate-400 mb-1.5 text-center flex items-center justify-center gap-2">
            <span>Main Inventory (3x9)</span>
          </div>
          <div className="grid grid-cols-9 gap-1 sm:gap-1.5 p-1.5 sm:p-2 bg-[#101115] border border-mc-border rounded shadow-inner w-full">
            {Array.from({ length: 27 }, (_, i) => renderSlot(9 + i, false, i % 9))}
          </div>
        </div>

        {/* Hotbar: 1 Row of 9 (Slots 36 to 44) */}
        <div className="w-full max-w-[492px] min-w-0">
          <div className="text-[10px] font-mono uppercase text-mc-green mb-1.5 text-center flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
            <span>Hotbar (Keys 1 - 9)</span>
            <span className="text-[9px] text-slate-500 font-normal lowercase">(tap for details &amp; equip)</span>
          </div>
          <div className="grid grid-cols-9 gap-1 sm:gap-1.5 p-1.5 sm:p-2 bg-[#121319] border-2 border-mc-border-light rounded shadow-inner w-full">
            {Array.from({ length: 9 }, (_, i) => renderSlot(36 + i, true, i))}
          </div>
        </div>
      </div>

      {/* Selected Item Actions Drawer */}
      {selectedItem && (() => {
        const meta = getItemMeta(selectedItem.name);
        const food = isFoodItem(selectedItem.name);
        const armor = getArmorDestination(selectedItem.name);
        const usable = isUsableItem(selectedItem.name);
        const remainingDurability = selectedItem.maxDurability 
          ? Math.max(0, selectedItem.maxDurability - (selectedItem.durabilityUsed || 0))
          : null;
        const durabilityPercent = selectedItem.maxDurability && remainingDurability !== null
          ? Math.round((remainingDurability / selectedItem.maxDurability) * 100)
          : null;
        const durabilityColor = durabilityPercent !== null ? getDurabilityColor(durabilityPercent) : '#10b981';
        const displayTitle = selectedItem.customName || selectedItem.displayName;
        const hasFoodStats = typeof selectedItem.foodPoints === 'number' && selectedItem.foodPoints > 0;
        const hasEnchants = Boolean(selectedItem.enchants && selectedItem.enchants.length > 0);
        const hasLore = Boolean(selectedItem.lore && selectedItem.lore.length > 0);

        return (
          <div
            ref={drawerRef}
            className="mt-4 p-3 sm:p-4 bg-[#111217] border-2 border-mc-border-light rounded-lg shadow-2xl animate-in fade-in duration-150 min-w-0"
          >
            {/* Header: Item Identity, Health / Durability, Enchants, Food & Lore */}
            <div className="flex items-start justify-between gap-2.5 sm:gap-3 pb-3 border-b border-mc-border/60 min-w-0">
              <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                <div 
                  className="w-11 h-11 sm:w-12 sm:h-12 shrink-0 rounded bg-[#181920] border-2 flex items-center justify-center text-2xl sm:text-3xl shadow-inner select-none"
                  style={{ borderColor: meta.rarityColor }}
                >
                  {meta.icon}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
                    <span 
                      className={`text-xs sm:text-sm font-pixel font-bold drop-shadow-sm break-words ${selectedItem.customName ? 'italic' : ''}`}
                      style={{ color: meta.rarityColor }}
                    >
                      {displayTitle}
                    </span>
                    <span 
                      className="text-[9px] font-mono px-1.5 py-0.5 rounded uppercase font-semibold border"
                      style={{ 
                        borderColor: `${meta.rarityColor}55`, 
                        backgroundColor: `${meta.rarityColor}15`,
                        color: meta.rarityColor 
                      }}
                    >
                      {meta.rarity}
                    </span>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded uppercase bg-slate-800 text-slate-300 border border-slate-700">
                      {meta.category}
                    </span>
                    {selectedItem.unbreakable && (
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded uppercase bg-cyan-950/70 text-cyan-300 border border-cyan-600/60 font-semibold">
                        Unbreakable
                      </span>
                    )}
                  </div>

                  {selectedItem.customName && (
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                      Base Item: <span className="text-slate-300">{selectedItem.displayName}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-[11px] font-mono text-slate-400">
                    <span>
                      Count: <strong className="text-white">{selectedItem.count}</strong>
                      {selectedItem.maxStackSize && selectedItem.maxStackSize > 1 && (
                        <span className="text-slate-500"> / {selectedItem.maxStackSize}</span>
                      )}
                    </span>
                    <span className="hidden sm:inline">•</span>
                    <span>
                      Slot: <strong className="text-slate-200">{getSlotLabel(selectedItem.slot)}</strong>
                    </span>
                    <span className="hidden sm:inline">•</span>
                    <span className="text-slate-500 break-all">{selectedItem.name}</span>
                  </div>

                  {/* Item Health / Durability Bar if applicable */}
                  {!selectedItem.unbreakable && durabilityPercent !== null && remainingDurability !== null && (
                    <div className="mt-2 max-w-sm">
                      <div className="flex items-center justify-between text-[10px] font-mono mb-0.5">
                        <span className="text-slate-400 uppercase tracking-wide">Health / Durability</span>
                        <span className="font-bold whitespace-nowrap" style={{ color: durabilityColor }}>
                          {remainingDurability} / {selectedItem.maxDurability} ({durabilityPercent}%)
                        </span>
                      </div>
                      <div className="w-full h-2 bg-black/70 rounded-full overflow-hidden border border-slate-700/60">
                        <div 
                          className="h-full transition-all duration-300"
                          style={{ 
                            width: `${durabilityPercent}%`,
                            backgroundColor: durabilityColor,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Food Stats if applicable */}
                  {hasFoodStats && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                      <span className="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-700/60 text-amber-300">
                        🍗 Hunger: +{selectedItem.foodPoints}
                      </span>
                      {typeof selectedItem.saturation === 'number' && selectedItem.saturation > 0 && (
                        <span className="px-2 py-0.5 rounded bg-orange-950/50 border border-orange-700/50 text-orange-200">
                          Saturation: +{selectedItem.saturation}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Enchantments if applicable */}
                  {hasEnchants && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {selectedItem.enchants!.map((ench, idx) => (
                        <span
                          key={`${ench.name}-${idx}`}
                          className="text-[10px] font-mono px-2 py-0.5 rounded bg-purple-950/60 border border-purple-500/50 text-purple-200"
                        >
                          ✨ {formatEnchantment(ench.name, ench.level)}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Anvil Repair Cost if applicable */}
                  {typeof selectedItem.repairCost === 'number' && selectedItem.repairCost > 0 && (
                    <div className="mt-1.5 text-[10px] font-mono text-amber-400">
                      Anvil Repair Cost: {selectedItem.repairCost} lvl
                    </div>
                  )}

                  {/* Custom Lore if applicable */}
                  {hasLore && (
                    <div className="mt-1.5 space-y-0.5">
                      {selectedItem.lore!.map((line, idx) => (
                        <div key={idx} className="text-[10px] font-mono italic text-purple-300 break-words">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Close Button */}
              <button
                onClick={() => {
                  sounds.playClick();
                  setSelectedSlot(null);
                  setMovingFromSlot(null);
                }}
                className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors cursor-pointer shrink-0"
                title="Close Drawer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Actions Grid */}
            <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Column 1: Drop & Toss Options */}
              <div className="bg-[#171821] p-2.5 rounded border border-mc-border/40 flex flex-col gap-1.5">
                <span className="text-[10px] font-pixel text-red-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                  <Trash2 className="w-3 h-3" /> Drop Items
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => {
                      sounds.playPop();
                      onTossItem(selectedItem.slot, 1);
                      flashStatus(`Dropped 1x ${displayTitle}`);
                      if (selectedItem.count <= 1) {
                        setSelectedSlot(null);
                        setMovingFromSlot(null);
                      }
                    }}
                    className={`px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#222430] hover:bg-red-950/40 hover:border-red-700 border border-mc-border rounded text-slate-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors ${
                      selectedItem.count <= 1 ? 'col-span-2' : ''
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5 text-amber-400" />
                    <span>Drop 1</span>
                  </button>

                  {selectedItem.count > 1 && (
                    <button
                      onClick={() => {
                        sounds.playPop();
                        const half = Math.floor(selectedItem.count / 2);
                        onTossItem(selectedItem.slot, half);
                        flashStatus(`Dropped ${half}x ${displayTitle}`);
                      }}
                      className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#222430] hover:bg-red-950/40 hover:border-red-700 border border-mc-border rounded text-slate-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5 text-amber-400" />
                      <span>Drop Half ({Math.floor(selectedItem.count / 2)})</span>
                    </button>
                  )}

                  <button
                    onClick={() => {
                      sounds.playPop();
                      onTossItem(selectedItem.slot, selectedItem.count);
                      flashStatus(`Dropped ${selectedItem.count}x ${displayTitle}`);
                      setSelectedSlot(null);
                      setMovingFromSlot(null);
                    }}
                    className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#2a1a1e] hover:bg-red-900/60 border border-red-900/60 hover:border-red-500 rounded text-red-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors col-span-2"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-red-400" />
                    <span>Drop All ({selectedItem.count})</span>
                  </button>
                </div>
              </div>

              {/* Column 2: Equip & Armor Options */}
              <div className="bg-[#171821] p-2.5 rounded border border-mc-border/40 flex flex-col gap-1.5">
                <span className="text-[10px] font-pixel text-mc-diamond uppercase tracking-wider mb-1 flex items-center gap-1">
                  <Shield className="w-3 h-3" /> Equip & Gear
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => {
                      sounds.playClick();
                      onEquipItem(selectedItem.slot, 'hand');
                      flashStatus(`Equipped ${displayTitle} to Main Hand`);
                    }}
                    className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#222430] hover:bg-emerald-950/40 hover:border-mc-green border border-mc-border rounded text-slate-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Hand className="w-3.5 h-3.5 text-mc-green" />
                    <span>Main Hand</span>
                  </button>

                  <button
                    onClick={() => {
                      sounds.playClick();
                      onEquipItem(selectedItem.slot, 'off-hand');
                      flashStatus(`Equipped ${displayTitle} to Off-Hand`);
                    }}
                    className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#222430] hover:bg-cyan-950/40 hover:border-mc-diamond border border-mc-border rounded text-slate-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Shield className="w-3.5 h-3.5 text-mc-diamond" />
                    <span>Off-Hand</span>
                  </button>

                  {armor && (
                    <button
                      onClick={() => {
                        sounds.playClick();
                        onEquipItem(selectedItem.slot, armor.destination);
                        flashStatus(`Equipped ${displayTitle} (${armor.label})`);
                        setSelectedSlot(null);
                      }}
                      className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#162938] hover:bg-cyan-900/60 border border-cyan-800 hover:border-cyan-400 rounded text-cyan-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors col-span-2 font-semibold"
                    >
                      <Shield className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{armor.label}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Column 3: Interact & Share */}
              <div className="bg-[#171821] p-2.5 rounded border border-mc-border/40 flex flex-col gap-1.5">
                <span className="text-[10px] font-pixel text-mc-green uppercase tracking-wider mb-1 flex items-center gap-1">
                  <Zap className="w-3 h-3" /> Actions & Chat
                </span>
                <div className="flex flex-col gap-1.5">
                  {food && (
                    <button
                      onClick={() => {
                        sounds.playClick();
                        onEatItem?.(selectedItem.slot);
                        flashStatus(`Eating ${displayTitle}...`);
                      }}
                      className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#2b2113] hover:bg-amber-900/60 border border-amber-800 hover:border-amber-400 rounded text-amber-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors font-semibold"
                    >
                      <Utensils className="w-3.5 h-3.5 text-amber-400" />
                      <span>Eat Food 🍗</span>
                    </button>
                  )}

                  {usable && (
                    <button
                      onClick={() => {
                        sounds.playClick();
                        onUseItem?.(selectedItem.slot);
                        flashStatus(`Using ${displayTitle}...`);
                      }}
                      className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#26162d] hover:bg-purple-900/60 border border-purple-800 hover:border-purple-400 rounded text-purple-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors font-semibold"
                    >
                      <Zap className="w-3.5 h-3.5 text-purple-400" />
                      <span>Use / Activate ⚡</span>
                    </button>
                  )}

                  <button
                    onClick={() => {
                      sounds.playClick();
                      onShareItem?.(selectedItem.slot);
                      flashStatus(`Shared ${displayTitle} in chat`);
                    }}
                    className="px-2.5 py-2 sm:py-1.5 text-xs font-mono bg-[#222430] hover:bg-[#2c2f3d] border border-mc-border rounded text-slate-200 cursor-pointer flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-mc-green" />
                    <span>Share in Chat 💬</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Move / Swap to Any Inventory Slot + Quick Move to Hotbar */}
            <div className="mt-3 pt-2.5 border-t border-mc-border/60 space-y-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  sounds.playClick();
                  if (movingFromSlot === selectedItem.slot) {
                    setMovingFromSlot(null);
                    flashStatus('Move cancelled');
                  } else {
                    setMovingFromSlot(selectedItem.slot);
                    setTimeout(() => {
                      gridTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }, 50);
                  }
                }}
                className={`w-full px-3 py-2.5 sm:py-2 rounded border text-xs font-mono font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                  movingFromSlot === selectedItem.slot
                    ? 'bg-amber-900/60 border-amber-400 text-amber-100 hover:bg-amber-900/80'
                    : 'bg-[#162925] border-emerald-600/70 text-emerald-200 hover:bg-emerald-900/50 hover:border-emerald-400'
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {movingFromSlot === selectedItem.slot
                    ? 'Cancel Move Mode'
                    : 'Move / Swap to Any Slot'}
                </span>
              </button>

              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300">
                  <ArrowRightLeft className="w-3.5 h-3.5 text-mc-green shrink-0" />
                  <span>Quick Move to Hotbar:</span>
                </div>

                <div className="grid grid-cols-9 gap-1 w-full sm:w-auto">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => {
                    const targetSlot = 35 + num;
                    const isCurrent = selectedItem.slot === targetSlot;
                    return (
                      <button
                        key={num}
                        onClick={() => {
                          if (!isCurrent) {
                            sounds.playClick();
                            onMoveItem?.(selectedItem.slot, targetSlot);
                            setMovingFromSlot(null);
                            setSelectedSlot(targetSlot);
                            flashStatus(`Moved ${displayTitle} → Hotbar Slot ${num}`);
                          }
                        }}
                        disabled={isCurrent}
                        className={`h-8 w-full sm:w-7 sm:h-7 text-[10px] sm:text-xs font-pixel rounded border transition-all cursor-pointer flex items-center justify-center ${
                          isCurrent
                            ? 'bg-mc-green text-black border-mc-green font-bold cursor-default'
                            : 'bg-[#1b1c24] hover:bg-mc-green/20 hover:border-mc-green text-slate-200 border-mc-border'
                        }`}
                        title={`Move item to Hotbar Slot ${num} (Inventory Slot ${targetSlot})`}
                      >
                        {num}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
