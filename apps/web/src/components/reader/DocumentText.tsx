import { Fragment } from "react";
import { type ArticleView, type DivisionView, type ReaderBlock, type TextView, displayKey } from "@/lib/document";
import { FEATURES } from "@/lib/features";
import { articleFragment, articlePath } from "@/lib/urls";
import { TextLines } from "./TextLines";

type HeadingTag = "h2" | "h3" | "h4" | "h5" | "h6";
const TAGS: HeadingTag[] = ["h2", "h3", "h4", "h5", "h6"];

interface Props {
  blocks: ReaderBlock[];
  /** All blocks of the document, used to keep heading levels identical across pages. */
  allBlocks: ReaderBlock[];
  actSlug: string;
  /** Article tools (copy link, save) are offered only for the current text. */
  tools: boolean;
}

export function DocumentText({ blocks, allBlocks, actSlug, tools }: Props) {
  const levels = [...new Set(allBlocks.filter((b): b is DivisionView => b.type === "division").map((b) => b.level))].sort((a, b) => a - b);
  const divisionTag = (level: DivisionView["level"]): HeadingTag => TAGS[Math.min(levels.indexOf(level), 3)] ?? "h2";
  const articleTag: HeadingTag = TAGS[Math.min(levels.length, 4)] ?? "h6";
  return (
    <div className="doc">
      {blocks.map((b) => (
        <Fragment key={b.index}>
          {b.type === "division" ? (
            <Division block={b} tag={divisionTag(b.level)} />
          ) : b.type === "article" ? (
            <Article block={b} tag={articleTag} actSlug={actSlug} tools={tools} />
          ) : (
            <OtherBlock block={b} tag={articleTag} />
          )}
        </Fragment>
      ))}
    </div>
  );
}

function Division({ block, tag: Tag }: { block: DivisionView; tag: HeadingTag }) {
  return (
    <section className={`division division-l${block.level}`} id={block.id} aria-label={[block.label, block.title].filter(Boolean).join(" ") || undefined}>
      <Tag className="division-heading">
        {block.label ? <span className="division-label">{block.label}</span> : null}
        {block.title ? <span className="division-title">{block.title}</span> : null}
      </Tag>
      {block.note ? (
        <div className="division-note">
          <TextLines text={block.note} />
        </div>
      ) : null}
      {block.body ? (
        <div className="division-body">
          <TextLines text={block.body} />
        </div>
      ) : null}
    </section>
  );
}

function Article({ block, tag: Tag, actSlug, tools }: { block: ArticleView; tag: HeadingTag; actSlug: string; tools: boolean }) {
  return (
    <article className="art" id={block.id} data-key={block.key}>
      <div className="art-head">
        <Tag className="art-heading">
          <a href={articleFragment(block.key)}>{block.key.includes("#") ? `${block.heading} (apariția ${block.key.split("#")[1]})` : block.heading}</a>
          {block.marginal ? <span className="art-marginal">{block.marginal}</span> : null}
        </Tag>
        {tools ? (
          <span className="art-tools">
            <a href={articlePath(actSlug, block.key)} aria-label={`Pagina articolului ${displayKey(block.key)}`}>
              Permalink
            </a>
            <button type="button" className="js-only" data-copy-article={block.key} aria-label={`Copiază legătura către articolul ${displayKey(block.key)}`}>
              Copiază legătura
            </button>
            {FEATURES.accounts ? (
              <button type="button" className="js-only" data-save-article={block.key} aria-label={`Salvează articolul ${displayKey(block.key)}`}>
                Salvează
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      {block.paragraphs ? (
        block.paragraphs.map((p, i) =>
          p.label ? (
            <div className="para" key={i}>
              <span className="para-n">{p.label}</span>
              <p className="para-text">
                <TextLines text={p.text} />
              </p>
            </div>
          ) : (
            <p className="block-text" key={i}>
              <TextLines text={p.text} />
            </p>
          ),
        )
      ) : (
        <p className="block-text">
          <TextLines text={block.text} />
        </p>
      )}
    </article>
  );
}

function OtherBlock({ block, tag: Tag }: { block: TextView; tag: HeadingTag }) {
  if (block.kind === "preamble") {
    return (
      <section className="doc-preamble" id={block.id} aria-label="Text introductiv din sursă">
        <span className="block-caption">Text introductiv, așa cum apare în sursă</span>
        <p>
          <TextLines text={block.text} />
        </p>
      </section>
    );
  }
  if (block.kind === "annex") {
    const rest = block.label && block.text.startsWith(block.label) ? block.text.slice(block.label.length).trim() : block.text;
    return (
      <section className="annex" id={block.id}>
        <Tag className="annex-heading">{block.label || "Anexă"}</Tag>
        <p>
          <TextLines text={rest} />
        </p>
      </section>
    );
  }
  return (
    <div className="other-block" id={block.id}>
      <p>
        <TextLines text={block.text} />
      </p>
    </div>
  );
}
