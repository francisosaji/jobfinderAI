import React from 'react';

// BrandLogo — v32 restored logo: a bold white rounded J on a solid
// royal-blue rounded square. NOT a circular logo.
export const LOGO_BLUE = '#3C65F5';

export const faviconSvg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#3C65F5"/><path d="M42 12v26a14 14 0 0 1-28 0V30h9v8a5 5 0 0 0 10 0V12z" fill="#ffffff"/></svg>`;

export function BrandLogo({ size = 40, showWordmark = true, showTagline = false, className = '' }) {
  return (
    <span className={`brand-logo ${className}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        role="img"
        aria-label="Jobfinda AI logo"
        style={{ flexShrink: 0, borderRadius: size * 0.22, display: 'block' }}
      >
        <rect width="64" height="64" rx="14" fill="#3C65F5" />
        <path d="M42 12v26a14 14 0 0 1-28 0V30h9v8a5 5 0 0 0 10 0V12z" fill="#ffffff" />
      </svg>
      {showWordmark && (
        <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15, whiteSpace: 'nowrap' }}>
          {/* Wordmark colours come from .brand-wordmark in index.css, not
              hardcoded hex: the old navy value was dark-on-dark in dark
              theme and the "Jobfinda" word was barely visible. */}
          <span className="brand-wordmark" style={{ fontWeight: 800, fontSize: size * 0.5, letterSpacing: '-0.02em', fontFamily: "'Plus Jakarta Sans', 'Public Sans', sans-serif" }}>
            Jobfinda <span className="brand-wordmark-ai">AI</span>
          </span>
          {showTagline && (
            <span className="brand-tagline" style={{ fontSize: size * 0.28, fontWeight: 500 }}>
              Your AI agent for job applications
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export default BrandLogo;
