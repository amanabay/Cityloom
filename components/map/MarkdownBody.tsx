/**
 * Shared markdown renderer for reports, decision notes, and panel copy.
 * Uses react-markdown + GFM so **bold**, lists, headings render correctly.
 */

"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Components } from "react-markdown";

const components: Components = {
  h1: ({ children }) => (
    <h1 className="font-display text-lg font-bold text-foreground tracking-wider uppercase mt-4 first:mt-0 mb-2">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="font-display text-sm font-semibold text-foreground tracking-wider uppercase mt-3 mb-1.5">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="font-display text-xs font-semibold text-foreground tracking-wider uppercase mt-2.5 mb-1">
      {children}
    </h3>
  ),
  p: ({ children }) => (
    <p className="text-[11px] leading-relaxed text-foreground mb-2 last:mb-0">
      {children}
    </p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }) => <em className="italic text-muted">{children}</em>,
  ul: ({ children }) => (
    <ul className="list-disc ml-4 mb-2 space-y-1 text-[11px] text-foreground">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal ml-4 mb-2 space-y-1 text-[11px] text-foreground">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  hr: () => <hr className="border-border my-3" />,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="underline underline-offset-2"
      style={{ color: "var(--survey-green)" }}
    >
      {children}
    </a>
  ),
  code: ({ children }) => (
    <code className="font-mono text-[10px] px-1 py-0.5 rounded bg-surface-2 border border-border">
      {children}
    </code>
  ),
  blockquote: ({ children }) => (
    <blockquote
      className="border-l-2 pl-2.5 my-2 text-muted text-[11px] leading-relaxed"
      style={{ borderColor: "rgba(76,122,94,0.5)" }}
    >
      {children}
    </blockquote>
  ),
};

interface MarkdownBodyProps {
  content: string;
  className?: string;
  /** Tighter type for dense side panels */
  compact?: boolean;
}

export default function MarkdownBody({
  content,
  className = "",
  compact = false,
}: MarkdownBodyProps) {
  if (!content?.trim()) return null;

  return (
    <div
      className={`markdown-body ${compact ? "text-[10px]" : ""} ${className}`}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
