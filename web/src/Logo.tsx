/** AE Global Attendance mark: a clock ring with a check mark breaking out of it (attendance confirmed). Same drawing as public/icon.svg. */
export function LogoMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return <svg className={`logo-mark ${className}`} width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" focusable="false">
    <defs><linearGradient id="ae-logo-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3b86f7" /><stop offset="1" stopColor="#1747a6" /></linearGradient></defs>
    <rect width="512" height="512" rx="112" fill="url(#ae-logo-g)" />
    <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round"><path d="M398.66 209.65A150 150 0 1 1 342.04 133.13" strokeWidth="34" /><path d="M182 262 236 316 374 172" strokeWidth="40" /></g>
    <g fill="#fff" opacity=".85"><circle cx="256" cy="148" r="12" /><circle cx="256" cy="364" r="12" /><circle cx="148" cy="256" r="12" /><circle cx="364" cy="256" r="12" /></g>
  </svg>;
}

/** Mark plus the wordmark used in the top bar and on the sign-in page. */
export function Logo({ size = 28, large = false }: { size?: number; large?: boolean }) {
  return <span className={`logo${large ? ' logo-large' : ''}`}><LogoMark size={size} /><span className="logo-words"><strong>AE GLOBAL</strong><span>ATTENDANCE</span></span></span>;
}
