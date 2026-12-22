/** Sets the page title: the page itself is a client component and cannot export metadata. */
export const metadata = { title: 'Model settings' };

export default function Layout({ children }: React.PropsWithChildren) {
  return children;
}
