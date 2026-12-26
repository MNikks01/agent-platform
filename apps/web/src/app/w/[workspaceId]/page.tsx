import { redirect } from 'next/navigation';

export default async function Workspace({ params }: { params: Promise<{ workspaceId: string }> }) {
  redirect(`/w/${(await params).workspaceId}/runs`);
}
