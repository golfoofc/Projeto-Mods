import React, { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

interface MarkdownContentProps {
  content: string;
  className?: string;
}

marked.setOptions({
  gfm: true,
  breaks: true,
});

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ content, className = '' }) => {
  const html = useMemo(() => {
    try {
      const raw = marked.parse(content ?? '');
      const htmlString = typeof raw === 'string' ? raw : String(raw);
      return DOMPurify.sanitize(htmlString, { USE_PROFILES: { html: true } });
    } catch {
      return '';
    }
  }, [content]);

  return (
    <div
      className={`prose prose-invert max-w-none text-xs leading-relaxed text-slate-200 [&_pre]:my-2 [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-[#232B3B] [&_pre]:bg-[#090D14] [&_pre]:p-3 [&_code]:font-mono [&_code]:text-[11px] [&_code]:text-emerald-300 [&_pre_code]:text-slate-200 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:my-0.5 [&_h1]:text-sm [&_h1]:font-bold [&_h1]:text-slate-100 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:text-slate-100 [&_h3]:text-xs [&_h3]:font-medium [&_h3]:text-slate-200 [&_strong]:font-semibold [&_strong]:text-white [&_a]:text-sky-400 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-emerald-500/50 [&_blockquote]:pl-3 [&_blockquote]:italic [&_blockquote]:text-slate-400 ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
