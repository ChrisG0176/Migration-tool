'use client';

import { clsx } from 'clsx';

interface Props {
  content: string;
  className?: string;
  isStreaming?: boolean;
}

export function StreamingMarkdown({ content, className, isStreaming = false }: Props) {
  return (
    <div
      className={clsx(
        'prose prose-sm max-w-none dark:prose-invert',
        'prose-headings:font-semibold prose-code:rounded prose-code:bg-gray-100 prose-code:px-1 dark:prose-code:bg-gray-800',
        isStreaming && 'after:ml-0.5 after:animate-pulse after:content-["▋"]',
        className,
      )}
      dangerouslySetInnerHTML={{ __html: markdownToHtml(content) }}
    />
  );
}

function markdownToHtml(md: string): string {
  return md
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/^\- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
    .replace(/^\d+\. (.+)$/gm, '<li>$1</li>')
    .replace(/\n\n/g, '</p><p>')
    .replace(/^(?!<[hul])/gm, '')
    .trim();
}
