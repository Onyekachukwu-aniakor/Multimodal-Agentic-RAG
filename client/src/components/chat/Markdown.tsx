import { useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { splitCitations } from "../../lib/citations";

/** The bits of an mdast node the citation plugin touches. */
type MdNode = { type: string; value?: string; children?: MdNode[]; data?: Record<string, unknown> };

/**
 * Remark plugin: turns `[n]` in plain text into `<cite data-n>` elements, for n in 1..sourceCount.
 * Only text nodes are visited, so markers inside code spans, code blocks and link text stay literal.
 */
function remarkCitations(sourceCount: number) {
  return () => (tree: MdNode) => {
    const walk = (node: MdNode) => {
      if (!node.children || node.type === "link") return;
      node.children = node.children.flatMap((child): MdNode[] => {
        if (child.type !== "text") {
          walk(child);
          return [child];
        }
        return splitCitations(child.value ?? "", sourceCount).map((part) =>
          part.type === "text"
            ? { type: "text", value: part.text }
            : { type: "citation", children: [], data: { hName: "cite", hProperties: { dataN: part.n } } },
        );
      });
    };
    walk(tree);
  };
}

const base: Components = {
  p: ({ node: _, ...props }) => <p className="my-2 first:mt-0 last:mb-0" {...props} />,
  ul: ({ node: _, ...props }) => <ul className="my-2 list-disc space-y-1 pl-5" {...props} />,
  ol: ({ node: _, ...props }) => <ol className="my-2 list-decimal space-y-1 pl-5" {...props} />,
  h1: ({ node: _, ...props }) => <h3 className="mb-2 mt-4 text-base font-semibold first:mt-0" {...props} />,
  h2: ({ node: _, ...props }) => <h3 className="mb-2 mt-4 text-base font-semibold first:mt-0" {...props} />,
  h3: ({ node: _, ...props }) => <h4 className="mb-1 mt-3 font-semibold first:mt-0" {...props} />,
  h4: ({ node: _, ...props }) => <h4 className="mb-1 mt-3 font-semibold first:mt-0" {...props} />,
  strong: ({ node: _, ...props }) => <strong className="font-semibold text-slate-900" {...props} />,
  a: ({ node: _, ...props }) => (
    <a className="text-brand-ink-strong underline hover:text-brand-ink" target="_blank" rel="noopener noreferrer" {...props} />
  ),
  blockquote: ({ node: _, ...props }) => <blockquote className="my-2 border-l-2 border-slate-300 pl-3 text-slate-600" {...props} />,
  code: ({ node: _, ...props }) => <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.85em]" {...props} />,
  pre: ({ node: _, ...props }) => (
    <pre
      className="my-2 overflow-x-auto rounded-lg bg-code p-3 text-xs leading-5 text-[#e5e7f2] [&>code]:bg-transparent [&>code]:p-0"
      {...props}
    />
  ),
  hr: () => <hr className="my-3 border-slate-200" />,
  table: ({ node: _, ...props }) => (
    <div className="my-2 overflow-x-auto">
      <table className="min-w-full border-collapse text-left text-xs" {...props} />
    </div>
  ),
  th: ({ node: _, ...props }) => <th className="border border-slate-200 bg-slate-50 px-2 py-1 font-semibold" {...props} />,
  td: ({ node: _, ...props }) => <td className="border border-slate-200 px-2 py-1 align-top" {...props} />,
};

/**
 * Renders answer Markdown (GitHub flavoured, raw HTML ignored). With `citeLabel` and `onCite`,
 * `[n]` markers become buttons; without them the text renders as is.
 */
export function AnswerMarkdown({
  text,
  className,
  sourceCount = 0,
  citeLabel,
  onCite,
}: {
  text: string;
  className?: string;
  sourceCount?: number;
  citeLabel?: (n: number) => string;
  onCite?: (n: number) => void;
}) {
  const plugins = useMemo(() => [remarkGfm, remarkCitations(onCite ? sourceCount : 0)], [sourceCount, onCite]);
  const components = useMemo<Components>(
    () => ({
      ...base,
      cite: ({ node }) => {
        const n = Number(node?.properties?.dataN);
        return (
          <button
            type="button"
            onClick={() => onCite?.(n)}
            aria-label={citeLabel?.(n) ?? `Source ${n}`}
            className="mx-0.5 inline-flex h-4 min-w-4 -translate-y-1 items-center justify-center rounded bg-brand-50 px-1 text-[10px] font-semibold not-italic text-brand-ink-strong hover:bg-brand-500 hover:text-white"
          >
            {n}
          </button>
        );
      },
    }),
    [citeLabel, onCite],
  );

  return (
    <div className={className}>
      <Markdown remarkPlugins={plugins} components={components}>
        {text}
      </Markdown>
    </div>
  );
}
