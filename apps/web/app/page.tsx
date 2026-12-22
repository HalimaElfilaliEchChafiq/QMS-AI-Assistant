import { redirect } from 'next/navigation';

import pathsConfig from '~/config/paths.config';

/**
 * QualityPilot is an internal tool, so the root URL has no landing page:
 * the middleware sends signed-out visitors from the app home to sign-in.
 */
export default function RootPage() {
  redirect(pathsConfig.app.home);
}
