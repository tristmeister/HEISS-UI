import React, { useSyncExternalStore } from 'react';
import { formatNumber, getLanguage, getLanguagePreference, lookup, subscribeLanguage } from './core.js';

/** Every component that shows text calls this, so memoized ones follow a language change too, keeping their state. */
export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, getLanguage);
}

export function useLanguagePreference() {
  return useSyncExternalStore(subscribeLanguage, getLanguagePreference);
}

type RichValue = React.ReactNode | ((content: React.ReactNode) => React.ReactNode);
const plainTags = new Set(['code', 'strong', 'b', 'em', 'kbd', 'small', 'span']);

/**
 * A whole sentence with markup or components in it, so a translation can
 * reorder them: rich('Stored in <code>{path}</code>.', { path }).
 * Simple tags work by themselves; any other tag is a function in `values`:
 * rich('Read the <a>guide</a>.', { a: (text) => <a href={url}>{text}</a> }).
 */
export function rich(message: string, values: Record<string, RichValue> = {}): React.ReactNode {
  let key = 0;
  const fill = (text: string): React.ReactNode[] => text.split(/(\{\w+\})/).filter(Boolean).map((part) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    if (!name || !Object.hasOwn(values, name)) return part;
    const value = values[name];
    if (typeof value === 'function') return part;
    return <React.Fragment key={key++}>{typeof value === 'number' ? formatNumber(value) : value}</React.Fragment>;
  });
  const parse = (text: string): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    let rest = text;
    for (let match = /<(\w+)>([^]*?)<\/\1>/.exec(rest); match; match = /<(\w+)>([^]*?)<\/\1>/.exec(rest)) {
      nodes.push(...fill(rest.slice(0, match.index)));
      const [whole, tag, content] = match;
      const wrap = values[tag];
      if (typeof wrap === 'function') nodes.push(<React.Fragment key={key++}>{wrap(<>{parse(content)}</>)}</React.Fragment>);
      else if (plainTags.has(tag)) nodes.push(React.createElement(tag, { key: key++ }, ...parse(content)));
      else nodes.push(...parse(content));
      rest = rest.slice(match.index + whole.length);
    }
    nodes.push(...fill(rest));
    return nodes;
  };
  return <>{parse(lookup(message, values))}</>;
}
