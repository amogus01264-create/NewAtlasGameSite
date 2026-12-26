export type EmulatorFamily = 'nintendo' | 'playstation';

export interface EmulatorConsole {
  id: string;
  name: string;
  shortName: string;
  family: EmulatorFamily;
  year: number;
  ejsCore: string;
  extensions: string[];
  acceptAttr: string;
  biosRecommended?: string;
  accentHex: string;
  description: string;
  performanceNote: string;
  homebrewPlatform?: 'GB' | 'GBC' | 'GBA' | 'NES';
  homebrewHint?: string;
}

export const EMULATOR_CONSOLES: EmulatorConsole[] = [
  // ================= NINTENDO (PRE-GAMECUBE) =================
  {
    id: 'nes',
    name: 'Nintendo Entertainment System',
    shortName: 'NES',
    family: 'nintendo',
    year: 1985,
    ejsCore: 'fceumm',
    extensions: ['.nes', '.unf', '.zip'],
    acceptAttr: '.nes,.unf,.zip',
    accentHex: '#a855f7',
    description: '8-bit home console classics powered by the FCEUmm core in WebAssembly.',
    performanceNote: 'Full speed on any device.',
  },
  {
    id: 'fds',
    name: 'Famicom Disk System',
    shortName: 'FDS',
    family: 'nintendo',
    year: 1986,
    ejsCore: 'fceumm',
    extensions: ['.fds', '.zip'],
    acceptAttr: '.fds,.zip',
    biosRecommended: 'disksys.rom (required for most FDS games)',
    accentHex: '#c084fc',
    description: 'Disk-based Famicom add-on support via FCEUmm with optional BIOS upload.',
    performanceNote: 'Full speed on any device.',
  },
  {
    id: 'gb',
    name: 'Game Boy',
    shortName: 'GB',
    family: 'nintendo',
    year: 1989,
    ejsCore: 'gambatte',
    extensions: ['.gb', '.zip'],
    acceptAttr: '.gb,.zip',
    accentHex: '#8b5cf6',
    description: 'Original monochrome handheld powered by the accurate Gambatte core.',
    performanceNote: 'Full speed on any device.',
  },
  {
    id: 'snes',
    name: 'Super Nintendo (SNES)',
    shortName: 'SNES',
    family: 'nintendo',
    year: 1991,
    ejsCore: 'snes9x',
    extensions: ['.sfc', '.smc', '.fig', '.bs', '.zip'],
    acceptAttr: '.sfc,.smc,.fig,.bs,.zip',
    accentHex: '#9333ea',
    description: '16-bit Nintendo library running on Snes9x with save states and gamepad support.',
    performanceNote: 'Full speed on any device.',
  },
  {
    id: 'vb',
    name: 'Virtual Boy',
    shortName: 'VB',
    family: 'nintendo',
    year: 1995,
    ejsCore: 'beetle_vb',
    extensions: ['.vb', '.vboy', '.zip'],
    acceptAttr: '.vb,.vboy,.zip',
    accentHex: '#e11d48',
    description: '32-bit stereoscopic console emulated in 2D flat display via Beetle VB.',
    performanceNote: 'Smooth on modern browsers.',
  },
  {
    id: 'n64',
    name: 'Nintendo 64',
    shortName: 'N64',
    family: 'nintendo',
    year: 1996,
    ejsCore: 'mupen64plus_next',
    extensions: ['.n64', '.z64', '.v64', '.zip'],
    acceptAttr: '.n64,.z64,.v64,.zip',
    accentHex: '#7c3aed',
    description: '64-bit 3D Nintendo console running on Mupen64Plus-Next with analog controls.',
    performanceNote: 'Best on desktop Chrome or Edge with WebGL.',
  },
  {
    id: 'gbc',
    name: 'Game Boy Color',
    shortName: 'GBC',
    family: 'nintendo',
    year: 1998,
    ejsCore: 'gambatte',
    extensions: ['.gbc', '.gb', '.zip'],
    acceptAttr: '.gbc,.gb,.zip',
    accentHex: '#a855f7',
    description: 'Color handheld upgrade to Game Boy powered by Gambatte.',
    performanceNote: 'Full speed on any device.',
  },
  {
    id: 'gba',
    name: 'Game Boy Advance',
    shortName: 'GBA',
    family: 'nintendo',
    year: 2001,
    ejsCore: 'mgba',
    extensions: ['.gba', '.agb', '.zip'],
    acceptAttr: '.gba,.agb,.zip',
    accentHex: '#6366f1',
    description: '32-bit handheld powerhouse running on mGBA with crisp scaling and fast-forward.',
    performanceNote: 'Full speed on any device.',
  },
  {
    id: 'nds',
    name: 'Nintendo DS',
    shortName: 'DS',
    family: 'nintendo',
    year: 2004,
    ejsCore: 'melonds',
    extensions: ['.nds', '.zip'],
    acceptAttr: '.nds,.zip',
    biosRecommended: 'Optional (melonDS includes open-source fallback firmware)',
    accentHex: '#8b5cf6',
    description: 'Dual-screen handheld with mouse/touch support powered by melonDS.',
    performanceNote: 'Runs well on modern desktop browsers.',
  },

  // ================= PLAYSTATION (IN-BROWSER) =================
  {
    id: 'psx',
    name: 'PlayStation 1',
    shortName: 'PS1',
    family: 'playstation',
    year: 1995,
    ejsCore: 'pcsx_rearmed',
    extensions: ['.bin', '.cue', '.iso', '.pbp', '.chd', '.zip'],
    acceptAttr: '.bin,.cue,.iso,.pbp,.chd,.zip',
    biosRecommended: 'scph1001.bin or scph5501.bin (recommended for best compatibility)',
    accentHex: '#7c3aed',
    description: 'Original 32-bit PlayStation running on PCSX-ReARMed. Single-file .chd/.pbp works best.',
    performanceNote: 'Smooth on modern desktop browsers.',
  },
  {
    id: 'psp',
    name: 'PlayStation Portable',
    shortName: 'PSP',
    family: 'playstation',
    year: 2005,
    ejsCore: 'ppsspp',
    extensions: ['.iso', '.cso', '.pbp', '.zip'],
    acceptAttr: '.iso,.cso,.pbp,.zip',
    accentHex: '#6366f1',
    description: 'Sony handheld console powered by PPSSPP WebAssembly.',
    performanceNote: '2D & lighter 3D games work best in browser tabs.',
  },
];

export const EMULATOR_FAMILY_LABELS: Record<EmulatorFamily, string> = {
  nintendo: 'Nintendo',
  playstation: 'PlayStation',
};
