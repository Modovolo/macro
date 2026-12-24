import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { GovLovePage } from './govlove-page';

export const GovLoveRouteView = withAuth(() => {
  usePageViewTracking('govlove');
  return <GovLovePage />;
});
