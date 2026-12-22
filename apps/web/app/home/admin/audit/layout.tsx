/** Sets the page title: the page itself is a client component and cannot export metadata. */
export const metadata = { title: 'Audit trail' };

export default function Layout({ children }: React.PropsWithChildren) {
  return children;
}
