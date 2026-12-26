import React from 'react';

export const AtlasLogo: React.FC<{ className?: string; size?: 'sm' | 'md' | 'lg' | 'xl' }> = ({
  className = '',
  size = 'md',
}) => {
  const sizeClasses = {
    sm: { text: 'text-xl tracking-[0.14em]', icon: 'w-6 h-6' },
    md: { text: 'text-2xl tracking-[0.16em]', icon: 'w-7 h-7' },
    lg: { text: 'text-3xl tracking-[0.18em]', icon: 'w-9 h-9' },
    xl: { text: 'text-4xl sm:text-5xl tracking-[0.2em]', icon: 'w-11 h-11' },
  };

  return (
    <div className={`flex items-center gap-2.5 select-none whitespace-nowrap shrink-0 ${className}`}>
      {/* Faceted Amethyst Crystal Emblem */}
      <svg
        viewBox="0 0 36 36"
        className={`${sizeClasses[size].icon} shrink-0 drop-shadow-[0_4px_12px_rgba(139,92,246,0.45)]`}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="amethystTop" x1="6" y1="4" x2="30" y2="22" gradientUnits="userSpaceOnUse">
            <stop stopColor="#ddd6fe" />
            <stop offset="0.55" stopColor="#a78bfa" />
            <stop offset="1" stopColor="#7c3aed" />
          </linearGradient>
          <linearGradient id="amethystDeep" x1="18" y1="12" x2="18" y2="34" gradientUnits="userSpaceOnUse">
            <stop stopColor="#8b5cf6" />
            <stop offset="1" stopColor="#4c1d95" />
          </linearGradient>
        </defs>
        <path d="M18 2L31 11L26.5 29L18 34L9.5 29L5 11L18 2Z" fill="url(#amethystDeep)" />
        <path d="M18 2L31 11L18 17.5L5 11L18 2Z" fill="url(#amethystTop)" />
        <path d="M18 2L24 14.5L18 17.5L12 14.5L18 2Z" fill="#ede9fe" fillOpacity="0.45" />
        <path d="M5 11L18 17.5L9.5 29L5 11Z" fill="#a78bfa" fillOpacity="0.28" />
        <path d="M31 11L26.5 29L18 17.5L31 11Z" fill="#3b0764" fillOpacity="0.38" />
        <path d="M18 17.5L26.5 29L18 34L9.5 29L18 17.5Z" fill="#6d28d9" fillOpacity="0.55" />
      </svg>

      <span
        className={`font-extrabold uppercase text-white ${sizeClasses[size].text}`}
        style={{ fontFamily: 'var(--font-heading)' }}
      >
        Amethyst
      </span>
    </div>
  );
};
