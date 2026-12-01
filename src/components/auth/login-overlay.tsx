'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Image from 'next/image';
import { useSessionStore } from '@/stores/session-store';
import {
  Store,
  KeyRound,
  Delete,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { SearchableSelect } from '@/components/shared/searchable-select';

interface UserOption {
  id: string;
  username: string;
  fullName: string;
  role: string;
  roleBadge: string;
  initials: string;
  storeId: string | null;
  storeName: string;
}

interface StoreOption {
  id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
}

export function LoginOverlay() {
  const { login } = useSessionStore();

  const [users, setUsers] = useState<UserOption[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [selectedUser, setSelectedUser] = useState<UserOption | null>(null);
  const [selectedStore, setSelectedStore] = useState<StoreOption | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function fetchUsersAndStores() {
      try {
        const res = await fetch('/api/auth/users');
        const data = await res.json();
        if (cancelled) return;
        if (data.users && data.users.length > 0) {
          setUsers(data.users);
          const defaultUser =
            data.users.find((u: UserOption) => u.username === 'staff') || data.users[0];
          setSelectedUser(defaultUser);
        }
        if (data.stores && data.stores.length > 0) {
          setStores(data.stores);
          setSelectedStore(data.stores[0]);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to load login users:', err);
          setErrorMessage('Could not connect to database. Please retry.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    fetchUsersAndStores();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredUsers = useMemo(() => {
    if (!selectedStore) return users;
    return users.filter(
      (u) => !u.storeId || u.role === 'SUPER_ADMIN' || u.storeId === selectedStore.id
    );
  }, [users, selectedStore]);

  const activeUser = useMemo(() => {
    if (filteredUsers.length === 0) return selectedUser;
    if (selectedUser && filteredUsers.some((u) => u.id === selectedUser.id)) {
      return selectedUser;
    }
    return filteredUsers.find((u) => u.username === 'staff') || filteredUsers[0];
  }, [filteredUsers, selectedUser]);

  const handleDigit = useCallback((digit: string) => {
    setPinInput((prev) => (prev.length < 8 ? prev + digit : prev));
    setErrorMessage('');
  }, []);

  const handleBackspace = useCallback(() => {
    setPinInput((prev) => prev.slice(0, -1));
    setErrorMessage('');
  }, []);

  const handleClear = useCallback(() => {
    setPinInput('');
    setErrorMessage('');
  }, []);

  const handleLoginSubmit = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!activeUser) {
        setErrorMessage('Please select an operator profile.');
        return;
      }
      if (!pinInput) {
        setErrorMessage('Please enter your security PIN.');
        return;
      }

      setSubmitting(true);
      setErrorMessage('');

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: activeUser.id,
            pinCode: pinInput,
            storeId: selectedStore?.id || 'STORE-MAIN',
          }),
        });

        const data = await res.json();

        if (res.ok && data.success) {
          login(data.user, data.store || selectedStore!);
        } else {
          setErrorMessage(data.error || 'Authentication failed. Please check your PIN.');
          setPinInput('');
        }
      } catch (err) {
        console.error('Login error:', err);
        setErrorMessage('Network connection error during sign in.');
      } finally {
        setSubmitting(false);
      }
    },
    [activeUser, selectedStore, pinInput, login]
  );

  // Physical Keyboard Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && target.tagName === 'INPUT' && target.id !== 'pin-input-field') return;

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleClear();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleLoginSubmit();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleDigit, handleBackspace, handleClear, handleLoginSubmit]);

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 md:p-6 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-[#E2E8F0] w-full max-w-4xl flex flex-col md:flex-row shadow-2xl my-auto max-h-[94dvh] md:max-h-none overflow-y-auto md:overflow-hidden">
        {/* Mobile Header Banner (< md) */}
        <div className="md:hidden bg-[#0B1220] px-4 py-3 border-b border-[#1E293B] flex items-center justify-between shrink-0 text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white p-1 flex items-center justify-center shrink-0">
              <Image
                src="/logo.png"
                alt="EyeNova Optics"
                width={20}
                height={20}
                className="object-contain"
              />
            </div>
            <div className="min-w-0">
              <h2 className="font-semibold text-xs tracking-tight text-white truncate">
                EyeNova Optics
              </h2>
              <p className="text-[11px] text-slate-400 font-mono truncate">
                {selectedStore?.name || 'Retail Register'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#131C2E] border border-[#1E293B] text-emerald-300 text-[11px] font-mono shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>Online</span>
          </div>
        </div>

        {/* Desktop Obsidian Command Brand Column (>= md) */}
        <div className="hidden md:flex md:w-60 bg-[#0B1220] text-slate-200 p-5 flex-col justify-between border-r border-[#1E293B] shrink-0">
          <div className="space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-white p-1.5 flex items-center justify-center shrink-0 shadow-xs">
                <Image
                  src="/logo.png"
                  alt="EyeNova Optics"
                  width={22}
                  height={22}
                  className="object-contain"
                />
              </div>
              <div className="min-w-0">
                <h2 className="font-semibold text-sm tracking-tight text-white truncate">
                  EyeNova Optics
                </h2>
                <p className="text-[11px] text-sky-400 font-mono tracking-wide truncate">
                  Precision Retail ERP
                </p>
              </div>
            </div>

            <div className="p-3 bg-[#131C2E] rounded-xl border border-[#1E293B] space-y-1">
              <div className="flex items-center gap-1.5 text-slate-400 text-[11px] font-mono uppercase tracking-wider">
                <Store size={11} className="text-sky-400 shrink-0" />
                <span>Active Branch</span>
              </div>
              <div className="font-semibold text-xs text-white leading-snug line-clamp-2">
                {selectedStore?.name || 'EyeNova Optical'}
              </div>
              <div className="text-[11px] text-slate-400 font-mono truncate">
                {selectedStore?.code || 'ST-01'}
              </div>
            </div>

            <div className="space-y-2 text-[11px] text-slate-300">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                <span className="truncate">Database Connected</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
                <span className="truncate font-mono">0–9 Keys + Enter Supported</span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#1E293B] text-[11px] text-slate-500 font-mono flex items-center justify-between">
            <span>EyeNova POS</span>
            <span>Qatar (QAR)</span>
          </div>
        </div>

        {/* Right Form Area */}
        <div className="flex-1 p-4 sm:p-5 md:p-6 flex flex-col justify-between bg-white text-[#0B1220] min-w-0">
          <div>
            {/* Header with Store Selector */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[#E2E8F0]">
              <div className="min-w-0">
                <h1 className="text-sm font-semibold text-[#0B1220]">Cashier Sign In</h1>
                <p className="text-[11px] text-slate-500">
                  Select operator profile and enter security PIN
                </p>
              </div>

              {stores.length > 0 && (
                <div className="w-full sm:w-[275px] md:w-[290px] shrink-0">
                  <SearchableSelect
                    value={selectedStore?.id || ''}
                    onChange={(val) => {
                      const s = stores.find((st) => st.id === val);
                      if (s) {
                        setSelectedStore(s);
                        setErrorMessage('');
                      }
                    }}
                    options={stores.map((s) => ({
                      value: s.id,
                      label: s.name,
                      subtext: s.code,
                    }))}
                    placeholder="Select store..."
                    searchPlaceholder="Search store..."
                  />
                </div>
              )}
            </div>

            {/* Two Column Grid: Operators & PIN */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-5 pt-4">
              {/* Operator Profiles */}
              <div className="md:col-span-7 space-y-2">
                <div className="flex items-center justify-between min-h-[20px]">
                  <span className="text-[11px] font-medium text-slate-500">
                    Operator Profile
                  </span>
                  {!loading && filteredUsers.length > 0 && (
                    <span className="text-[11px] font-mono text-slate-400">
                      {filteredUsers.length} {filteredUsers.length === 1 ? 'profile' : 'profiles'}
                    </span>
                  )}
                </div>

                {loading ? (
                  <div className="py-6 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                    <Loader2 size={16} className="animate-spin text-[#1D4ED8]" />
                    <span>Loading profiles...</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-1.5 max-h-[168px] sm:max-h-[200px] md:max-h-[264px] overflow-y-auto p-1 -m-1">
                    {filteredUsers.map((u) => {
                      const isSelected = activeUser?.id === u.id;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setSelectedUser(u);
                            setErrorMessage('');
                          }}
                          className={`w-full min-h-[46px] px-3 py-2 rounded-xl border transition-colors text-left flex items-center justify-between gap-2.5 min-w-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/45 focus-visible:ring-offset-1 ${
                            isSelected
                              ? 'bg-[#0B1220] border-[#0B1220] text-white font-medium shadow-xs'
                              : 'bg-white border-[#E2E8F0] hover:bg-[#F8FAFC] hover:border-slate-300 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-mono font-semibold shrink-0 ${
                                isSelected
                                  ? 'bg-[#1D4ED8] text-white'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {u.initials}
                            </div>
                            <span className="text-xs truncate">{u.fullName}</span>
                          </div>

                          <span
                            className={`text-[11px] font-mono px-2 py-0.5 rounded-md border shrink-0 whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#131C2E] text-sky-300 border-[#1E293B]'
                                : 'bg-[#F8FAFC] text-slate-600 border-[#E2E8F0]'
                            }`}
                          >
                            {u.roleBadge}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Tactile PIN Keypad */}
              <div className="md:col-span-5 space-y-2">
                <div className="flex items-center min-h-[20px]">
                  <span className="text-[11px] font-medium text-slate-500">
                    Security PIN
                  </span>
                </div>

                {/* Masked PIN Dots */}
                <div className="h-11 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl flex items-center justify-center px-3">
                  {pinInput ? (
                    <div className="flex items-center gap-2.5">
                      {Array.from({ length: pinInput.length }).map((_, i) => (
                        <span
                          key={i}
                          className="inline-block w-3 h-3 rounded-full bg-[#1D4ED8] animate-in zoom-in-50 duration-100"
                        />
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400 font-mono text-center truncate px-2">
                      {activeUser
                        ? `Enter ${activeUser.fullName.split(' ')[0]}'s PIN`
                        : 'Select a profile first'}
                    </span>
                  )}
                </div>

                {/* Tactile Keypad */}
                <div className="grid grid-cols-3 gap-2 sm:gap-1.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      onClick={() => handleDigit(digit)}
                      className="h-13 sm:h-11 bg-[#F8FAFC] hover:bg-[#EFF6FF] active:scale-[0.97] border border-[#E2E8F0] hover:border-[#BFDBFE] rounded-xl text-base sm:text-sm font-mono font-semibold text-[#0B1220] transition cursor-pointer flex items-center justify-center touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
                    >
                      {digit}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={handleClear}
                    className="h-13 sm:h-11 bg-[#F8FAFC] hover:bg-slate-100 active:scale-[0.97] border border-[#E2E8F0] rounded-xl text-xs font-mono font-medium text-slate-600 transition cursor-pointer flex items-center justify-center touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
                  >
                    Clear
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDigit('0')}
                    className="h-13 sm:h-11 bg-[#F8FAFC] hover:bg-[#EFF6FF] active:scale-[0.97] border border-[#E2E8F0] hover:border-[#BFDBFE] rounded-xl text-base sm:text-sm font-mono font-semibold text-[#0B1220] transition cursor-pointer flex items-center justify-center touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
                  >
                    0
                  </button>

                  <button
                    type="button"
                    onClick={handleBackspace}
                    aria-label="Backspace"
                    className="h-13 sm:h-11 bg-[#F8FAFC] hover:bg-slate-100 active:scale-[0.97] border border-[#E2E8F0] rounded-xl flex items-center justify-center text-slate-600 transition cursor-pointer touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
                  >
                    <Delete size={17} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Actions & Error */}
          <div className="pt-3.5 sm:pt-4 border-t border-[#E2E8F0] space-y-2.5 mt-4">
            {errorMessage && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
                <AlertCircle size={14} className="shrink-0 text-rose-600" />
                <span className="flex-1">{errorMessage}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => handleLoginSubmit()}
              disabled={submitting || !activeUser || !pinInput}
              className={`w-full h-12 rounded-xl font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 focus-visible:ring-offset-1 ${
                submitting
                  ? 'bg-[#1E40AF] text-white cursor-wait shadow-xs'
                  : !activeUser || !pinInput
                    ? 'bg-slate-100 text-slate-500 border border-[#E2E8F0] cursor-not-allowed'
                    : 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white active:scale-[0.99] cursor-pointer shadow-xs'
              }`}
            >
              {submitting ? (
                <>
                  <Loader2 size={15} className="animate-spin text-sky-200" />
                  <span>Verifying PIN...</span>
                </>
              ) : (
                <>
                  <KeyRound size={15} className={!activeUser || !pinInput ? 'text-slate-400' : 'text-sky-100'} />
                  <span>Unlock POS Register</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
