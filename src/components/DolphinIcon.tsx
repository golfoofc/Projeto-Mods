import React from 'react';

export const DolphinIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => {
  const hasExplicitColor = /\btext-/.test(className);
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${hasExplicitColor ? '' : 'text-sky-400 '}${className}`}
    >
      <path d="M2 16c2-4 5.5-6.5 10-6.5 3 0 5.5 1 7.5 2.8 1.5 1.3 3 3.2 3.5 5.2-1.8-.2-3.2-1-4.5-2.2-1.3-1.2-3-2-5.5-2-2.5 0-5.5 1.2-8 3.5-.5.5-1 1-1.5 1.2z" />
      <path d="M2 16c1-1 3-2.5 5.5-4.5 2.5-2 4.5-3.5 6.5-4.5 1.5-.8 3-1.3 4.5-1.5-.2 1.2-.8 2.2-1.8 3.2-1 1-2.5 2-4 3.2-1.5 1.2-3 2.3-4.7 3.6" />
      <path d="M12 9.5c.8-1.8 2-3 3.2-4.2-.8 1.8-1.5 3-2.2 4.2z" />
      <path d="M9.5 13.5l-1.5 3 2.2-.8" />
      <path d="M19.5 17.5l3 1.5-1 2.8c-1-.5-1.8-1.2-2.5-2.2l.5-2.1z" />
      <circle cx="5" cy="13.2" r="0.8" fill="currentColor" />
    </svg>
  );
};
