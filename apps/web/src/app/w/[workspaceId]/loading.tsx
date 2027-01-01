import { Loading } from '../../../components/ui.tsx';

/** Shown at once after a click, while the next page is on its way. */
export default function PageLoading() {
  return (
    <>
      <h1 className="sr-only">Loading</h1>
      <Loading shape="page" />
    </>
  );
}
