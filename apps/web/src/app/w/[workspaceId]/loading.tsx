import { Loading } from '../../../components/ui.tsx';

/** Shown at once after a click, while the next page is on its way. */
export default function PageLoading() {
  // No heading: Next.js would read it out as the name of the page that was opened.
  return <Loading shape="page" />;
}
