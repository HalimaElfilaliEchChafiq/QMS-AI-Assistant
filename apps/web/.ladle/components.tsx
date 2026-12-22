import type { GlobalProvider } from '@ladle/react';

import '../styles/globals.css';

/** Every story on the app's page background, at the app's text size. */
export const Provider: GlobalProvider = ({ children }) => (
  <div className="bg-background text-foreground min-h-screen p-6 text-sm">
    {children}
  </div>
);
