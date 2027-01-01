import React, { useState, useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { HUD, type BotState } from './HUD';
import { LiveChat, type ChatMessage } from './LiveChat';
import { InventoryView, type InventoryItem } from './InventoryView';
import { ControlPanel } from './ControlPanel';
import { BotLauncher, type BotLaunchConfig } from './BotLauncher';
import { sounds } from '../../utils/audio';
import {
  clearBackgroundNotification,
  getSavedBgNotifyPreference,
  isBackgroundNotifySupported,
  registerNotificationWorker,
  requestBackgroundNotifyPermission,
  saveBgNotifyPreference,
  showBackgroundNotification,
} from '../../utils/backgroundNotification';
import { recordBotUsage, type UserProfile } from '../../utils/storage';
import {
  Settings,
  Shield,
  Volume2,
  VolumeX,
  Bell,
  BellOff,
  Bot as BotIcon,
  RefreshCw,
  Menu,
  X,
  Activity,
  Sliders,
  MessageSquare,
  Package,
  Heart,
  Drumstick,
} from 'lucide-react';

export type SlotId = 'bot_1' | 'bot_2';
type MobileTab = 'hud' | 'controls' | 'chat' | 'items';

interface SlotData {
  botState: BotState;
  chatMessages: ChatMessage[];
  inventoryItems: InventoryItem[];
  antiAfk: boolean;
  autoEat: boolean;
  autoAttack: boolean;
  aiChat: boolean;
  timerRemaining: number | null;
  serverAlert: string | null;
  isLaunching: boolean;
}

interface DashboardProps {
  userProfile: UserProfile;
  onUpdateOwnerIgn?: (newIgn: string) => void;
}

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || window.location.origin;

export const Dashboard: React.FC<DashboardProps> = ({
  userProfile,
  onUpdateOwnerIgn,
}) => {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [activeSlot, setActiveSlot] = useState<SlotId>('bot_1');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>('hud');
  const [unreadChatBySlot, setUnreadChatBySlot] = useState<Record<SlotId, number>>({
    bot_1: 0,
    bot_2: 0,
  });
  const [isMuted, setIsMuted] = useState(sounds.isMuted());
  const [bgNotifyEnabled, setBgNotifyEnabled] = useState<boolean>(() => getSavedBgNotifyPreference());
  const [bgNotifyStatus, setBgNotifyStatus] = useState<string | null>(null);
  const bgNotifySupported = isBackgroundNotifySupported();
  const [isEditingOwner, setIsEditingOwner] = useState(false);
  const [ownerInput, setOwnerInput] = useState(userProfile.ownerIgn || 'Player');
  const [ownerError, setOwnerError] = useState<string | null>(null);

  const activeSlotRef = useRef<SlotId>(activeSlot);
  const mobileTabRef = useRef<MobileTab>(mobileTab);
  const lastChatSigRef = useRef<Record<SlotId, { text: string; timestamp: number } | null>>({
    bot_1: null,
    bot_2: null,
  });
  useEffect(() => {
    activeSlotRef.current = activeSlot;
  }, [activeSlot]);
  useEffect(() => {
    mobileTabRef.current = mobileTab;
  }, [mobileTab]);

  // Multi-Bot Slots State
  const [slots, setSlots] = useState<Record<SlotId, SlotData>>({
    bot_1: {
      botState: {
        status: 'offline',
        username: userProfile.recentBotNames?.[0] || 'Bot999',
        serverIp: userProfile.recentServerIp || '',
        serverPort: 25565,
        health: 20,
        food: 20,
        xpLevel: 0,
        xpProgress: 0,
        dimension: 'minecraft:overworld',
        position: { x: 0, y: 64, z: 0 },
        ping: 0,
        uptimeSeconds: 0,
        ownerIgn: userProfile.ownerIgn || 'Player',
      },
      chatMessages: [],
      inventoryItems: [],
      antiAfk: true,
      autoEat: true,
      autoAttack: false,
      aiChat: true,
      timerRemaining: null,
      serverAlert: null,
      isLaunching: false,
    },
    bot_2: {
      botState: {
        status: 'offline',
        username: userProfile.recentBotNames?.[1] || 'AFKBOT',
        serverIp: userProfile.recentServerIp || '',
        serverPort: 25565,
        health: 20,
        food: 20,
        xpLevel: 0,
        xpProgress: 0,
        dimension: 'minecraft:overworld',
        position: { x: 0, y: 64, z: 0 },
        ping: 0,
        uptimeSeconds: 0,
        ownerIgn: userProfile.ownerIgn || 'Player',
      },
      chatMessages: [],
      inventoryItems: [],
      antiAfk: true,
      autoEat: true,
      autoAttack: false,
      aiChat: true,
      timerRemaining: null,
      serverAlert: null,
      isLaunching: false,
    },
  });

  const currentSlot = slots[activeSlot];

  // Sound toggle handler
  const toggleSound = () => {
    const nextMuted = sounds.toggleMute();
    setIsMuted(nextMuted);
    if (!nextMuted) {
      sounds.playClick();
    }
  };

  // Toggle background browser notification (shown ONLY while this UI tab is in the background)
  const toggleBackgroundNotify = async () => {
    sounds.playClick();
    if (!bgNotifySupported) {
      setBgNotifyStatus('Requires http://127.0.0.1:3001 or HTTPS');
      return;
    }
    if (bgNotifyEnabled) {
      setBgNotifyEnabled(false);
      saveBgNotifyPreference(false);
      setBgNotifyStatus(null);
      await clearBackgroundNotification();
      return;
    }
    const perm = await requestBackgroundNotifyPermission();
    if (perm === 'granted') {
      setBgNotifyEnabled(true);
      saveBgNotifyPreference(true);
      setBgNotifyStatus('Active while tab is in background');
    } else if (perm === 'denied') {
      setBgNotifyEnabled(false);
      saveBgNotifyPreference(false);
      setBgNotifyStatus('Blocked in browser settings');
    } else {
      setBgNotifyStatus('Permission not granted');
    }
  };

  // Show notification ONLY while this UI tab is hidden in the background and a bot is active
  const slotsRef = useRef(slots);
  useEffect(() => {
    slotsRef.current = slots;
  }, [slots]);

  useEffect(() => {
    if (bgNotifyEnabled) {
      void registerNotificationWorker();
    }
  }, [bgNotifyEnabled]);

  useEffect(() => {
    const syncBackgroundNotification = () => {
      if (!bgNotifyEnabled) {
        void clearBackgroundNotification();
        return;
      }
      const s = slotsRef.current;
      const activeBots = (['bot_1', 'bot_2'] as SlotId[])
        .map((id, idx) => ({ id, slot: `Slot ${idx + 1}`, data: s[id] }))
        .filter((entry) => entry.data.botState.status === 'online' || entry.data.botState.status === 'connecting');

      if (document.visibilityState === 'hidden' && activeBots.length > 0) {
        const names = activeBots
          .map((b) => `${b.data.botState.username} (${b.data.botState.status.toUpperCase()})`)
          .join(' • ');
        void showBackgroundNotification({
          title: `CraftBot Active — ${names}`,
          body: 'Tap to reopen and stop cleanly (sends Bye Bye on Discord).',
        });
      } else {
        void clearBackgroundNotification();
      }
    };

    document.addEventListener('visibilitychange', syncBackgroundNotification);
    window.addEventListener('focus', syncBackgroundNotification);
    return () => {
      document.removeEventListener('visibilitychange', syncBackgroundNotification);
      window.removeEventListener('focus', syncBackgroundNotification);
    };
  }, [bgNotifyEnabled]);

  // Clear notification immediately if all bots go offline while visible or hidden
  useEffect(() => {
    const anyActive =
      slots.bot_1.botState.status === 'online' ||
      slots.bot_1.botState.status === 'connecting' ||
      slots.bot_2.botState.status === 'online' ||
      slots.bot_2.botState.status === 'connecting';
    if (!anyActive) {
      void clearBackgroundNotification();
    }
  }, [slots.bot_1.botState.status, slots.bot_2.botState.status]);

  // Global keyboard shortcuts (Escape closes mobile drawer, '/' focuses chat)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSidebarOpen(false);
        return;
      }
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) {
        e.preventDefault();
        const chatInput = document.querySelector('input[placeholder*="Type message"]') as HTMLInputElement;
        if (chatInput) {
          chatInput.focus();
          chatInput.value = '/';
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Lock background scroll while mobile sidebar drawer is open
  useEffect(() => {
    if (!isSidebarOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isSidebarOpen]);

  // Mobile virtual keyboard handler: keeps focused input visible & tracks visualViewport height
  useEffect(() => {
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;

    const scrollFocusedIntoView = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }, 120);
      }
    };

    const handleViewportResize = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      const keyboardOpen = window.innerHeight - vv.height > 120;
      document.documentElement.classList.toggle('keyboard-open', keyboardOpen);
      if (keyboardOpen) {
        scrollFocusedIntoView();
      }
    };

    const vv = window.visualViewport;
    if (vv) {
      document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      vv.addEventListener('resize', handleViewportResize);
    }
    window.addEventListener('focusin', scrollFocusedIntoView);

    return () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      if (vv) vv.removeEventListener('resize', handleViewportResize);
      window.removeEventListener('focusin', scrollFocusedIntoView);
      document.documentElement.classList.remove('keyboard-open');
    };
  }, []);

  // Initialize Socket.io connection (Zero-Auth public access)
  useEffect(() => {
    const s = io(BACKEND_URL, {
      transports: ['websocket', 'polling'],
    });

    s.on('connect', () => {
      console.log('Connected to CraftBot Public Gateway Socket:', s.id);
    });

    // Initial sync of both slots from backend
    s.on('init-slots', (allSlots: Record<SlotId, any>) => {
      if (!allSlots) return;
      setSlots((prev) => {
        const next = { ...prev };
        for (const id of ['bot_1', 'bot_2'] as SlotId[]) {
          if (allSlots[id]) {
            const raw = allSlots[id];
            next[id] = {
              ...next[id],
              botState: {
                ...next[id].botState,
                ...raw,
              },
            };
          }
        }
        return next;
      });
    });

    // Real-time state update for a specific slot
    s.on('bot-state', (state: Partial<BotState> & { slotId?: SlotId }) => {
      const targetSlot = state.slotId || 'bot_1';
      setSlots((prev) => {
        const prevSlot = prev[targetSlot];

        return {
          ...prev,
          [targetSlot]: {
            ...prevSlot,
            isLaunching: (state.status === 'online' || state.status === 'offline' || state.status === 'error') ? false : prevSlot.isLaunching,
            botState: {
              ...prevSlot.botState,
              ...state,
            },
            aiChat: typeof state.isAiChatActive === 'boolean' ? state.isAiChatActive : prevSlot.aiChat,
          },
        };
      });
    });

    // In-Game chat messages
    s.on('chat-message', (msg: ChatMessage & { slotId?: SlotId }) => {
      const targetSlot = msg.slotId || 'bot_1';
      const lastSig = lastChatSigRef.current[targetSlot];
      if (lastSig && lastSig.text === msg.text && Math.abs(msg.timestamp - lastSig.timestamp) < 1000) {
        return;
      }
      lastChatSigRef.current[targetSlot] = { text: msg.text, timestamp: msg.timestamp };

      setSlots((prev) => {
        const prevSlot = prev[targetSlot];
        const prevMsgs = prevSlot.chatMessages;
        if (prevMsgs.length > 0) {
          const last = prevMsgs[prevMsgs.length - 1];
          if (last.text === msg.text && Math.abs(msg.timestamp - last.timestamp) < 1000) {
            return prev;
          }
        }
        return {
          ...prev,
          [targetSlot]: {
            ...prevSlot,
            chatMessages: [...prevMsgs.slice(-150), msg],
          },
        };
      });

      const isViewingChatOnMobile =
        targetSlot === activeSlotRef.current && mobileTabRef.current === 'chat';
      if (!isViewingChatOnMobile) {
        setUnreadChatBySlot((prev) => ({
          ...prev,
          [targetSlot]: Math.min(99, prev[targetSlot] + 1),
        }));
      }
    });

    // Inventory updates
    s.on('inventory-update', (data: { slotId?: SlotId; items?: InventoryItem[] } | InventoryItem[]) => {
      const targetSlot = (Array.isArray(data) ? 'bot_1' : data.slotId) || 'bot_1';
      const items = Array.isArray(data) ? data : (data.items || []);
      setSlots((prev) => ({
        ...prev,
        [targetSlot]: {
          ...prev[targetSlot],
          inventoryItems: items,
        },
      }));
    });

    // Auto-Disconnect timer update
    s.on('timer-update', (data: { slotId?: SlotId; remainingSeconds: number | null } | number | null) => {
      const targetSlot = (typeof data === 'object' && data !== null && 'slotId' in data) ? (data.slotId || 'bot_1') : 'bot_1';
      const seconds = (typeof data === 'object' && data !== null && 'remainingSeconds' in data) ? data.remainingSeconds : (data as number | null);
      setSlots((prev) => ({
        ...prev,
        [targetSlot]: {
          ...prev[targetSlot],
          timerRemaining: seconds,
        },
      }));
    });

    // Bot error alerts
    s.on('bot-error', (data: { slotId?: SlotId; error?: string } | string) => {
      const targetSlot = (typeof data === 'object' && data.slotId) ? data.slotId : 'bot_1';
      const errorMsg = typeof data === 'object' ? (data.error || 'Bot error') : data;
      setSlots((prev) => ({
        ...prev,
        [targetSlot]: {
          ...prev[targetSlot],
          isLaunching: false,
          serverAlert: errorMsg,
        },
      }));
    });

    // Server offline notifications
    s.on('server-offline', (data: { slotId?: SlotId; serverIp: string; serverPort: number; attempts: number }) => {
      const targetSlot = data.slotId || 'bot_1';
      setSlots((prev) => ({
        ...prev,
        [targetSlot]: {
          ...prev[targetSlot],
          isLaunching: false,
          serverAlert: `Minecraft server at ${data.serverIp}:${data.serverPort} is offline (failed after ${data.attempts} attempts). Click Spawn when server is online.`,
        },
      }));
    });

    // Owner IGN update
    s.on('owner-updated', (data: { slotId?: SlotId; newOwner: string }) => {
      const targetSlot = data.slotId || 'bot_1';
      setSlots((prev) => ({
        ...prev,
        [targetSlot]: {
          ...prev[targetSlot],
          botState: {
            ...prev[targetSlot].botState,
            ownerIgn: data.newOwner,
          },
        },
      }));
    });

    setSocket(s);

    return () => {
      s.disconnect();
    };
  }, []);

  const selectSlot = (slotId: SlotId, closeDrawer = false) => {
    sounds.playClick();
    setActiveSlot(slotId);
    if (mobileTabRef.current === 'chat') {
      setUnreadChatBySlot((prev) => (prev[slotId] === 0 ? prev : { ...prev, [slotId]: 0 }));
    }
    if (closeDrawer) {
      setIsSidebarOpen(false);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const selectMobileTab = (tab: MobileTab) => {
    sounds.playClick();
    setMobileTab(tab);
    if (tab === 'chat') {
      setUnreadChatBySlot((prev) =>
        prev[activeSlot] === 0 ? prev : { ...prev, [activeSlot]: 0 }
      );
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  // Launch Bot Handler for current slot
  const handleLaunchBot = async (config: BotLaunchConfig) => {
    if (!socket) return;
    sounds.playClick();
    setMobileTab('hud');

    setSlots((prev) => ({
      ...prev,
      [activeSlot]: {
        ...prev[activeSlot],
        isLaunching: true,
        serverAlert: null,
        antiAfk: config.antiAfk,
        autoEat: config.autoEat,
        autoAttack: config.autoAttack,
      },
    }));

    recordBotUsage(config.username, `${config.serverIp}:${config.serverPort}`);

    socket.emit('start-bot', {
      slotId: activeSlot,
      ...config,
      ownerIgn: userProfile.ownerIgn || 'Player',
    });

    // 20-second safety watchdog: Auto-unlock launcher if bot didn't connect
    const launchTimeoutSlot = activeSlot;
    setTimeout(() => {
      setSlots((prev) => {
        if (prev[launchTimeoutSlot]?.isLaunching && prev[launchTimeoutSlot]?.botState.status === 'offline') {
          return {
            ...prev,
            [launchTimeoutSlot]: {
              ...prev[launchTimeoutSlot],
              isLaunching: false,
            },
          };
        }
        return prev;
      });
    }, 20000);
  };

  const handleCancelLaunch = (slotId: SlotId) => {
    sounds.playClick();
    socket?.emit('stop-bot', { slotId });
    setSlots((prev) => ({
      ...prev,
      [slotId]: {
        ...prev[slotId],
        isLaunching: false,
        serverAlert: null,
        botState: {
          ...prev[slotId].botState,
          status: 'offline',
        },
      },
    }));
  };

  const handleTriggerJoke = () => {
    sounds.playClick();
    socket?.emit('tell-joke', { slotId: activeSlot });
  };

  // Actions for current active bot
  const handleSendMessage = (text: string) => {
    socket?.emit('send-chat', { slotId: activeSlot, text });
  };

  const handleTossItem = (slot: number, count?: number) => {
    socket?.emit('toss-item', { slotId: activeSlot, slot, count });
  };

  const handleEquipItem = (slot: number, destination: string) => {
    socket?.emit('equip-item', { slotId: activeSlot, slot, destination });
  };

  const handleTossAll = () => {
    if (confirm(`Are you sure you want ${currentSlot.botState.username} to toss out all items?`)) {
      socket?.emit('toss-all', { slotId: activeSlot });
    }
  };

  const handleEatItem = (slot: number) => {
    sounds.playClick();
    socket?.emit('eat-item', { slotId: activeSlot, slot });
  };

  const handleUseItem = (slot: number) => {
    sounds.playClick();
    socket?.emit('use-item', { slotId: activeSlot, slot });
  };

  const handleMoveItem = (sourceSlot: number, destSlot: number) => {
    sounds.playClick();
    socket?.emit('move-item', { slotId: activeSlot, sourceSlot, destSlot });
  };

  const handleShareItem = (slot: number) => {
    sounds.playClick();
    socket?.emit('share-item', { slotId: activeSlot, slot });
  };

  const handleFollowPlayer = (target: string) => {
    sounds.playClick();
    socket?.emit('follow-player', { slotId: activeSlot, target });
  };

  const handleStopFollow = () => {
    sounds.playClick();
    socket?.emit('stop-follow', { slotId: activeSlot });
  };

  const handleToggleAntiAfk = (enabled: boolean) => {
    sounds.playClick();
    setSlots((prev) => ({
      ...prev,
      [activeSlot]: { ...prev[activeSlot], antiAfk: enabled },
    }));
    socket?.emit('toggle-anti-afk', { slotId: activeSlot, enabled });
  };

  const handleToggleAutoEat = (enabled: boolean) => {
    sounds.playClick();
    setSlots((prev) => ({
      ...prev,
      [activeSlot]: { ...prev[activeSlot], autoEat: enabled },
    }));
    socket?.emit('toggle-auto-eat', { slotId: activeSlot, enabled });
  };

  const handleToggleAutoAttack = (enabled: boolean) => {
    sounds.playClick();
    setSlots((prev) => ({
      ...prev,
      [activeSlot]: { ...prev[activeSlot], autoAttack: enabled },
    }));
    socket?.emit('toggle-auto-attack', { slotId: activeSlot, enabled });
  };

  const handleToggleAiChat = (enabled: boolean) => {
    sounds.playClick();
    setSlots((prev) => ({
      ...prev,
      [activeSlot]: { ...prev[activeSlot], aiChat: enabled },
    }));
    socket?.emit('toggle-ai-chat', { slotId: activeSlot, enabled });
  };

  const handleSleepInBed = () => {
    sounds.playClick();
    socket?.emit('bot-sleep', { slotId: activeSlot });
  };

  const handleWakeUp = () => {
    sounds.playClick();
    socket?.emit('bot-wake', { slotId: activeSlot });
  };

  const handleNightSkip = () => {
    sounds.playClick();
    socket?.emit('bot-night-skip', { slotId: activeSlot });
  };

  const handleChangeUsername = (newUsername: string) => {
    sounds.playClick();
    socket?.emit('change-bot-username', { slotId: activeSlot, newUsername });
  };

  const handleSetTimer = (minutes: number) => {
    sounds.playClick();
    socket?.emit('set-timer', { slotId: activeSlot, minutes });
  };

  const handleCancelTimer = () => {
    sounds.playClick();
    socket?.emit('cancel-timer', { slotId: activeSlot });
  };

  const handleDisconnectBot = () => {
    sounds.playClick();
    if (confirm(`Disconnect ${currentSlot.botState.username} from the Minecraft server?`)) {
      socket?.emit('stop-bot', { slotId: activeSlot });
      lastChatSigRef.current[activeSlot] = null;
      setUnreadChatBySlot((prev) => ({ ...prev, [activeSlot]: 0 }));
      setMobileTab('hud');
      setSlots((prev) => ({
        ...prev,
        [activeSlot]: {
          ...prev[activeSlot],
          botState: {
            ...prev[activeSlot].botState,
            status: 'offline',
          },
          chatMessages: [],
          inventoryItems: [],
        },
      }));
    }
  };

  const handleRetryConnect = () => {
    sounds.playClick();
    setSlots((prev) => ({
      ...prev,
      [activeSlot]: {
        ...prev[activeSlot],
        serverAlert: null,
      },
    }));
    socket?.emit('retry-connect', { slotId: activeSlot });
  };

  const handleSaveOwnerIgn = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = ownerInput.trim();
    if (!/^[a-zA-Z0-9_]{3,16}$/.test(clean)) {
      setOwnerError('Use 3–16 letters, numbers, or _.');
      return;
    }
    setOwnerError(null);
    onUpdateOwnerIgn?.(clean);
    setSlots((prev) => ({
      bot_1: {
        ...prev.bot_1,
        botState: { ...prev.bot_1.botState, ownerIgn: clean },
      },
      bot_2: {
        ...prev.bot_2,
        botState: { ...prev.bot_2.botState, ownerIgn: clean },
      },
    }));
    socket?.emit('update-owner', { newOwner: clean });
    setIsEditingOwner(false);
    sounds.playClick();
  };

  // Helper for Status Badge in Tab
  const renderTabBadge = (slotId: SlotId) => {
    const s = slots[slotId];
    const status = s.botState.status;
    const isNightSkip = Boolean(s.botState.retryInfo?.isNightSkip);

    if (status === 'online') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-xs font-mono font-bold bg-emerald-950 text-emerald-400 border border-emerald-500/80 shadow-sm whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-400 animate-pulse" />
          ONLINE
        </span>
      );
    }
    if (isNightSkip) {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-xs font-mono font-bold bg-purple-950 text-purple-300 border border-purple-500/80 shadow-sm whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-purple-400 animate-pulse" />
          <span className="hidden sm:inline">🌙 NIGHT SKIP</span>
          <span className="sm:hidden">🌙 SKIP</span>
        </span>
      );
    }
    if (status === 'connecting') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-xs font-mono font-bold bg-amber-950 text-amber-300 border border-amber-500/80 whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-amber-400 animate-ping" />
          <span className="hidden sm:inline">CONNECTING</span>
          <span className="sm:hidden">JOINING</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[9px] sm:text-xs font-mono text-slate-400 bg-slate-900 border border-slate-700 whitespace-nowrap shrink-0">
        <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-slate-500" />
        OFFLINE
      </span>
    );
  };

  const otherSlot: SlotId = activeSlot === 'bot_1' ? 'bot_2' : 'bot_1';
  const activeUnreadChat = unreadChatBySlot[activeSlot];
  const otherUnreadChat = unreadChatBySlot[otherSlot];
  const isActiveNightSkip = Boolean(currentSlot.botState.retryInfo?.isNightSkip);
  const hasHudAlert =
    currentSlot.botState.status === 'connecting' ||
    isActiveNightSkip ||
    Boolean(currentSlot.serverAlert);

  const clampedHealth = Math.max(
    0,
    Math.min(20, Number.isFinite(currentSlot.botState.health) ? currentSlot.botState.health : 0)
  );
  const clampedFood = Math.max(
    0,
    Math.min(20, Number.isFinite(currentSlot.botState.food) ? currentSlot.botState.food : 0)
  );
  const healthLabel = Number.isInteger(clampedHealth) ? String(clampedHealth) : clampedHealth.toFixed(1);
  const foodLabel = Number.isInteger(clampedFood) ? String(clampedFood) : clampedFood.toFixed(1);
  const healthPct = (clampedHealth / 20) * 100;
  const foodPct = (clampedFood / 20) * 100;

  const mobileTabs: Array<{ id: MobileTab; label: string; icon: React.ReactNode; badge?: React.ReactNode }> = [
    {
      id: 'hud',
      label: 'HUD',
      icon: <Activity className="w-4 h-4" />,
      badge: hasHudAlert ? (
        <span
          className={`absolute top-1.5 right-3 w-2 h-2 rounded-full animate-pulse ${
            isActiveNightSkip
              ? 'bg-purple-400'
              : currentSlot.botState.status === 'connecting'
              ? 'bg-amber-400'
              : 'bg-red-400'
          }`}
        />
      ) : null,
    },
    {
      id: 'controls',
      label: 'Controls',
      icon: <Sliders className="w-4 h-4" />,
    },
    {
      id: 'chat',
      label: 'Chat',
      icon: <MessageSquare className="w-4 h-4" />,
      badge:
        activeUnreadChat > 0 ? (
          <span className="absolute top-1 right-2 min-w-[16px] h-4 px-1 rounded-full bg-mc-green text-black text-[9px] font-mono font-black flex items-center justify-center leading-none">
            {activeUnreadChat > 99 ? '99+' : activeUnreadChat}
          </span>
        ) : null,
    },
    {
      id: 'items',
      label: 'Items',
      icon: <Package className="w-4 h-4" />,
      badge:
        currentSlot.inventoryItems.length > 0 ? (
          <span className="absolute top-1 right-2 min-w-[16px] h-4 px-1 rounded-full bg-slate-800 border border-slate-600 text-slate-200 text-[9px] font-mono font-bold flex items-center justify-center leading-none">
            {currentSlot.inventoryItems.length}
          </span>
        ) : null,
    },
  ];

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-clip bg-[#0e0f13] text-slate-100 flex flex-col font-sans selection:bg-mc-green selection:text-black">
      {/* Mobile Slide-Over Sidebar Drawer (< 768px) */}
      {isSidebarOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex" role="dialog" aria-modal="true" aria-label="Bot menu">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setIsSidebarOpen(false)}
          />
          <aside className="relative z-10 w-[min(82vw,300px)] h-full bg-[#121319] border-r-2 border-mc-border shadow-2xl flex flex-col overflow-y-auto pt-[max(1rem,env(safe-area-inset-top))] pl-[max(1rem,env(safe-area-inset-left))] pr-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] gap-5">
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-mc-border">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 bg-[#252830] border border-mc-border flex items-center justify-center rounded shrink-0">
                  <span className="text-base">🟩</span>
                </div>
                <div className="min-w-0">
                  <div className="font-pixel text-xs text-slate-100 truncate">CraftBot</div>
                  <div className="text-[10px] font-mono text-mc-green">24/7 Dual-Bot</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSidebarOpen(false)}
                aria-label="Close menu"
                className="p-2 rounded-lg bg-[#1c1e26] border border-mc-border text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Bot Slot Switcher */}
            <div className="space-y-2.5">
              <div className="text-[10px] font-pixel uppercase tracking-wider text-slate-400 px-0.5">
                Switch Bot Slot
              </div>
              {(['bot_1', 'bot_2'] as SlotId[]).map((slotId, idx) => {
                const s = slots[slotId];
                const isActive = activeSlot === slotId;
                const unread = unreadChatBySlot[slotId];
                const serverLabel = s.botState.serverIp
                  ? `${s.botState.serverIp}:${s.botState.serverPort || 25565}`
                  : 'Not configured';

                return (
                  <button
                    key={slotId}
                    type="button"
                    onClick={() => selectSlot(slotId, true)}
                    className={`w-full text-left p-3 rounded-xl border-2 transition-all cursor-pointer space-y-2 ${
                      isActive
                        ? 'bg-gradient-to-r from-cyan-950/90 via-[#192231] to-[#141d2b] border-cyan-400 shadow-lg shadow-cyan-950/40'
                        : 'bg-[#171922] border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className={`p-1.5 rounded-md border shrink-0 ${
                            isActive
                              ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300'
                              : 'bg-slate-800/70 border-slate-700 text-slate-400'
                          }`}
                        >
                          <BotIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-pixel uppercase text-slate-400">
                              Slot {idx + 1}
                            </span>
                            {isActive && (
                              <span className="text-[8px] font-mono bg-cyan-400 text-black px-1 py-0.5 rounded font-black leading-none">
                                ACTIVE
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-bold text-white truncate">
                            {s.botState.username || `Bot ${idx + 1}`}
                          </div>
                        </div>
                      </div>
                      {unread > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-mc-green text-black text-[10px] font-mono font-black flex items-center justify-center shrink-0">
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
                      <span className="text-[10px] font-mono text-slate-400 truncate">
                        {serverLabel}
                      </span>
                      {renderTabBadge(slotId)}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Bot Action */}
            {currentSlot.botState.status !== 'offline' && (
              <button
                type="button"
                onClick={() => {
                  setIsSidebarOpen(false);
                  handleDisconnectBot();
                }}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-pixel bg-amber-950/50 hover:bg-amber-900/80 border border-amber-600/70 text-amber-300 rounded-lg cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>Switch / Stop</span>
              </button>
            )}

            {/* Settings & Extras */}
            <div className="space-y-3 pt-3 border-t border-mc-border">
              <div className="text-[10px] font-pixel uppercase tracking-wider text-slate-400 px-0.5">
                Controller & Effects
              </div>

              <div className="bg-[#101115] border border-mc-border rounded-lg p-3 space-y-2">
                <div className="text-[10px] font-mono text-slate-400">Authorized Controller (IGN)</div>
                {isEditingOwner ? (
                  <div className="space-y-1.5">
                    <form onSubmit={handleSaveOwnerIgn} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={ownerInput}
                        onChange={(e) => {
                          setOwnerInput(e.target.value);
                          if (ownerError) setOwnerError(null);
                        }}
                        maxLength={16}
                        autoFocus
                        className="flex-1 min-w-0 px-2.5 py-1.5 bg-black border border-cyan-500 text-cyan-300 rounded font-mono text-base outline-none"
                      />
                      <button type="submit" className="text-mc-green text-xs font-mono font-bold px-2 py-1 shrink-0 cursor-pointer">
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOwnerError(null);
                          setIsEditingOwner(false);
                        }}
                        className="text-slate-500 hover:text-slate-300 text-xs px-1.5 py-1 shrink-0 cursor-pointer"
                      >
                        ✕
                      </button>
                    </form>
                    {ownerError && (
                      <div className="text-[10px] font-mono text-red-400">{ownerError}</div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-mc-diamond flex items-center gap-1.5 text-sm font-mono font-bold truncate">
                      <Shield className="w-3.5 h-3.5 text-mc-diamond shrink-0" />
                      <span className="truncate">{userProfile.ownerIgn || 'Player'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        sounds.playClick();
                        setOwnerError(null);
                        setOwnerInput(userProfile.ownerIgn || 'Player');
                        setIsEditingOwner(true);
                      }}
                      className="flex items-center gap-1 text-[10px] font-mono text-slate-300 bg-[#1c1e26] border border-mc-border px-2 py-1 rounded cursor-pointer shrink-0"
                    >
                      <Settings className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={toggleSound}
                className={`w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-mono cursor-pointer ${
                  isMuted
                    ? 'bg-slate-900 border-slate-700 text-slate-400'
                    : 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                }`}
              >
                {isMuted ? <VolumeX className="w-4 h-4 shrink-0" /> : <Volume2 className="w-4 h-4 shrink-0" />}
                <span>{isMuted ? 'Sound FX: Muted' : 'Sound FX: On'}</span>
              </button>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => void toggleBackgroundNotify()}
                  className={`w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-mono cursor-pointer ${
                    bgNotifyEnabled
                      ? 'bg-cyan-950/60 border-cyan-600 text-cyan-200'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {bgNotifyEnabled ? <Bell className="w-4 h-4 shrink-0" /> : <BellOff className="w-4 h-4 shrink-0" />}
                  <span>{bgNotifyEnabled ? 'Background Alert: On' : 'Background Alert: Off'}</span>
                </button>
                <p className="text-[10px] font-mono text-slate-500 px-0.5 leading-snug">
                  {bgNotifyStatus ||
                    (bgNotifySupported
                      ? 'Shows a notification only while this tab is minimized so you can return & stop cleanly.'
                      : 'Needs http://127.0.0.1:3001 (on phone) or HTTPS for background notifications.')}
                </p>
              </div>
            </div>

            <div className="mt-auto pt-3 border-t border-mc-border/60 text-[10px] font-mono text-slate-500 leading-relaxed">
              Closing this browser tab does not stop your bots in the background.
            </div>
          </aside>
        </div>
      )}

      {/* Top Header: Constant sticky bar + tabs + vitals (< 768px), full dual-bot header on desktop (>= 768px) */}
      <header className="border-b border-mc-border bg-[#14151b] sticky top-0 z-30 shadow-md w-full min-w-0">
        {/* Mobile Compact Single-Row Top Bar (< 768px) */}
        <div className="md:hidden flex items-center justify-between gap-2 px-2.5 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] min-w-0">
          <button
            type="button"
            onClick={() => {
              sounds.playClick();
              setIsSidebarOpen(true);
            }}
            aria-label="Open bot menu"
            aria-expanded={isSidebarOpen}
            className="relative p-2 rounded-lg bg-[#1c1e26] hover:bg-[#252833] border border-mc-border text-slate-100 cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
            {otherUnreadChat > 0 && (
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-mc-green ring-2 ring-[#14151b]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              sounds.playClick();
              setIsSidebarOpen(true);
            }}
            className="flex-1 min-w-0 flex items-center justify-center gap-2 px-2 py-1 rounded-lg hover:bg-[#1c1e26]/70 transition-colors cursor-pointer"
            title="Tap to switch bots"
          >
            <span className="text-[10px] font-mono text-cyan-400 bg-cyan-950/60 border border-cyan-500/40 px-1.5 py-0.5 rounded shrink-0">
              {activeSlot === 'bot_1' ? 'S1' : 'S2'}
            </span>
            <span className="text-sm font-bold text-white truncate">
              {currentSlot.botState.username || (activeSlot === 'bot_1' ? 'Bot 1' : 'Bot 2')}
            </span>
            {renderTabBadge(activeSlot)}
          </button>

          <button
            type="button"
            onClick={toggleSound}
            aria-label={isMuted ? 'Enable sound effects' : 'Mute sound effects'}
            className={`p-2 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              isMuted
                ? 'bg-slate-800 border-slate-700 text-slate-500'
                : 'bg-emerald-950/60 border-emerald-800 text-emerald-400'
            }`}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>

        {/* Mobile Top Section Tabs + Always-Visible Health & Hunger (< 768px, when active bot is online/connecting) */}
        {currentSlot.botState.status !== 'offline' && (
          <>
            <nav
              aria-label="Dashboard sections"
              className="md:hidden grid grid-cols-4 bg-[#101116] border-t border-mc-border pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
            >
              {mobileTabs.map((tab) => {
                const active = mobileTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => selectMobileTab(tab.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex flex-col items-center justify-center gap-0.5 py-2 px-1 text-[10px] font-mono font-bold transition-colors cursor-pointer border-b-2 focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cyan-400/70 ${
                      active
                        ? 'text-cyan-300 border-cyan-400 bg-cyan-950/30'
                        : 'text-slate-400 border-transparent hover:text-slate-200'
                    }`}
                  >
                    {tab.badge}
                    {tab.icon}
                    <span className="leading-tight whitespace-nowrap">{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Compact Health & Hunger strip shown on every mobile tab */}
            <div
              aria-label="Bot health and hunger"
              className="md:hidden grid grid-cols-2 gap-3 px-3 py-1.5 bg-[#0c0d12] border-t border-mc-border/80 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Heart
                  className={`w-3.5 h-3.5 shrink-0 ${
                    clampedHealth <= 6
                      ? 'text-red-400 fill-red-500 animate-pulse'
                      : 'text-rose-400 fill-rose-500'
                  }`}
                />
                <div className="flex-1 h-2 bg-slate-800/90 rounded-full overflow-hidden border border-slate-700/70 min-w-0">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      clampedHealth <= 6
                        ? 'bg-gradient-to-r from-red-700 to-red-400'
                        : 'bg-gradient-to-r from-rose-600 to-rose-400'
                    }`}
                    style={{ width: `${healthPct}%` }}
                  />
                </div>
                <span className="text-[10px] font-mono font-bold tabular-nums text-rose-300 shrink-0">
                  {healthLabel}/20
                </span>
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <Drumstick
                  className={`w-3.5 h-3.5 shrink-0 ${
                    clampedFood <= 6 ? 'text-orange-400 animate-pulse' : 'text-amber-400'
                  }`}
                />
                <div className="flex-1 h-2 bg-slate-800/90 rounded-full overflow-hidden border border-slate-700/70 min-w-0">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      clampedFood <= 6
                        ? 'bg-gradient-to-r from-orange-700 to-orange-400'
                        : 'bg-gradient-to-r from-amber-600 to-yellow-400'
                    }`}
                    style={{ width: `${foodPct}%` }}
                  />
                </div>
                <span className="text-[10px] font-mono font-bold tabular-nums text-amber-300 shrink-0">
                  {foodLabel}/20
                </span>
              </div>
            </div>
          </>
        )}

        {/* Desktop / Tablet Full Header (>= 768px) */}
        <div className="hidden md:flex w-full max-w-[1920px] mx-auto px-6 py-2.5 flex-col xl:flex-row xl:flex-wrap xl:items-center xl:justify-between gap-3 min-w-0">
          <div className="flex flex-wrap items-center gap-4 xl:gap-6 min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 bg-[#252830] border border-mc-border flex items-center justify-center rounded shrink-0">
                <span className="text-base">🟩</span>
              </div>
              <div className="min-w-0">
                <h1 className="font-pixel text-xs text-slate-100 flex items-center gap-1.5 whitespace-nowrap">
                  CraftBot
                  <span className="text-[10px] font-mono text-mc-green bg-mc-green/10 px-1.5 py-0.5 rounded border border-mc-green/30">
                    24/7 Dual
                  </span>
                </h1>
              </div>
            </div>

            {/* TWO LARGE HIGH-VISIBILITY SIMULTANEOUS BOT TABS */}
            <div className="flex items-center bg-[#090a0e] p-1.5 rounded-xl border-2 border-mc-border gap-2 shadow-2xl min-w-0">
              {/* Tab: Bot 1 */}
              <button
                onClick={() => selectSlot('bot_1')}
                className={`relative flex items-center gap-3 px-5 py-2.5 rounded-lg transition-all cursor-pointer font-sans min-w-0 ${
                  activeSlot === 'bot_1'
                    ? 'bg-gradient-to-r from-cyan-950/90 via-[#192231] to-[#141d2b] text-white border-2 border-cyan-400 shadow-lg shadow-cyan-950/60 ring-2 ring-cyan-400/30'
                    : 'bg-[#12141c]/80 text-slate-400 hover:text-slate-100 hover:bg-[#181a24] border-2 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className={`p-1.5 rounded-md border shrink-0 ${activeSlot === 'bot_1' ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300' : 'bg-slate-800/60 border-slate-700 text-slate-500'}`}>
                  <BotIcon className="w-5 h-5" />
                </div>
                <div className="text-left min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-pixel uppercase tracking-wider text-slate-400 whitespace-nowrap">Slot 1</span>
                    {activeSlot === 'bot_1' && (
                      <span className="text-[9px] font-mono bg-cyan-400 text-black px-1.5 py-0.5 rounded font-black tracking-wider whitespace-nowrap">
                        ACTIVE TAB
                      </span>
                    )}
                  </div>
                  <div className="text-base font-bold text-white tracking-tight truncate">
                    {slots.bot_1.botState.username || 'Bot 1'}
                  </div>
                </div>
                <div className="ml-2 shrink-0">
                  {renderTabBadge('bot_1')}
                </div>
              </button>

              {/* Tab: Bot 2 */}
              <button
                onClick={() => selectSlot('bot_2')}
                className={`relative flex items-center gap-3 px-5 py-2.5 rounded-lg transition-all cursor-pointer font-sans min-w-0 ${
                  activeSlot === 'bot_2'
                    ? 'bg-gradient-to-r from-cyan-950/90 via-[#192231] to-[#141d2b] text-white border-2 border-cyan-400 shadow-lg shadow-cyan-950/60 ring-2 ring-cyan-400/30'
                    : 'bg-[#12141c]/80 text-slate-400 hover:text-slate-100 hover:bg-[#181a24] border-2 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className={`p-1.5 rounded-md border shrink-0 ${activeSlot === 'bot_2' ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300' : 'bg-slate-800/60 border-slate-700 text-slate-500'}`}>
                  <BotIcon className="w-5 h-5" />
                </div>
                <div className="text-left min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-pixel uppercase tracking-wider text-slate-400 whitespace-nowrap">Slot 2</span>
                    {activeSlot === 'bot_2' && (
                      <span className="text-[9px] font-mono bg-cyan-400 text-black px-1.5 py-0.5 rounded font-black tracking-wider whitespace-nowrap">
                        ACTIVE TAB
                      </span>
                    )}
                  </div>
                  <div className="text-base font-bold text-white tracking-tight truncate">
                    {slots.bot_2.botState.username || 'Bot 2'}
                  </div>
                </div>
                <div className="ml-2 shrink-0">
                  {renderTabBadge('bot_2')}
                </div>
              </button>
            </div>
          </div>

          {/* Right Header Controls: Audio, Authorized Controller */}
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <button
              onClick={toggleSound}
              className={`flex p-1.5 rounded border transition-colors cursor-pointer ${
                isMuted
                  ? 'bg-slate-800 border-slate-700 text-slate-500'
                  : 'bg-emerald-950/60 border-emerald-800 text-emerald-400'
              }`}
              title={isMuted ? 'Sound FX Muted (Click to enable)' : 'Sound FX Active (Click to mute)'}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            <button
              onClick={() => void toggleBackgroundNotify()}
              className={`flex p-1.5 rounded border transition-colors cursor-pointer ${
                bgNotifyEnabled
                  ? 'bg-cyan-950/60 border-cyan-600 text-cyan-300'
                  : 'bg-slate-800 border-slate-700 text-slate-500 hover:text-slate-300'
              }`}
              title={
                bgNotifySupported
                  ? bgNotifyEnabled
                    ? 'Background Alert On (shown only while tab is hidden)'
                    : 'Enable Background Alert (shown only while tab is hidden)'
                  : 'Background alerts require http://127.0.0.1:3001 or HTTPS'
              }
            >
              {bgNotifyEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
            </button>

            <div className="flex items-center gap-2 text-xs font-mono text-slate-300 bg-[#101115] px-3 py-1.5 border border-mc-border rounded min-w-0 max-w-full">
              <span className="text-slate-500">Controller:</span>
              {isEditingOwner ? (
                <form onSubmit={handleSaveOwnerIgn} className="flex items-center gap-1.5 min-w-0" title={ownerError || undefined}>
                  <input
                    type="text"
                    value={ownerInput}
                    onChange={(e) => {
                      setOwnerInput(e.target.value);
                      if (ownerError) setOwnerError(null);
                    }}
                    maxLength={16}
                    autoFocus
                    className={`w-24 min-w-0 px-2 py-0.5 bg-black border ${ownerError ? 'border-red-500 text-red-300' : 'border-cyan-500 text-cyan-300'} rounded font-mono text-xs outline-none`}
                  />
                  <button type="submit" className="text-mc-green hover:underline text-xs px-1 py-0.5 shrink-0">Save</button>
                  <button
                    type="button"
                    onClick={() => {
                      setOwnerError(null);
                      setIsEditingOwner(false);
                    }}
                    className="text-slate-500 hover:text-slate-300 text-xs px-1 py-0.5 shrink-0"
                  >✕</button>
                </form>
              ) : (
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-mc-diamond flex items-center gap-1 font-bold truncate">
                    <Shield className="w-3 h-3 text-mc-diamond shrink-0" />
                    <span className="truncate">{userProfile.ownerIgn || 'Player'}</span>
                  </span>
                  <button
                    onClick={() => {
                      sounds.playClick();
                      setOwnerError(null);
                      setOwnerInput(userProfile.ownerIgn || 'Player');
                      setIsEditingOwner(true);
                    }}
                    title="Change Authorized In-Game Controller IGN"
                    className="text-slate-400 hover:text-slate-200 cursor-pointer p-1 shrink-0"
                  >
                    <Settings className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            {currentSlot.botState.status !== 'offline' && (
              <button
                onClick={handleDisconnectBot}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-pixel bg-amber-950/50 hover:bg-amber-900/80 border border-amber-600/70 text-amber-300 hover:text-amber-200 rounded shadow-sm transition-all cursor-pointer shrink-0"
                title={`Disconnect ${currentSlot.botState.username} and return to launcher`}
              >
                <RefreshCw className="w-3 h-3 text-amber-400 shrink-0" />
                <span>Switch / Stop</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area for the Selected Bot Slot */}
      <main className="flex-1 w-full max-w-[1920px] mx-auto p-2.5 md:p-6 pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3 md:space-y-5 min-w-0 overflow-x-clip">
        {currentSlot.botState.status === 'offline' ? (
          /* Current Slot is Offline -> Render Bot Launcher */
          <div className="max-w-xl mx-auto pt-2 sm:pt-6 min-w-0">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-1 text-[11px] sm:text-xs font-mono text-slate-400 px-1">
              <span>Configuring: <strong className="text-cyan-400">{activeSlot === 'bot_1' ? 'Slot 1 (Bot 1)' : 'Slot 2 (Bot 2)'}</strong></span>
              <span className="text-slate-500">24/7 Background Daemon</span>
            </div>
            <BotLauncher
              recentBotNames={userProfile.recentBotNames || []}
              recentServerIp={userProfile.recentServerIp || ''}
              recentServerIps={userProfile.recentServerIps || []}
              serverAlert={currentSlot.serverAlert}
              onLaunch={handleLaunchBot}
              isLaunching={currentSlot.isLaunching}
              onCancelLaunch={() => handleCancelLaunch(activeSlot)}
            />
          </div>
        ) : (
          /* Current Slot is Online or Connecting -> Tabbed on Mobile, All Visible on Desktop */
          <>
            {/* Compact clickable status alert pill when viewing a non-HUD tab on mobile */}
            {mobileTab !== 'hud' && hasHudAlert && (
              <button
                type="button"
                onClick={() => selectMobileTab('hud')}
                className={`md:hidden w-full flex items-center gap-2 px-3 py-2 rounded-lg border text-left text-[11px] font-mono cursor-pointer ${
                  isActiveNightSkip
                    ? 'bg-purple-950/60 border-purple-500/60 text-purple-200'
                    : currentSlot.botState.status === 'connecting'
                    ? 'bg-amber-950/60 border-amber-500/60 text-amber-200'
                    : 'bg-red-950/60 border-red-500/60 text-red-200'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full animate-pulse shrink-0 ${
                    isActiveNightSkip
                      ? 'bg-purple-400'
                      : currentSlot.botState.status === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-red-400'
                  }`}
                />
                <span className="truncate flex-1">
                  {isActiveNightSkip
                    ? 'Night Skip active — tap for HUD'
                    : currentSlot.botState.status === 'connecting'
                    ? 'Connecting / reconnecting — tap for HUD'
                    : currentSlot.serverAlert}
                </span>
              </button>
            )}

            {/* Top HUD: Health, Hunger, Coords, Status */}
            <div className={mobileTab === 'hud' ? 'block' : 'hidden md:block'}>
              <HUD
                botState={currentSlot.botState}
                onRetryConnect={handleRetryConnect}
                onChangeUsername={handleChangeUsername}
              />
            </div>

            {/* Controls & Automation */}
            <div className={mobileTab === 'controls' ? 'block' : 'hidden md:block'}>
              <ControlPanel
                ownerIgn={userProfile.ownerIgn || 'Player'}
                botUsername={currentSlot.botState.username}
                antiAfk={currentSlot.antiAfk}
                autoEat={currentSlot.autoEat}
                autoAttack={currentSlot.autoAttack}
                aiChat={currentSlot.aiChat}
                isSleeping={currentSlot.botState.isSleeping}
                isNightSkip={isActiveNightSkip}
                activeTimerRemaining={currentSlot.timerRemaining}
                onToggleAntiAfk={handleToggleAntiAfk}
                onToggleAutoEat={handleToggleAutoEat}
                onToggleAutoAttack={handleToggleAutoAttack}
                onToggleAiChat={handleToggleAiChat}
                onSleepInBed={handleSleepInBed}
                onWakeUp={handleWakeUp}
                onNightSkip={handleNightSkip}
                onFollowPlayer={handleFollowPlayer}
                onStopFollow={handleStopFollow}
                onSetTimer={handleSetTimer}
                onCancelTimer={handleCancelTimer}
                onDisconnect={handleDisconnectBot}
              />
            </div>

            {/* Split View: Live Chat & Inventory */}
            <div
              className={
                mobileTab === 'chat' || mobileTab === 'items'
                  ? 'grid grid-cols-1 xl:grid-cols-2 gap-4 md:gap-6 items-start min-w-0'
                  : 'hidden md:grid grid-cols-1 xl:grid-cols-2 gap-4 md:gap-6 items-start min-w-0'
              }
            >
              {/* Left Column: Live In-Game Chat */}
              <div className={mobileTab === 'chat' ? 'block min-w-0' : 'hidden md:block min-w-0'}>
                <LiveChat
                  messages={currentSlot.chatMessages}
                  onSendMessage={handleSendMessage}
                  onTriggerJoke={handleTriggerJoke}
                  botUsername={currentSlot.botState.username}
                  ownerIgn={userProfile.ownerIgn || 'Player'}
                  isTabActive={mobileTab === 'chat'}
                />
              </div>

              {/* Right Column: Interactive Minecraft Inventory with Quick Vitals */}
              <div className={mobileTab === 'items' ? 'block min-w-0' : 'hidden md:block min-w-0'}>
                <InventoryView
                  items={currentSlot.inventoryItems}
                  botState={currentSlot.botState}
                  onTossItem={handleTossItem}
                  onEquipItem={handleEquipItem}
                  onTossAll={handleTossAll}
                  onEatItem={handleEatItem}
                  onUseItem={handleUseItem}
                  onMoveItem={handleMoveItem}
                  onShareItem={handleShareItem}
                />
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
