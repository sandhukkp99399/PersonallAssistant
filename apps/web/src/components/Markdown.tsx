import { Check, Copy } from 'lucide-react';
import { memo, type ReactNode, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export function useCopy() {
  const [copied, set] = useState(false);
  return {
    copied,
    copy: (t: string) =>
      navigator.clipboard.writeText(t).then(
        () => {
          set(true);
          setTimeout(() => set(false), 1500);
        },
        () => {},
      ),
  };
}
function Code({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const { copied, copy } = useCopy();
  return (
    <div className="relative">
      <pre ref={ref} className="overflow-x-auto rounded-lg border bg-sunken p-3 pr-12 text-sm">
        {children}
      </pre>
      <button
        type="button"
        aria-label={copied ? 'Copied' : 'Copy code'}
        onClick={() => void copy(ref.current?.innerText ?? '')}
        className="absolute top-1.5 right-1.5 rounded-md bg-surface p-2 text-muted hover:text-ink"
      >
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </button>
    </div>
  );
}
/** Raw HTML is never rendered. Images become links, so a reply cannot make the browser call another site. */
export const Markdown = memo(({ text }: { text: string }) => (
  <div className="prose-chat min-w-0 break-words">
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        pre: ({ children }) => <Code>{children}</Code>,
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noopener noreferrer nofollow">
            {children}
          </a>
        ),
        img: ({ src, alt }) => (
          <a href={String(src ?? '')} target="_blank" rel="noopener noreferrer nofollow">
            {alt || 'Image link'}
          </a>
        ),
        table: ({ children }) => (
          <div className="overflow-x-auto">
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {text}
    </ReactMarkdown>
  </div>
));
