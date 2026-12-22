/** Sets the page title: the page itself is a client component and cannot export metadata. */
export const metadata = { title: 'Ask the QMS' };

export default function Layout({ children }: React.PropsWithChildren) {
  return children;
}
