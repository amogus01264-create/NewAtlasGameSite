import React, { useState } from 'react';
import { CustomGame, Friend, UserProfile, LiveStream } from '../types';
import { Plus, UserPlus, Play, Lock, Settings, Radio, Eye, ShieldCheck, Shuffle, TrendingUp } from 'lucide-react';
import { sounds } from '../services/soundEffects';
import { MISSING_TEXTURE_DATA_URL } from '../utils/assets';

interface HomeScreenProps {
  games: CustomGame[];
  friends: Friend[];
  userProfile: UserProfile;
  streams?: LiveStream[];
  onPlayGame: (game: CustomGame) => void;
  onWatchStream?: (stream: LiveStream) => void;
  onOpenAddGame: () => void;
  onOpenAddFriend: () => void;
  onOpenSettings: () => void;
  onViewAllGames: () => void;
  onViewAllFriends: () => void;
  onViewAllStreams?: () => void;
  onPromptSignIn?: () => void;
  onOpenSafetyModal?: () => void;
  onSurpriseMe?: () => void;
  recentGamesList?: CustomGame[];
  mostPlayedGames?: CustomGame[];
  hasActiveMusic?: boolean;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  games,
  friends,
  userProfile,
  streams = [],
  onPlayGame,
  onWatchStream,
  onOpenAddGame,
  onOpenAddFriend,
  onOpenSettings,
  onViewAllGames,
  onViewAllFriends,
  onViewAllStreams,
  onPromptSignIn,
  onOpenSafetyModal,
  onSurpriseMe,
  recentGamesList,
  mostPlayedGames = [],
  hasActiveMusic = false,
}) => {
  const [guestNoticeOpen, setGuestNoticeOpen] = useState(false);

  // Sort games: recorded recently played first, falling back to playedCount
  const sortedByPlays = [...games].sort((a, b) => (b.playedCount || 0) - (a.playedCount || 0));
  const recentGames =
    recentGamesList && recentGamesList.length > 0
      ? [...recentGamesList, ...sortedByPlays.filter((g) => !recentGamesList.some((r) => r.id === g.id))]
      : sortedByPlays;
  const mainRecent = recentGames[0];
  const subRecent1 = recentGames[1];
  const subRecent2 = recentGames[2];

  // Featured grid: top 6 most played games across the site (falling back to local games by play count)
  const featuredGames = (() => {
    const picked: CustomGame[] = [];
    const seen = new Set<string>();
    for (const g of mostPlayedGames) {
      if (picked.length >= 6) break;
      if (g && g.id && !seen.has(g.id)) {
        seen.add(g.id);
        picked.push(g);
      }
    }
    if (picked.length < 6) {
      for (const g of sortedByPlays) {
        if (picked.length >= 6) break;
        if (g && g.id && !seen.has(g.id)) {
          seen.add(g.id);
          picked.push(g);
        }
      }
    }
    return picked;
  })();

  // Active / online friends
  const activeFriends = friends.filter((f) => f.status === 'online' || f.status === 'playing');

  const handleAddFriendClick = () => {
    if (userProfile.isGuest) {
      sounds.playBack();
      setGuestNoticeOpen(true);
      return;
    }
    sounds.playSelect();
    onOpenAddFriend();
  };

  return (
    <div className="relative z-10 w-full px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3 select-none">
      {/* Guest Notice Modal */}
      {guestNoticeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#181c28] border border-amber-500/40 rounded-2xl p-6 max-w-sm w-full shadow-2xl text-center">
            <div className="w-12 h-12 rounded-full bg-amber-500/20 border border-amber-500/40 flex items-center justify-center mx-auto mb-3 text-amber-400">
              <Lock className="w-6 h-6" />
            </div>
            <h3 className="text-base font-black text-white uppercase tracking-wider mb-2">
              Sign In Required
            </h3>
            <p className="text-xs text-slate-300 mb-5 leading-relaxed">
              Guests cannot add friends. Create or log into an Amethyst account to add and connect with friends!
            </p>
            <div className="flex flex-col gap-2">
              {onPromptSignIn && (
                <button
                  onClick={() => {
                    setGuestNoticeOpen(false);
                    onPromptSignIn();
                  }}
                  className="w-full py-2.5 bg-[#8b5cf6] hover:bg-violet-600 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Sign Up or Log In
                </button>
              )}
              <button
                onClick={() => setGuestNoticeOpen(false)}
                className="w-full py-2 bg-[#22293a] hover:bg-[#2c364c] text-slate-300 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Continue as Guest
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3 Main Columns Layout (1:1 with Screenshot) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* ================= COLUMN 1: USER PROFILE & FRIEND ACTIVITY ================= */}
        <div className="lg:col-span-3 flex flex-col space-y-6">
          {/* User Gamertag Section */}
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-2 flex items-center justify-between">
              <span>{userProfile.gamertag}</span>
              {userProfile.isGuest && (
                <span className="text-[10px] text-amber-400 bg-amber-950/60 border border-amber-800/40 px-2 py-0.5 rounded font-bold uppercase">
                  Guest
                </span>
              )}
            </h2>

            {/* Profile Avatar Card */}
            <div
              onClick={() => {
                onOpenSettings();
              }}
              className="w-full aspect-[4/3] rounded-sm overflow-hidden bg-[#243444] border border-[#34485e] shadow-xl relative flex items-center justify-center group cursor-pointer"
              title="Click to edit profile or upload photo in Settings"
            >
              <img
                src={userProfile.gamerpic || MISSING_TEXTURE_DATA_URL}
                alt={userProfile.gamertag}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.src = MISSING_TEXTURE_DATA_URL;
                }}
                className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-300"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-90" />
              <div className="absolute bottom-2 left-2 text-[11px] font-bold text-white uppercase tracking-wider drop-shadow flex items-center justify-between w-[calc(100%-16px)]">
                <span>{userProfile.gamertag}</span>
                <span className="text-[10px] text-purple-300 opacity-0 group-hover:opacity-100 transition-opacity">
                  Edit Photo
                </span>
              </div>
            </div>
          </div>

          {/* Friend Activity Section */}
          <div className="flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                FRIEND ACTIVITY
              </h3>
              {userProfile.isGuest ? (
                <button
                  onClick={handleAddFriendClick}
                  className="text-xs text-slate-500 hover:text-amber-400 flex items-center gap-1 font-semibold cursor-pointer"
                  title="Sign in required to add friends"
                >
                  <Lock className="w-3 h-3 text-amber-400" />
                  <span>Add</span>
                </button>
              ) : (
                <button
                  onClick={handleAddFriendClick}
                  className="text-xs text-purple-300 hover:text-white flex items-center gap-1 font-semibold cursor-pointer"
                  title="Add a friend"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              )}
            </div>

            {/* Friends list or "Your friends are not online" (matches screenshot text) */}
            <div className="min-h-[140px] flex flex-col justify-center">
              {activeFriends.length === 0 ? (
                <div className="text-center py-6 px-3 bg-[#131924]/60 rounded border border-slate-800/80">
                  <p className="text-sm text-slate-400 font-medium">
                    Your friends are not online
                  </p>
                  {userProfile.isGuest ? (
                    <div className="mt-3 text-[11px] px-3 py-1.5 bg-amber-950/30 text-amber-400 font-semibold rounded border border-amber-800/40 inline-flex items-center gap-1.5">
                      <Lock className="w-3 h-3" /> Guests cannot add friends
                    </div>
                  ) : (
                    <button
                      onClick={handleAddFriendClick}
                      className="mt-3 text-xs px-3 py-1.5 bg-[#1e2738] hover:bg-[#28354c] text-purple-300 font-bold rounded border border-slate-700 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add Friend
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {activeFriends.slice(0, 3).map((friend) => (
                    <div
                      key={friend.id}
                      onClick={() => {
                        sounds.playSelect();
                        if (friend.currentGame) {
                          const target = games.find(
                            (g) => g.title.toLowerCase() === friend.currentGame?.toLowerCase()
                          );
                          if (target) onPlayGame(target);
                        }
                      }}
                      className="p-2.5 bg-[#181228] hover:bg-[#1f283a] rounded border border-slate-800 transition-all flex items-center justify-between cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full overflow-hidden bg-black border border-slate-700 relative shrink-0 flex items-center justify-center">
                          {friend.avatarPic ? (
                            <img
                              src={friend.avatarPic}
                              alt={friend.username}
                              onError={(e) => {
                                e.currentTarget.src = MISSING_TEXTURE_DATA_URL;
                              }}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div
                              className="w-full h-full flex items-center justify-center text-xs font-bold text-white shadow-inner"
                              style={{ backgroundColor: friend.avatarBg }}
                            >
                              {friend.username.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <span
                            className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border border-[#181228] ${
                              friend.status === 'playing'
                                ? 'bg-purple-600'
                                : 'bg-emerald-400'
                            }`}
                          />
                        </div>
                        <div>
                          <div className="text-xs font-bold text-white truncate max-w-[110px]">
                            {friend.username}
                          </div>
                          <div className="text-[10px] text-purple-300 font-medium">
                            {friend.status === 'playing'
                              ? `Playing ${friend.currentGame || 'Game'}`
                              : 'Online'}
                          </div>
                        </div>
                      </div>

                      {friend.status === 'playing' && (
                        <span className="text-[10px] px-2 py-0.5 bg-emerald-950 border border-emerald-700/60 text-emerald-300 font-bold rounded">
                          Join
                        </span>
                      )}
                    </div>
                  ))}

                  {friends.length > 3 && (
                    <button
                      onClick={onViewAllFriends}
                      className="text-xs text-slate-400 hover:text-white pt-1 cursor-pointer"
                    >
                      View all {friends.length} friends ›
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Live Streams Section (Twitch style live broadcasts) */}
          {streams.length > 0 && (
            <div className="flex flex-col pt-2 border-t border-slate-800/80">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-red-500 animate-pulse" />
                  <span>LIVE BROADCASTS</span>
                </h3>
                {onViewAllStreams && (
                  <button
                    onClick={onViewAllStreams}
                    className="text-xs text-red-400 hover:text-red-300 font-bold cursor-pointer"
                  >
                    View All ›
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {streams.slice(0, 2).map((s) => (
                  <div
                    key={s.id}
                    onClick={() => {
                      sounds.playLaunch();
                      if (onWatchStream) onWatchStream(s);
                    }}
                    className="p-2.5 bg-[#171c2a] hover:bg-[#20273a] border border-slate-800 hover:border-red-500/50 rounded-xl transition-all cursor-pointer flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative w-8 h-8 rounded-lg overflow-hidden bg-slate-800 border border-red-500/60 shrink-0">
                        <img src={s.streamerPic} alt="" className="w-full h-full object-cover" />
                        <span className="absolute bottom-0 right-0 w-2 h-2 rounded-full bg-red-500" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                          <span className="truncate">{s.streamer}</span>
                          <span className="text-[9px] bg-red-600 text-white font-extrabold px-1 rounded uppercase">
                            LIVE
                          </span>
                        </div>
                        <div className="text-[10px] text-purple-300 font-semibold truncate">
                          {s.gameTitle}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[10px] font-bold text-slate-300 bg-black/50 px-2 py-1 rounded shrink-0">
                      <Eye className="w-3 h-3 text-red-400" />
                      <span>{s.viewerCount || 1}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ================= COLUMN 2: RECENTLY PLAYED ================= */}
        <div className="lg:col-span-3 flex flex-col space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
            RECENTLY PLAYED
          </h2>

          {/* Large Main Card */}
          {mainRecent ? (
            <div
              onClick={() => {
                sounds.playLaunch();
                onPlayGame(mainRecent);
              }}
              className="atlas-tile group relative w-full aspect-square rounded-sm overflow-hidden bg-[#181228] border border-slate-700/70 cursor-pointer shadow-lg"
            >
              <img
                src={mainRecent.thumbnail}
                alt={mainRecent.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-90" />
              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between">
                <span className="text-sm font-black text-white uppercase tracking-wider drop-shadow truncate">
                  {mainRecent.title}
                </span>
                <div className="w-7 h-7 rounded bg-[#00B06F] flex items-center justify-center shadow opacity-0 group-hover:opacity-100 transition-opacity">
                  <Play className="w-3.5 h-3.5 fill-white text-white ml-0.5" />
                </div>
              </div>
            </div>
          ) : (
            <div
              onClick={onOpenAddGame}
              className="atlas-tile flex flex-col items-center justify-center w-full aspect-square rounded-sm bg-[#181228]/70 border-2 border-dashed border-slate-700 hover:border-[#8b5cf6] cursor-pointer p-4 text-center transition-colors"
            >
              <Plus className="w-10 h-10 text-[#8b5cf6] mb-2" />
              <span className="text-sm font-bold text-white uppercase">Add Your First Game</span>
              <span className="text-xs text-slate-400 mt-1">Paste any unblocked URL</span>
            </div>
          )}

          {/* Two Smaller Square Cards below it */}
          <div className="grid grid-cols-2 gap-3">
            {/* Sub Recent 1 */}
            {subRecent1 ? (
              <div
                onClick={() => {
                  sounds.playLaunch();
                  onPlayGame(subRecent1);
                }}
                className="atlas-tile group relative aspect-square rounded-sm overflow-hidden bg-[#181228] border border-slate-700/70 cursor-pointer shadow-md"
              >
                <img
                  src={subRecent1.thumbnail}
                  alt={subRecent1.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-90" />
                <div className="absolute bottom-1.5 left-2 right-2">
                  <span className="text-xs font-bold text-white truncate block drop-shadow">
                    {subRecent1.title}
                  </span>
                </div>
              </div>
            ) : (
              <div
                onClick={onOpenAddGame}
                className="atlas-tile flex flex-col items-center justify-center aspect-square rounded-sm bg-[#181228]/50 border border-slate-800 hover:border-[#8b5cf6] cursor-pointer text-slate-400 hover:text-white"
              >
                <Plus className="w-5 h-5 mb-1 text-purple-300" />
                <span className="text-[11px] font-bold">Add Game</span>
              </div>
            )}

            {/* Sub Recent 2 */}
            {subRecent2 ? (
              <div
                onClick={() => {
                  sounds.playLaunch();
                  onPlayGame(subRecent2);
                }}
                className="atlas-tile group relative aspect-square rounded-sm overflow-hidden bg-[#181228] border border-slate-700/70 cursor-pointer shadow-md"
              >
                <img
                  src={subRecent2.thumbnail}
                  alt={subRecent2.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-90" />
                <div className="absolute bottom-1.5 left-2 right-2">
                  <span className="text-xs font-bold text-white truncate block drop-shadow">
                    {subRecent2.title}
                  </span>
                </div>
              </div>
            ) : (
              <div
                onClick={onOpenAddGame}
                className="atlas-tile flex flex-col items-center justify-center aspect-square rounded-sm bg-[#181228]/50 border border-slate-800 hover:border-[#8b5cf6] cursor-pointer text-slate-400 hover:text-white"
              >
                <Plus className="w-5 h-5 mb-1 text-purple-300" />
                <span className="text-[11px] font-bold">Add Game</span>
              </div>
            )}
          </div>

          {/* Centered '...' More Button */}
          <div className="flex justify-center pt-1">
            <button
              onClick={() => {
                sounds.playSelect();
                onViewAllGames();
              }}
              className="px-5 py-1 bg-[#374556]/80 hover:bg-[#475970] rounded-sm text-white font-black tracking-widest text-xs transition-colors shadow cursor-pointer"
              title="View all games"
            >
              ···
            </button>
          </div>
        </div>

        {/* ================= COLUMN 3: FEATURED / MOST PLAYED GAMES (3x2 Grid) ================= */}
        <div className="lg:col-span-6 flex flex-col space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                FEATURED
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-300/80 uppercase tracking-wide">
                <TrendingUp className="w-3 h-3" />
                Most Played
              </span>
            </div>
            <div className="flex items-center gap-3">
              {onSurpriseMe && (
                <button
                  type="button"
                  onClick={() => {
                    sounds.playLaunch();
                    onSurpriseMe();
                  }}
                  className="text-xs text-emerald-300 hover:text-white font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  title="Launch a random game"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  <span>Surprise Me</span>
                </button>
              )}
              <button
                onClick={onOpenAddGame}
                className="text-xs text-[#8b5cf6] hover:text-white font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Custom Game</span>
              </button>
            </div>
          </div>

          {/* 3x2 Grid */}
          <div className="grid grid-cols-3 gap-3">
            {/* Slot 1 to 6 */}
            {Array.from({ length: 6 }).map((_, index) => {
              const game = featuredGames[index];

              if (game) {
                const playTotal = Math.max(0, Math.round(Number(game.playedCount) || 0));
                return (
                  <div
                    key={game.id}
                    onClick={() => {
                      sounds.playLaunch();
                      onPlayGame(game);
                    }}
                    className="atlas-tile group relative aspect-square rounded-sm overflow-hidden bg-[#181228] border border-slate-700/70 cursor-pointer shadow-lg"
                  >
                    <img
                      src={game.thumbnail || MISSING_TEXTURE_DATA_URL}
                      alt={game.title}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (game.fallbackThumbnail && img.src !== game.fallbackThumbnail) {
                          img.src = game.fallbackThumbnail;
                        } else if (img.src !== MISSING_TEXTURE_DATA_URL) {
                          img.src = MISSING_TEXTURE_DATA_URL;
                        }
                      }}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent opacity-85 group-hover:opacity-95 transition-opacity" />
                    <div className="absolute bottom-2 left-2 right-2">
                      <span className="text-xs font-black text-white uppercase truncate block drop-shadow">
                        {game.title}
                      </span>
                      {playTotal > 0 && (
                        <span className="text-[10px] font-semibold text-violet-200/90 tabular-nums drop-shadow block mt-0.5">
                          {playTotal.toLocaleString()} {playTotal === 1 ? 'play' : 'plays'}
                        </span>
                      )}
                    </div>

                    {/* Quick Play Icon on Hover */}
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                      <div className="w-8 h-8 rounded-full bg-[#00B06F] flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-white text-white ml-0.5" />
                      </div>
                    </div>
                  </div>
                );
              }

              // Empty slot: Add Game Card
              return (
                <div
                  key={`empty-${index}`}
                  onClick={onOpenAddGame}
                  className="atlas-tile flex flex-col items-center justify-center aspect-square rounded-sm bg-[#161d2a]/50 border border-slate-800 hover:border-[#8b5cf6] cursor-pointer text-slate-400 hover:text-white transition-all p-2 text-center"
                >
                  <Plus className="w-6 h-6 text-[#8b5cf6] mb-1" />
                  <span className="text-xs font-bold uppercase">Add Game</span>
                </div>
              );
            })}
          </div>

          {/* Bottom Right '...' Button */}
          <div className="flex justify-end pt-1">
            <button
              onClick={() => {
                sounds.playSelect();
                onViewAllGames();
              }}
              className="px-5 py-1 bg-[#374556]/80 hover:bg-[#475970] rounded-sm text-white font-black tracking-widest text-xs transition-colors shadow cursor-pointer"
              title="Browse all games"
            >
              ···
            </button>
          </div>
        </div>
      </div>

      {/* ================= BOTTOM RIGHT: SETTINGS & SAFETY ================= */}
      <div className={`fixed ${hasActiveMusic ? 'bottom-24' : 'bottom-4'} right-6 z-20 flex items-center gap-2 transition-all`}>
        {onOpenSafetyModal && (
          <button
            onClick={() => {
              sounds.playSelect();
              onOpenSafetyModal();
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161024]/90 hover:bg-[#1e2436] border border-emerald-600/40 shadow-lg text-emerald-300 hover:text-white transition-all cursor-pointer group focus:outline-none"
            title="Teacher & School IT Safety Verification"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-400 group-hover:scale-110 transition-transform" />
            <span className="text-xs font-bold tracking-wide hidden sm:inline">
              Safe for School / IT Info
            </span>
          </button>
        )}

        <button
          onClick={() => {
            sounds.playSelect();
            onOpenSettings();
          }}
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#161024]/90 hover:bg-[#1e2436] border border-slate-700/60 shadow-lg text-slate-300 hover:text-white transition-all cursor-pointer group focus:outline-none"
        >
          <Settings className="w-4 h-4 text-purple-300 group-hover:rotate-45 transition-transform" />
          <span className="text-xs font-bold tracking-wide">
            Settings
          </span>
        </button>
      </div>
    </div>
  );
};
