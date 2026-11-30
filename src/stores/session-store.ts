import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { UserAccountItem, StoreItem, ShiftInfo } from '@/lib/types';

export interface ExtendedUserItem extends UserAccountItem {
  roleBadge?: string;
  initials?: string;
  storeName?: string;
}

interface SessionState {
  isLoggedIn: boolean;
  isStationLocked: boolean;
  user: ExtendedUserItem | null;
  store: StoreItem | null;
  shift: ShiftInfo | null;
  autoLockMinutes: number;
  isSidebarCollapsed: boolean;
  isMobileMenuOpen: boolean;
  isCommandPaletteOpen: boolean;
  isFullscreen: boolean;

  // Actions
  login: (user: ExtendedUserItem, store: StoreItem) => void;
  logout: () => void;
  lockStation: (reason?: string) => void;
  unlockStation: () => void;
  setUser: (user: ExtendedUserItem | null) => void;
  setStore: (store: StoreItem | null) => void;
  setShift: (shift: ShiftInfo | null) => void;
  setAutoLockMinutes: (minutes: number) => void;
  toggleSidebar: () => void;
  setMobileMenuOpen: (open: boolean) => void;
  toggleMobileMenu: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setFullscreen: (isFullscreen: boolean) => void;
  toggleFullscreen: () => void;

  // Role permissions (POS AppSession parity)
  isSuperAdmin: () => boolean;
  isStoreAdmin: () => boolean;
  isAdmin: () => boolean;
  isStaff: () => boolean;
  canUseShift: () => boolean;
  canAccessTreasury: () => boolean;
  canAccessReports: () => boolean;
  canAccessAiAdvisor: () => boolean;
  canAccessDashboard: () => boolean;
  canAccessStaff: () => boolean;
  canManageSettings: () => boolean;
  canManageUsers: () => boolean;
  canRefund: () => boolean;
  canAdjustStock: () => boolean;
  canEditProducts: () => boolean;
  canDeleteInbound: () => boolean;
  canViewBankBalance: () => boolean;
  canPayFromBank: () => boolean;
  canViewProfits: () => boolean;
  canAccessPurchases: () => boolean;
  canAccessBatches: () => boolean;
  canAccessStockAudit: () => boolean;
  canAccessExpenses: () => boolean;
  canAccessOnlineStock: () => boolean;
}

function notifyServerLogout(reason: string) {
  if (typeof window === 'undefined') return;
  try {
    void fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
  } catch {
    // Non-blocking
  }
}

export const useSessionStore = create<SessionState>()(
  persist(
    (set, get) => ({
      isLoggedIn: false,
      isStationLocked: true,
      user: null,
      store: null,
      shift: null,
      autoLockMinutes: 60,
      isSidebarCollapsed: false,
      isMobileMenuOpen: false,
      isCommandPaletteOpen: false,
      isFullscreen: false,

      login: (user, store) =>
        set({
          isLoggedIn: true,
          isStationLocked: false,
          user,
          store,
        }),

      logout: () => {
        notifyServerLogout('LOGOUT');
        set({
          isLoggedIn: false,
          isStationLocked: true,
          user: null,
          shift: null,
        });
      },

      lockStation: (reason = 'LOCK') => {
        notifyServerLogout(reason);
        set({
          isStationLocked: true,
        });
      },

      unlockStation: () =>
        set({
          isStationLocked: false,
        }),

      setUser: (user) => set({ user }),
      setStore: (store) => set({ store }),
      setShift: (shift) => set({ shift }),
      setAutoLockMinutes: (minutes) => set({ autoLockMinutes: minutes }),
      toggleSidebar: () => set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed })),
      setMobileMenuOpen: (open) => set({ isMobileMenuOpen: open }),
      toggleMobileMenu: () => set((state) => ({ isMobileMenuOpen: !state.isMobileMenuOpen })),
      setCommandPaletteOpen: (open) => set({ isCommandPaletteOpen: open }),
      toggleCommandPalette: () =>
        set((state) => ({ isCommandPaletteOpen: !state.isCommandPaletteOpen })),
      setFullscreen: (val: boolean) => set({ isFullscreen: val }),
      toggleFullscreen: async () => {
        if (typeof window === 'undefined') return;
        const doc = document as Document & {
          webkitFullscreenElement?: Element;
          mozFullScreenElement?: Element;
          msFullscreenElement?: Element;
          webkitExitFullscreen?: () => Promise<void>;
          mozCancelFullScreen?: () => Promise<void>;
          msExitFullscreen?: () => Promise<void>;
        };
        const isCurrentlyFs = !!(
          doc.fullscreenElement ||
          doc.webkitFullscreenElement ||
          doc.mozFullScreenElement ||
          doc.msFullscreenElement
        );

        try {
          if (!isCurrentlyFs) {
            const el = document.documentElement as HTMLElement & {
              webkitRequestFullscreen?: () => Promise<void>;
              mozRequestFullScreen?: () => Promise<void>;
              msRequestFullscreen?: () => Promise<void>;
            };
            if (el.requestFullscreen) {
              await el.requestFullscreen();
            } else if (el.webkitRequestFullscreen) {
              await el.webkitRequestFullscreen();
            } else if (el.mozRequestFullScreen) {
              await el.mozRequestFullScreen();
            } else if (el.msRequestFullscreen) {
              await el.msRequestFullscreen();
            }
            set({ isFullscreen: true });
          } else {
            if (doc.exitFullscreen) {
              await doc.exitFullscreen();
            } else if (doc.webkitExitFullscreen) {
              await doc.webkitExitFullscreen();
            } else if (doc.mozCancelFullScreen) {
              await doc.mozCancelFullScreen();
            } else if (doc.msExitFullscreen) {
              await doc.msExitFullscreen();
            }
            set({ isFullscreen: false });
          }
        } catch (err) {
          console.warn('[EyeNova] Browser fullscreen request error:', err);
          set((state) => ({ isFullscreen: !state.isFullscreen }));
        }
      },

      // Computed permissions (POS AppSession parity)
      isSuperAdmin: () => get().user?.role === 'SUPER_ADMIN',
      isStoreAdmin: () => get().user?.role === 'STORE_ADMIN' || get().user?.role === 'ADMIN',
      isAdmin: () =>
        get().user?.role === 'SUPER_ADMIN' ||
        get().user?.role === 'STORE_ADMIN' ||
        get().user?.role === 'ADMIN',
      isStaff: () => {
        const r = get().user?.role;
        return r === 'STAFF' || r === 'OPTOMETRIST';
      },
      canUseShift: () => Boolean(get().isLoggedIn && get().user && get().user?.role !== 'SUPER_ADMIN'),
      canAccessTreasury: () => get().isAdmin(),
      canAccessReports: () => get().isAdmin(),
      canAccessAiAdvisor: () => get().isAdmin(),
      canAccessDashboard: () => get().isAdmin(),
      canAccessStaff: () => get().isAdmin(),
      canManageSettings: () => get().isSuperAdmin(),
      canManageUsers: () => get().isSuperAdmin(),
      canRefund: () => get().isAdmin(),
      canAdjustStock: () => get().isAdmin(),
      canEditProducts: () => get().isAdmin(),
      canDeleteInbound: () => get().isAdmin(),
      canViewBankBalance: () => get().isAdmin(),
      canPayFromBank: () => get().isAdmin(),
      canViewProfits: () => get().isAdmin(),
      canAccessPurchases: () => get().isLoggedIn,
      canAccessBatches: () => get().isLoggedIn,
      canAccessStockAudit: () => get().isLoggedIn,
      canAccessExpenses: () => get().isLoggedIn,
      canAccessOnlineStock: () => get().isAdmin(),
    }),
    {
      name: 'eyenova-session-storage',
      version: 4,
      partialize: (state) => ({
        isLoggedIn: state.isLoggedIn,
        isStationLocked: state.isStationLocked,
        user: state.user,
        store: state.store,
        shift: state.shift,
        autoLockMinutes: state.autoLockMinutes,
        isSidebarCollapsed: state.isSidebarCollapsed,
      }),
    }
  )
);
