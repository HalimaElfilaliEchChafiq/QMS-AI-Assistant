import type { AnchorHTMLAttributes } from 'react';

/** Stand-in for next/link in the workshop: a plain anchor with the same href. */
export default function Link(
  props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string },
) {
  return <a {...props} />;
}
