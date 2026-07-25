import { describe, it, expect } from 'vitest';
import { markdownToHtml } from './markdown';

describe('markdownToHtml', () => {
  it('escapes a raw <script> tag instead of preserving it verbatim', () => {
    const result = markdownToHtml('<script>alert(1)</script>');
    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script&gt;');
  });

  it('escapes an onerror-based image XSS payload', () => {
    const result = markdownToHtml('<img src=x onerror="fetch(\'https://evil.example\')">');
    expect(result).not.toMatch(/<img[^&]/);
    expect(result).toContain('&lt;img');
  });

  it('escapes raw ampersands and quotes', () => {
    const result = markdownToHtml('Tom & Jerry said "hi"');
    expect(result).toContain('Tom &amp; Jerry');
    expect(result).toContain('&quot;hi&quot;');
  });

  it('still renders headings correctly after escaping', () => {
    const result = markdownToHtml('# Title\n## Subtitle');
    expect(result).toContain('<h1>Title</h1>');
    expect(result).toContain('<h2>Subtitle</h2>');
  });

  it('still renders bold, italic, and inline code correctly after escaping', () => {
    expect(markdownToHtml('**bold**')).toContain('<strong>bold</strong>');
    expect(markdownToHtml('*italic*')).toContain('<em>italic</em>');
    expect(markdownToHtml('`code`')).toContain('<code>code</code>');
  });

  it('escapes HTML injected inside an otherwise-valid markdown heading', () => {
    const result = markdownToHtml('# <img src=x onerror=alert(1)>');
    expect(result).toContain('<h1>&lt;img src=x onerror=alert(1)&gt;</h1>');
  });
});
