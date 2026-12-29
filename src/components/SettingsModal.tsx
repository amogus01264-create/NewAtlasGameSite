import React, { useState, useRef } from 'react';
import { UserProfile, TabCloakConfig } from '../types';
import { X, Volume2, VolumeX, RotateCcw, User, ShieldCheck, Upload, Settings, Trash2, Shield, ExternalLink, Check, Loader2, RotateCw, Download, FileJson } from 'lucide-react';
import { sounds } from '../services/soundEffects';
import { applyTabCloak, saveTabCloak } from '../services/tabCloak';
import { compressImageToDataUrl } from '../utils/imageCompressor';
import { MISSING_TEXTURE_DATA_URL } from '../utils/assets';

interface SettingsModalProps {
  userProfile: UserProfile;
  onUpdateProfile: (profile: UserProfile) => Promise<void> | void;
  isMuted: boolean;
  onToggleMute: () => void;
  cloakConfig: TabCloakConfig;
  onUpdateCloak: (config: TabCloakConfig) => void;
  onOpenFullCloak: () => void;
  onClearCustomGames: () => void;
  onResetData: () => void;
  onDeleteAccount?: (username: string) => Promise<void> | void;
  onOpenSafetyModal?: () => void;
  onExportBackup?: () => void;
  onImportBackup?: (rawJson: string) => { summary: string };
  savedProgressCount?: number;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  userProfile,
  onUpdateProfile,
  isMuted,
  onToggleMute,
  cloakConfig,
  onUpdateCloak,
  onOpenFullCloak,
  onClearCustomGames,
  onResetData,
  onDeleteAccount,
  onOpenSafetyModal,
  onExportBackup,
  onImportBackup,
  savedProgressCount = 0,
  onClose,
}) => {
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isUploadingPic, setIsUploadingPic] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveGamertag = async (e: React.FormEvent) => {
    e.preventDefault();
    // Both guests and registered accounts have locked gamertags
  };

  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so re-selecting the exact same file triggers onChange again
    e.target.value = '';
    setUploadError(null);
    setUploadSuccess(null);
    if (!file) return;

    if (file.size > 20 * 1024 * 1024) {
      setUploadError('Please select an image smaller than 20MB.');
      return;
    }

    setIsUploadingPic(true);
    try {
      const compressed = await compressImageToDataUrl(file, 128, 128, 0.8);
      await onUpdateProfile({ ...userProfile, gamerpic: compressed });
      setUploadSuccess(
        userProfile.isGuest
          ? 'Profile picture updated for this session!'
          : 'Custom profile picture saved & synced to Amethyst!'
      );
      sounds.playSelect();
    } catch (err: any) {
      console.warn('Avatar upload error:', err);
      setUploadError(err?.message || 'Could not upload custom profile picture. Try PNG, JPG, or WebP.');
      sounds.playBack();
    } finally {
      setIsUploadingPic(false);
    }
  };

  const handleResetAvatar = async () => {
    setUploadError(null);
    setUploadSuccess(null);
    setIsUploadingPic(true);
    try {
      await onUpdateProfile({ ...userProfile, gamerpic: MISSING_TEXTURE_DATA_URL });
      setUploadSuccess('Reset to default avatar.');
      sounds.playSelect();
    } catch (err: any) {
      setUploadError(err?.message || 'Could not reset profile picture.');
    } finally {
      setIsUploadingPic(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md select-none">
      <div className="relative w-full max-w-lg bg-[#161024] border border-[#32254c] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#1e1630] border-b border-[#32254c]">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-purple-300" />
            <h2 className="text-lg font-black text-white uppercase tracking-wider">
              Amethyst Settings
            </h2>
          </div>
          <button
            onClick={() => {
              sounds.playBack();
              onClose();
            }}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg bg-[#281e40] hover:bg-[#303a54]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5 overflow-y-auto max-h-[80vh]">
          {/* Profile Picture Upload & Gamertag */}
          <div className="p-4 bg-[#1e1632] rounded-xl border border-slate-700/60 space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-2">
                Custom Profile Picture
              </label>
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-xl overflow-hidden bg-slate-800 border-2 border-slate-600 shrink-0">
                  <img
                    src={userProfile.gamerpic || MISSING_TEXTURE_DATA_URL}
                    alt={userProfile.gamertag}
                    onError={(e) => {
                      e.currentTarget.src = MISSING_TEXTURE_DATA_URL;
                    }}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={isUploadingPic}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex items-center gap-1.5 py-1.5 px-3 bg-[#252d40] hover:bg-[#313c54] disabled:opacity-60 text-slate-200 text-xs font-bold rounded-lg border border-slate-600 transition-colors cursor-pointer"
                    >
                      {isUploadingPic ? (
                        <Loader2 className="w-3.5 h-3.5 text-purple-300 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-purple-300" />
                      )}
                      <span>{isUploadingPic ? 'Saving Image...' : 'Upload New Custom Image'}</span>
                    </button>
                    {userProfile.gamerpic !== MISSING_TEXTURE_DATA_URL && (
                      <button
                        type="button"
                        disabled={isUploadingPic}
                        onClick={handleResetAvatar}
                        className="flex items-center gap-1 py-1.5 px-2.5 bg-[#192030] hover:bg-[#232d42] text-slate-400 hover:text-white text-xs font-semibold rounded-lg border border-slate-700 transition-colors cursor-pointer"
                        title="Reset to default avatar"
                      >
                        <RotateCw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">
                    Upload any PNG, JPG, GIF, or WebP from your computer to update your profile picture.
                  </p>
                  {uploadError && (
                    <p className="text-[11px] text-red-400 font-semibold mt-1">
                      {uploadError}
                    </p>
                  )}
                  {uploadSuccess && (
                    <p className="text-[11px] text-emerald-400 font-semibold mt-1 flex items-center gap-1">
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{uploadSuccess}</span>
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Gamertag Display (locked for both guests and registered users) */}
            <form onSubmit={handleSaveGamertag} className="pt-2 border-t border-slate-700/60">
              <div className="flex items-center justify-between mb-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-300">
                  Amethyst Gamertag
                </label>
                <span className="text-[10px] text-amber-300/90 font-semibold">
                  {userProfile.isGuest ? 'Guest name (locked)' : 'Registered ID (locked)'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={userProfile.gamertag}
                    disabled
                    readOnly
                    className="w-full bg-[#141a28] opacity-70 cursor-not-allowed text-white text-sm font-bold pl-9 pr-3 py-2 rounded-lg border border-slate-700 focus:outline-none"
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-400 mt-1.5">
                {userProfile.isGuest
                  ? 'Guest names cannot be changed — sign in or create an account to choose a custom name and save game progress.'
                  : `Cloud sync active · ${savedProgressCount} game ${savedProgressCount === 1 ? 'save' : 'saves'} synced to your account.`}
              </p>
            </form>
          </div>

          {/* Tab Cloaker Disguise */}
          <div className="p-4 bg-[#1e1632] rounded-xl border border-slate-700/60 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-purple-300" />
                  <span>Tab Cloaker & Disguise</span>
                  {cloakConfig.preset !== 'none' && (
                    <span className="text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-1.5 py-0.5 rounded font-bold uppercase">
                      Active
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Change the browser tab name and icon to look like school or productivity apps.
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  sounds.playSelect();
                  onOpenFullCloak();
                }}
                className="text-xs text-purple-300 hover:text-purple-300 font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>Customize</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Quick Preset Buttons */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {[
                { id: 'none' as const, label: 'Default', icon: '/favicon.svg' },
                { id: 'classroom' as const, label: 'Classroom', icon: 'https://ssl.gstatic.com/classroom/favicon.png' },
                { id: 'drive' as const, label: 'Google Drive', icon: 'https://ssl.gstatic.com/images/branding/product/1x/drive_2020q4_32dp.png' },
                { id: 'docs' as const, label: 'Google Docs', icon: 'https://ssl.gstatic.com/docs/documents/images/kix-favicon7.ico' },
              ].map((item) => {
                const isActive = cloakConfig.preset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      sounds.playSelect();
                      const next: TabCloakConfig = { preset: item.id };
                      applyTabCloak(next);
                      saveTabCloak(next);
                      onUpdateCloak(next);
                    }}
                    className={`flex items-center gap-2 p-2 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                      isActive
                        ? 'bg-purple-950/50 border-purple-500 text-white shadow-sm ring-1 ring-purple-500/40'
                        : 'bg-[#151a28] hover:bg-[#221938] border-slate-700/80 text-slate-300'
                    }`}
                  >
                    <div className="w-4 h-4 shrink-0 flex items-center justify-center">
                      <img src={item.icon} alt="" className="w-3.5 h-3.5 object-contain" />
                    </div>
                    <span className="truncate">{item.label}</span>
                    {isActive && <Check className="w-3 h-3 text-purple-300 ml-auto shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sound Preferences */}
          <div className="flex items-center justify-between p-4 bg-[#1e1632] rounded-xl border border-slate-700/60">
            <div>
              <div className="text-sm font-bold text-slate-200">
                System Audio & Chimes
              </div>
              <div className="text-xs text-slate-400">
                Audio ticks, button clicks, and game launch sounds.
              </div>
            </div>

            <button
              onClick={onToggleMute}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                !isMuted
                  ? 'bg-emerald-600/20 text-emerald-400 border-emerald-500/50'
                  : 'bg-red-950/40 text-red-400 border-red-700/50'
              }`}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span>{isMuted ? 'Muted' : 'Sound On'}</span>
            </button>
          </div>

          {/* Library Backup & Restore (.json) */}
          {(onExportBackup || onImportBackup) && (
            <div className="p-4 bg-[#1e1632] rounded-xl border border-purple-500/30 space-y-3">
              <div>
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <FileJson className="w-4 h-4 text-purple-300" />
                  <span>Library Backup & Restore</span>
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Save your custom games, favorites, folders, recents, liked songs, playlists & Lite preset as a .json file.
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onExportBackup && (
                  <button
                    type="button"
                    onClick={() => {
                      sounds.playSelect();
                      onExportBackup();
                      setBackupMessage({ type: 'ok', text: 'Backup downloaded as amethyst-backup.json!' });
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Backup (.json)</span>
                  </button>
                )}

                {onImportBackup && (
                  <>
                    <input
                      ref={backupInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setBackupMessage(null);
                        try {
                          const text = await file.text();
                          const result = onImportBackup(text);
                          sounds.playSelect();
                          setBackupMessage({ type: 'ok', text: result.summary });
                        } catch (err: any) {
                          sounds.playBack();
                          setBackupMessage({
                            type: 'err',
                            text: err?.message || 'Could not import backup file.',
                          });
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => backupInputRef.current?.click()}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-[#252d40] hover:bg-[#313c54] border border-slate-600 text-slate-200 text-xs font-bold rounded-lg transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-purple-300" />
                      <span>Import Backup (.json)</span>
                    </button>
                  </>
                )}
              </div>

              {backupMessage && (
                <p
                  className={`text-[11px] font-semibold flex items-center gap-1 ${
                    backupMessage.type === 'ok' ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {backupMessage.type === 'ok' && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span>{backupMessage.text}</span>
                </p>
              )}
            </div>
          )}

          {/* Clear Custom Games Only */}
          <div className="p-4 bg-[#1e1632] rounded-xl border border-slate-700/60 flex items-center justify-between">
            <div>
              <div className="text-sm font-bold text-white">Clear Custom Games</div>
              <div className="text-xs text-slate-400">
                Removes only games you added. Preserves preset games like Geometry Dash.
              </div>
            </div>

            <button
              onClick={() => {
                sounds.playExplosion();
                onClearCustomGames();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-950/50 hover:bg-amber-900 border border-amber-700/60 text-amber-300 text-xs font-bold rounded-lg transition-colors cursor-pointer shrink-0"
              title="Clear all custom added games"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Custom</span>
            </button>
          </div>

          {/* Reset All Stored Data */}
          <div className="p-4 bg-[#1e1632] rounded-xl border border-slate-700/60 flex items-center justify-between">
            <div>
              <div className="text-sm font-bold text-white">Reset Stored Data</div>
              <div className="text-xs text-slate-400">
                Clears custom games and friends from your browser while preserving preset games.
              </div>
            </div>

            <button
              onClick={() => {
                sounds.playExplosion();
                onResetData();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-950/50 hover:bg-red-900 border border-red-700/60 text-red-300 text-xs font-bold rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>

          {/* Delete Account (Registered Users) */}
          {!userProfile.isGuest && onDeleteAccount && (
            <div className="p-4 bg-[#23171c] rounded-xl border border-red-800/60 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold text-red-300 flex items-center gap-2">
                    <Trash2 className="w-4 h-4 text-red-400" />
                    <span>Delete Account</span>
                    <span className="text-[10px] bg-red-950 px-1.5 py-0.5 rounded border border-red-700/60 text-red-400 font-bold uppercase">
                      Permanent
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Permanently delete account <strong className="text-slate-200">@{userProfile.gamertag}</strong> from the Amethyst cloud network, remove all friends, and wipe saved login data.
                  </div>
                </div>

                {!confirmDeleteOpen && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer shrink-0 shadow-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Account</span>
                  </button>
                )}
              </div>

              {confirmDeleteOpen && (
                <div className="p-3 bg-red-950/80 rounded-lg border border-red-700/80 space-y-2">
                  <p className="text-xs text-red-200 font-semibold">
                    Are you sure you want to delete your account? This action cannot be reversed.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isDeletingAccount}
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="px-3 py-1 bg-[#1e2332] text-slate-300 hover:text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isDeletingAccount}
                      onClick={async () => {
                        setIsDeletingAccount(true);
                        try {
                          await onDeleteAccount(userProfile.gamertag);
                        } finally {
                          setIsDeletingAccount(false);
                          setConfirmDeleteOpen(false);
                        }
                      }}
                      className="px-3 py-1 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{isDeletingAccount ? 'Deleting...' : 'Yes, Delete My Account'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Teacher & School IT Safety Verification */}
          {onOpenSafetyModal && (
            <div className="p-4 bg-[#141e2c] rounded-xl border border-emerald-600/30 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Teacher & IT Whitelist Guide</span>
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  View safety audits and copy an IT whitelist request for your teacher.
                </div>
              </div>

              <button
                onClick={() => {
                  sounds.playSelect();
                  onOpenSafetyModal();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <span>View Guide</span>
              </button>
            </div>
          )}

          {/* Footer note */}
          <div className="flex items-center justify-center gap-2 text-xs text-slate-500 pt-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>Amethyst Gaming Network · Sandboxed Storage</span>
          </div>
        </div>
      </div>
    </div>
  );
};
