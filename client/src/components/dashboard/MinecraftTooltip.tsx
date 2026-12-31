import React from 'react';
import { getItemMeta, getDurabilityColor, formatEnchantment, getSlotLabel } from '../../utils/minecraftItems';
import type { InventoryItem } from './InventoryView';

interface MinecraftTooltipProps {
  item: InventoryItem;
  colIndex?: number; // 0 to 8, used to keep tooltip inside grid bounds
}

export const MinecraftTooltip: React.FC<MinecraftTooltipProps> = ({ item, colIndex = 4 }) => {
  const meta = getItemMeta(item.name);
  const maxDurability = item.maxDurability || 0;
  const durabilityUsed = item.durabilityUsed || 0;
  const currentDurability = maxDurability > 0 ? Math.max(0, maxDurability - durabilityUsed) : 0;
  const durabilityPercent = maxDurability > 0 ? Math.round((currentDurability / maxDurability) * 100) : 0;
  const durabilityColor = getDurabilityColor(durabilityPercent);
  const displayTitle = item.customName || item.displayName;
  const hasEnchants = Boolean(item.enchants && item.enchants.length > 0);
  const hasFood = typeof item.foodPoints === 'number' && item.foodPoints > 0;
  const hasLore = Boolean(item.lore && item.lore.length > 0);

  // Align tooltip so edge columns never clip past the inventory panel
  const horizontalPosition =
    colIndex <= 1
      ? 'left-0'
      : colIndex >= 7
      ? 'right-0'
      : 'left-1/2 -translate-x-1/2';

  return (
    <div
      className={`hidden sm:block pointer-events-none absolute z-50 bottom-full ${horizontalPosition} mb-2 w-max min-w-[180px] max-w-[260px] px-3 py-2 text-left font-mono rounded shadow-2xl border-2 border-[#2b0c59] bg-[#100010]/95 backdrop-blur-sm select-none`}
    >
      {/* Inner highlight border matching authentic Minecraft tooltips */}
      <div className="absolute inset-0.5 border border-[#5000ff]/30 pointer-events-none rounded-sm" />

      {/* Item Name (custom anvil name in italic if renamed) */}
      <div
        className={`font-pixel text-[11px] leading-snug break-words ${item.customName ? 'italic' : ''}`}
        style={{ color: meta.rarityColor }}
      >
        {displayTitle}
      </div>
      {item.customName && (
        <div className="text-[9px] text-slate-400 mt-0.5">{item.displayName}</div>
      )}

      {/* Item Category, Rarity, Count & Slot */}
      <div className="text-[10px] text-slate-400 flex items-center justify-between gap-3 mt-1">
        <span className="capitalize">
          {meta.rarity} {meta.category}
        </span>
        <span className="text-slate-200 whitespace-nowrap">
          x{item.count}{item.maxStackSize && item.maxStackSize > 1 ? `/${item.maxStackSize}` : ''}
        </span>
      </div>
      <div className="text-[9px] text-slate-500 flex items-center justify-between gap-2 mt-0.5">
        <span>{getSlotLabel(item.slot)}</span>
        <span className="truncate">{item.name}</span>
      </div>

      {/* Item Health / Durability */}
      {item.unbreakable ? (
        <div className="mt-1.5 pt-1 border-t border-[#5000ff]/25 text-[10px] text-cyan-300 font-semibold">
          Unbreakable
        </div>
      ) : maxDurability > 0 && (
        <div className="mt-1.5 pt-1 border-t border-[#5000ff]/25 text-[10px] text-slate-300">
          <div className="flex justify-between gap-2 mb-0.5">
            <span>Health:</span>
            <span className="font-bold whitespace-nowrap" style={{ color: durabilityColor }}>
              {currentDurability} / {maxDurability} ({durabilityPercent}%)
            </span>
          </div>
          <div className="w-full bg-[#1e2029] h-1.5 rounded overflow-hidden">
            <div
              className="h-full transition-all"
              style={{ width: `${durabilityPercent}%`, backgroundColor: durabilityColor }}
            />
          </div>
        </div>
      )}

      {/* Food Nutrition Stats */}
      {hasFood && (
        <div className="mt-1.5 pt-1 border-t border-[#5000ff]/25 text-[10px] text-amber-300 flex items-center justify-between gap-2">
          <span>Hunger: +{item.foodPoints}</span>
          {typeof item.saturation === 'number' && item.saturation > 0 && (
            <span className="text-amber-200/80">Sat: +{item.saturation}</span>
          )}
        </div>
      )}

      {/* Enchantments */}
      {hasEnchants && (
        <div className="mt-1.5 pt-1 border-t border-[#5000ff]/25 space-y-0.5">
          {item.enchants!.map((ench, idx) => (
            <div key={`${ench.name}-${idx}`} className="text-[10px] text-slate-200 leading-tight">
              {formatEnchantment(ench.name, ench.level)}
            </div>
          ))}
        </div>
      )}

      {/* Anvil Repair Cost */}
      {typeof item.repairCost === 'number' && item.repairCost > 0 && (
        <div className="mt-1 text-[9px] text-amber-400">
          Repair Cost: {item.repairCost} lvl
        </div>
      )}

      {/* Lore Lines */}
      {hasLore && (
        <div className="mt-1.5 pt-1 border-t border-[#5000ff]/25 space-y-0.5">
          {item.lore!.map((line, idx) => (
            <div key={idx} className="text-[9px] text-purple-300 italic leading-snug break-words">
              {line}
            </div>
          ))}
        </div>
      )}

      {/* Action Hint */}
      <div className="text-[9px] text-[#a78bfa] mt-1.5 italic">
        Click slot for details &amp; actions
      </div>
    </div>
  );
};
