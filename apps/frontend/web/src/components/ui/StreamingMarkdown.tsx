'use client';

import { clsx } from 'clsx';
import { markdownToHtml } from '@/lib/markdown';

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
