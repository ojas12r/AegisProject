import type { CSSProperties } from 'react';

/** Text that comes into focus word by word as its beat arrives. Read aloud as one sentence. */
export function Words({ text, as: Tag = 'p' }: { text: string; as?: 'p' | 'h2' | 'h3' }) {
  const words = text.split(' ');
  return (
    <Tag className="words" style={{ '--n': words.length } as CSSProperties}>
      <span className="sr">{text}</span>
      <span aria-hidden="true">
        {words.map((w, i) => (
          <i key={i} style={{ '--i': i } as CSSProperties}>
            {w}{' '}
          </i>
        ))}
      </span>
    </Tag>
  );
}
