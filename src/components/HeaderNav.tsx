import React, { useState, useRef, useEffect } from 'react';
import { NavTab, UserProfile, TabCloakConfig } from '../types';
import { AtlasLogo } from './AtlasLogo';
import {
  Volume2,
  VolumeX,
  EyeOff,
  Plus,
  UserPlus,
  LogOut,
  Lock,
  Shield,
  Settings,
  Radio,
  Trash2,
  ChevronDown,
  User,
  AlertTriangle,
  Link2,
  Check,
  Download,
  Search,
} from 'lucide-react';
import { sounds } from '../services/soundEffects';
import { CLOAK_PRESETS } from '../services/tabCloak';
import { MISSING_TEXTURE_DATA_URL } from '../utils/assets';

interface HeaderNavProps {
  currentTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  userProfile: UserProfile;
  isMuted: boolean;
  onToggleMute: () => void;
  onTriggerStealth: () => void;
  onOpenAddGame: () => void;
  onOpenAddFriend: () => void;
  onOpenTabCloak: () => void;
  onOpenDownloadLite?: () => void;
  onOpenQuickSearch?: () => void;
  onOpenSettings: () => void;
  onOpenStartStream?: () => void;
  activeStreamsCount?: number;
  cloakConfig: TabCloakConfig;
  onLogOut: () => void;
  onDeleteAccount?: () => void;
  onPromptSignIn?: () => void;
}

export const HeaderNav: React.FC<HeaderNavProps> = ({
  currentTab,
  onTabChange,
  userProfile,
  isMuted,
  onToggleMute,
  onTriggerStealth,
  onOpenAddGame,
  onOpenAddFriend,
  onOpenTabCloak,
  onOpenDownloadLite,
  onOpenQuickSearch,
  onOpenSettings,
  onOpenStartStream,
  activeStreamsCount = 0,
  cloakConfig,
  onLogOut,
  onDeleteAccount,
  onPromptSignIn,
}) => {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [dataLinkState, setDataLinkState] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  const menuRef = useRef<HTMLDivElement>(null);
  const dataLinkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    if (accountMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    return () => {
      if (dataLinkTimerRef.current !== null) {
        window.clearTimeout(dataLinkTimerRef.current);
      }
    };
  }, []);

  const handleCopyDataLink = async () => {
    if (dataLinkState === 'copying') return;
    setDataLinkState('copying');
    if (dataLinkTimerRef.current !== null) {
      window.clearTimeout(dataLinkTimerRef.current);
    }

    try {
      const response = await fetch(window.location.href, { credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const rawHtml = await response.text();
      const baseOrigin = window.location.hostname.endsWith('run.app')
        ? 'https://atlas-gaming-site.onrender.com'
        : window.location.origin;
      const safeOrigin = baseOrigin
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const baseTag = `<base href="${safeOrigin}/">`;
      const htmlWithBase = /<head[^>]*>/i.test(rawHtml)
        ? rawHtml.replace(/<head[^>]*>/i, (match) => `${match}${baseTag}`)
        : `<head>${baseTag}</head>${rawHtml}`;

      // Safely encode UTF-8 HTML string into Base64 using TextEncoder + btoa()
      const bytes = new TextEncoder().encode(htmlWithBase);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const dataUrl = `data:text/html;base64,${btoa(binary)}`;

      let copied = false;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(dataUrl);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!copied) {
        const textarea = document.createElement('textarea');
        textarea.value = dataUrl;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      }

      if (!copied) {
        throw new Error('Clipboard write blocked');
      }

      sounds.playSelect();
      setDataLinkState('copied');
      dataLinkTimerRef.current = window.setTimeout(() => {
        setDataLinkState('idle');
      }, 3000);
    } catch {
      sounds.playBack();
      setDataLinkState('error');
      dataLinkTimerRef.current = window.setTimeout(() => {
        setDataLinkState('idle');
      }, 3000);
    }
  };
  const tabs: { key: NavTab; label: string; badge?: number }[] = [
    { key: 'HOME', label: 'HOME' },
    { key: 'GAMES', label: 'GAMES' },
    { key: 'EMULATORS', label: 'EMULATORS' },
    { key: 'MUSIC', label: 'MUSIC' },
    { key: 'STREAMS', label: 'STREAMS', badge: activeStreamsCount },
    { key: 'FRIENDS', label: 'FRIENDS' },
  ];

  const activePreset = CLOAK_PRESETS.find((p) => p.id === cloakConfig.preset);
  const isCloaked = cloakConfig.preset !== 'none';

  const handleAddFriendClick = () => {
    if (userProfile.isGuest) {
      sounds.playBack();
      if (onPromptSignIn) {
        onPromptSignIn();
      }
      return;
    }
    sounds.playSelect();
    onOpenAddFriend();
  };

  return (
    <header className="relative z-20 w-full px-3 sm:px-6 lg:px-8 pt-3 sm:pt-5 pb-2.5 sm:pb-3 flex flex-col gap-3 sm:gap-4 select-none">
      {/* Top Bar with Logo & Fast Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        {/* Left: Amethyst Wordmark Logo */}
        <div
          onClick={() => {
            sounds.playSelect();
            onTabChange('HOME');
          }}
          className="cursor-pointer flex items-center gap-2 shrink-0"
        >
          <span className="sm:hidden">
            <AtlasLogo size="sm" />
          </span>
          <span className="hidden sm:inline-flex">
            <AtlasLogo size="md" />
          </span>
        </div>

        {/* Right: Quick Actions (wraps cleanly on phones so nothing overflows) */}
        <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 min-w-0">
          {/* Global Quick Search Button */}
          {onOpenQuickSearch && (
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                onOpenQuickSearch();
              }}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-[#191226] hover:bg-[#251b38] border border-[#32254a] text-slate-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[34px]"
              title="Quick Search (Ctrl+K or /)"
            >
              <Search className="w-3.5 h-3.5 text-purple-300 shrink-0" />
              <span className="hidden lg:inline">Search</span>
              <kbd className="hidden xl:inline-block ml-0.5 px-1.5 py-0.5 text-[9px] font-bold text-slate-400 bg-[#120c1f] border border-[#34274f] rounded">
                Ctrl+K
              </kbd>
            </button>
          )}

          {/* Go Live / Start Stream Button */}
          {onOpenStartStream && (
            <button
              onClick={() => {
                sounds.playSelect();
                onOpenStartStream();
              }}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-red-600/20 hover:bg-red-600/30 border border-red-500/60 text-red-400 hover:text-red-300 text-xs font-bold rounded-lg transition-colors shadow-sm cursor-pointer whitespace-nowrap shrink-0 min-h-[34px]"
              title="Go Live: Stream your game to friends or public"
            >
              <Radio className="w-3.5 h-3.5 animate-pulse text-red-500 shrink-0" />
              <span className="hidden md:inline">Go Live</span>
            </button>
          )}

          {/* Add Game Button */}
          <button
            onClick={() => {
              sounds.playSelect();
              onOpenAddGame();
            }}
            className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 bg-[#8b5cf6]/20 hover:bg-[#8b5cf6]/35 border border-[#8b5cf6]/60 text-purple-200 text-xs font-bold rounded-lg transition-colors shadow-sm cursor-pointer whitespace-nowrap shrink-0 min-h-[34px]"
            title="Add Game"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Add Game</span>
          </button>

          {/* Add Friend Button */}
          {userProfile.isGuest ? (
            <button
              onClick={handleAddFriendClick}
              className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 bg-[#1b1429] hover:bg-[#251c38] border border-amber-500/30 text-amber-300 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[34px]"
              title="Guests cannot add friends. Click to sign in."
            >
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden sm:inline">Add Friend</span>
            </button>
          ) : (
            <button
              onClick={handleAddFriendClick}
              className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 bg-[#1b1429] hover:bg-[#251c38] border border-[#34274f] text-slate-200 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[34px]"
              title="Add Friend"
            >
              <UserPlus className="w-3.5 h-3.5 text-purple-300 shrink-0" />
              <span className="hidden sm:inline">Add Friend</span>
            </button>
          )}

          {/* Tab Cloaker Disguise Button */}
          <button
            onClick={() => {
              sounds.playSelect();
              onOpenTabCloak();
            }}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              isCloaked
                ? 'bg-emerald-950/40 hover:bg-emerald-900/60 border-emerald-500/50 text-emerald-300 ring-1 ring-emerald-500/30'
                : 'bg-[#1c152e] hover:bg-[#202b40] border-slate-700 text-slate-300'
            }`}
            title="Tab Cloaker: Disguise tab as Google Classroom, Drive, Docs, etc."
          >
            <Shield className={`w-3.5 h-3.5 ${isCloaked ? 'text-emerald-400' : 'text-purple-300'}`} />
            <span className="hidden sm:inline">
              {isCloaked ? (activePreset?.badge || 'Cloaked') : 'Cloak Tab'}
            </span>
            {isCloaked && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            )}
          </button>

          {/* Copy data: Link Button */}
          <button
            type="button"
            onClick={handleCopyDataLink}
            disabled={dataLinkState === 'copying'}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              dataLinkState === 'copied'
                ? 'bg-emerald-950/50 border-emerald-500/60 text-emerald-300'
                : dataLinkState === 'error'
                  ? 'bg-red-950/50 border-red-700/60 text-red-300'
                  : 'bg-[#1c152e] hover:bg-[#281e40] border-[#34274f] text-purple-200'
            }`}
            title="Copy this page as a self-contained Base64 data: URL"
          >
            {dataLinkState === 'copied' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Link2 className="w-3.5 h-3.5 text-purple-300 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {dataLinkState === 'copied'
                ? 'Copied! Paste in a new tab'
                : dataLinkState === 'copying'
                  ? 'Copying...'
                  : dataLinkState === 'error'
                    ? 'Copy failed'
                    : 'Copy data: Link'}
            </span>
          </button>

          {/* Download Lite HTML Button */}
          {onOpenDownloadLite && (
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                onOpenDownloadLite();
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 bg-[#1c152e] hover:bg-[#281e40] border-[#34274f] text-purple-200 min-h-[34px]"
              title="Download a stripped-down Amethyst Lite HTML file with only your chosen games"
            >
              <Download className="w-3.5 h-3.5 text-purple-300 shrink-0" />
              <span className="hidden lg:inline">Download HTML</span>
            </button>
          )}

          {/* Panic / Stealth Button */}
          <button
            onClick={onTriggerStealth}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-red-950/40 hover:bg-red-900/60 border border-red-800/40 text-red-300 text-xs font-semibold rounded-lg transition-colors cursor-pointer min-h-[34px] shrink-0"
            title="School Panic Key (P or ~)"
          >
            <EyeOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
            <span className="hidden md:inline">Panic (P)</span>
          </button>

          {/* Settings Button */}
          <button
            onClick={() => {
              sounds.playSelect();
              onOpenSettings();
            }}
            className="p-1.5 bg-[#191226] hover:bg-[#251b38] text-slate-300 border border-[#32254a] rounded-lg transition-colors cursor-pointer"
            title="Amethyst Settings"
          >
            <Settings className="w-4 h-4 text-purple-300" />
          </button>

          {/* Sound Toggle */}
          <button
            onClick={onToggleMute}
            className="p-1.5 bg-[#191226] hover:bg-[#251b38] text-slate-300 border border-[#32254a] rounded-lg transition-colors cursor-pointer"
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? (
              <VolumeX className="w-4 h-4 text-red-400" />
            ) : (
              <Volume2 className="w-4 h-4 text-purple-300" />
            )}
          </button>

          {/* Interactive Account Profile Button & Dropdown */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => {
                sounds.playSelect();
                setAccountMenuOpen((prev) => !prev);
              }}
              className="flex items-center gap-2 pl-2 pr-2.5 py-1 bg-[#171126] hover:bg-[#1a2232] rounded-lg border border-slate-800 hover:border-slate-700 text-xs font-bold text-slate-200 transition-colors cursor-pointer group shadow-sm"
              title="Account Menu (Log Out, Delete Account, Profile)"
            >
              <div className="w-5 h-5 rounded-full overflow-hidden bg-black border border-purple-500/50 flex items-center justify-center shrink-0">
                <img
                  src={userProfile.gamerpic || MISSING_TEXTURE_DATA_URL}
                  alt={userProfile.gamertag}
                  onError={(e) => {
                    e.currentTarget.src = MISSING_TEXTURE_DATA_URL;
                  }}
                  className="w-full h-full object-cover"
                />
              </div>
              <span className="max-w-[100px] truncate">{userProfile.gamertag}</span>
              {userProfile.isGuest ? (
                <span className="text-[9px] bg-amber-950/80 border border-amber-800/40 text-amber-400 px-1 py-0.2 rounded font-bold uppercase">
                  Guest
                </span>
              ) : (
                <ChevronDown className="w-3 h-3 text-slate-400 group-hover:text-white transition-colors" />
              )}
            </button>

            {/* Account Popover Menu */}
            {accountMenuOpen && (
              <div className="absolute right-0 top-full mt-2 w-64 bg-[#141724] border border-[#2b3145] rounded-xl shadow-[0_15px_30px_rgba(0,0,0,0.8)] z-50 p-3 space-y-3 animate-in fade-in zoom-in-95 duration-100">
                {/* Profile Snapshot */}
                <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-800">
                  <div className="w-9 h-9 rounded-full overflow-hidden bg-black border border-purple-500/60 shrink-0">
                    <img
                      src={userProfile.gamerpic || MISSING_TEXTURE_DATA_URL}
                      alt={userProfile.gamertag}
                      onError={(e) => {
                        e.currentTarget.src = MISSING_TEXTURE_DATA_URL;
                      }}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                      <span>@{userProfile.gamertag}</span>
                      {userProfile.isGuest ? (
                        <span className="text-[8px] bg-amber-950 text-amber-400 border border-amber-700/60 px-1 rounded uppercase font-bold">
                          Guest
                        </span>
                      ) : (
                        <span className="text-[8px] bg-purple-600 text-purple-300 border border-purple-500/60 px-1 rounded uppercase font-bold">
                          Online
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {userProfile.isGuest ? 'Local guest session' : 'Amethyst Cloud Network Account'}
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="space-y-1.5">
                  {/* Log Out */}
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      sounds.playBack();
                      onLogOut();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-bold text-slate-200 hover:text-white bg-[#1a1f2e] hover:bg-[#232b40] rounded-lg transition-colors cursor-pointer text-left"
                  >
                    <LogOut className="w-4 h-4 text-purple-300 shrink-0" />
                    <span>Log Out / Switch Account</span>
                  </button>

                  {/* Delete Account (For Registered Accounts) */}
                  {!userProfile.isGuest && onDeleteAccount && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        sounds.playExplosion();
                        onDeleteAccount();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-bold text-red-300 hover:text-white bg-red-950/40 hover:bg-red-900/60 border border-red-800/40 rounded-lg transition-colors cursor-pointer text-left"
                    >
                      <Trash2 className="w-4 h-4 text-red-400 shrink-0" />
                      <div>
                        <div>Delete Account from Network</div>
                        <div className="text-[9px] text-red-400/80 font-normal">Permanently erase profile & friends</div>
                      </div>
                    </button>
                  )}

                  {/* If Guest: Prompt Sign Up */}
                  {userProfile.isGuest && onPromptSignIn && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onPromptSignIn();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-bold text-purple-300 hover:text-white bg-purple-950/40 hover:bg-purple-950/60 border border-purple-500/40 rounded-lg transition-colors cursor-pointer text-left"
                    >
                      <User className="w-4 h-4 text-purple-300 shrink-0" />
                      <div>
                        <div>Sign Up or Log In</div>
                        <div className="text-[9px] text-purple-300/80 font-normal">Unlock friends & saved data</div>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Quick Log Out Button */}
          <button
            onClick={() => {
              sounds.playBack();
              onLogOut();
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-[#1a1c22] hover:bg-red-950/50 hover:text-red-300 text-slate-300 border border-slate-800 rounded-lg text-xs font-bold transition-colors cursor-pointer"
            title={`Log Out of @${userProfile.gamertag}`}
          >
            <LogOut className="w-3.5 h-3.5 text-slate-400 hover:text-red-300" />
            <span className="hidden md:inline">Log Out</span>
          </button>

          {/* Quick Delete Account Button for Registered Users */}
          {!userProfile.isGuest && onDeleteAccount && (
            <button
              onClick={() => {
                sounds.playExplosion();
                onDeleteAccount();
              }}
              className="p-1.5 bg-red-950/30 hover:bg-red-900/50 text-red-400 hover:text-red-200 border border-red-800/40 rounded-lg transition-colors cursor-pointer"
              title={`Permanently delete @${userProfile.gamertag} from the Amethyst network`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <nav className="flex items-center gap-5 sm:gap-8 text-sm sm:text-lg font-bold tracking-wider overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1">
        {tabs.map((tab) => {
          const isActive = currentTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => {
                sounds.playBumper();
                onTabChange(tab.key);
              }}
              className={`relative py-1 transition-colors uppercase cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
                isActive
                  ? 'text-white border-b-[3px] border-[#a855f7]'
                  : 'text-purple-300/65 hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              {tab.key === 'STREAMS' && tab.badge !== undefined && tab.badge > 0 && (
                <span className="flex items-center gap-1 text-[10px] font-black px-1.5 py-0.2 rounded-full bg-red-600 text-white shadow-sm animate-pulse">
                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
