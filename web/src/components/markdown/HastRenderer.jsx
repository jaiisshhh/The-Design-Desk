import { memo, useMemo } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import { Link } from 'react-router';
import { CodeBlock } from './CodeBlock.jsx';
import { Diagram } from './Diagram.jsx';
import { ArchDiagram } from '../board/Board.jsx';

function SmartLink({ href = '', node: _node, children, ...props }) {
  const kind = props['data-link-kind'];
  if (kind === 'internal' && href.startsWith('/')) {
    return (
      <Link to={href} {...props}>
        {children}
      </Link>
    );
  }
  if (kind === 'external') {
    const { 'data-link-status': status, 'data-archive': archive, ...rest } = props;
    const link = (
      <a href={href} target="_blank" rel="noopener noreferrer" {...rest} className={status ? `${rest.className || ''} link-dead`.trim() : rest.className} title={status ? 'This link looked broken at the last automated link check' : rest.title}>
        {children}
        <span className="sr-only"> (opens in a new tab{status ? '; may be broken' : ''})</span>
      </a>
    );
    if (!status) return link;
    return (
      <>
        {link}
        {archive && (
          <>
            {' '}
            <a href={archive} target="_blank" rel="noopener noreferrer" className="link-archive" title="Archived copy on the Internet Archive's Wayback Machine">
              [archived copy]
            </a>
          </>
        )}
      </>
    );
  }
  return (
    <a href={href} {...props}>
      {children}
    </a>
  );
}

/** Text of the first table row that has any, so each scrollable table region gets a distinct name. */
function headerText(table) {
  const textOf = (n) => (n?.type === 'text' ? n.value : (n?.children || []).map(textOf).join(' '));
  const rows = [];
  const collect = (n) => (n?.tagName === 'tr' ? rows.push(n) : (n?.children || []).forEach(collect));
  collect(table);
  const rowText = (row) => (row.children || []).filter((c) => c.tagName === 'th' || c.tagName === 'td').map((c) => textOf(c).replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
  const withText = rows.map(rowText).filter(Boolean);
  // Header row plus the first data row, so tables with identical headers still get distinct names.
  return withText.slice(0, 2).join(' — ').slice(0, 110);
}

function TableWrap({ node, ...props }) {
  const h = headerText(node);
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={h ? `Table: ${h}` : 'Scrollable table'}>
      <table {...props} />
    </div>
  );
}

function Figure({ node, children, ...props }) {
  if ((node?.properties?.className || []).includes('arch-diagram')) {
    try {
      return <ArchDiagram board={JSON.parse(node.properties.dataBoard)} />;
    } catch {
      return <figure {...props}>Invalid diagram</figure>;
    }
  }
  // Diagrams with captions: hand caption to the Diagram component.
  const img = node?.children?.find((c) => c.tagName === 'img');
  const cap = node?.children?.find((c) => c.tagName === 'figcaption');
  if (!img) return <figure {...props}>{children}</figure>;
  const captionChildren = cap ? toJsxRuntime({ type: 'root', children: cap.children }, { Fragment, jsx, jsxs, components: { a: SmartLink } }) : null;
  return <Diagram img={img.properties} caption={captionChildren} />;
}

function Img({ node, ...props }) {
  return <Diagram img={node.properties} inline />;
}

function Pre({ node, ...props }) {
  return <CodeBlock node={node} {...props} />;
}

function Heading(Tag) {
  return function H({ node: _node, id, children, ...props }) {
    return (
      <Tag id={id} {...props}>
        {id && (
          <a className="heading-anchor" href={`#${id}`} aria-label="Link to this section">
            #
          </a>
        )}
        {children}
      </Tag>
    );
  };
}

/** Some primer tables leave a header cell blank; give screen readers a label (nothing visible changes). */
function Th({ node, children, ...props }) {
  const hasText = (function has(n) { return n?.type === 'text' ? n.value.trim() !== '' : (n?.children || []).some(has); })(node);
  return <th {...props}>{hasText ? children : <span className="sr-only">(no heading)</span>}</th>;
}

const components = {
  a: SmartLink,
  table: TableWrap,
  th: Th,
  figure: Figure,
  img: Img,
  pre: Pre,
  h2: Heading('h2'),
  h3: Heading('h3'),
  h4: Heading('h4'),
  h5: Heading('h5'),
  h6: Heading('h6'),
};

/** Render build-time HAST. `nodes` is an array of HAST nodes (usually <section>s). */
export const HastRenderer = memo(function HastRenderer({ nodes, className = 'prose', filter }) {
  const content = useMemo(() => {
    const list = filter ? nodes.filter(filter) : nodes;
    return toJsxRuntime({ type: 'root', children: list }, { Fragment, jsx, jsxs, components, passNode: true });
  }, [nodes, filter]);
  return <div className={className}>{content}</div>;
});

export { SmartLink };
