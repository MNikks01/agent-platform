import { Loading } from '../../../components/ui.tsx';

/** Shown at once after a click, while the next page is on its way. */
export default function PageLoading() {
  return <Loading shape="page" />;
}
